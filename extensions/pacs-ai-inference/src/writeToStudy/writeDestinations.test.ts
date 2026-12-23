import { canWriteToStudy, resolveWriteDestinations } from './writeDestinations';
import { prepareStudyForViewer } from '../studyRefresh/openStudyRetrieve';
import { accessForRole, normalizeUserAccess } from '@pacs-ai/extension-core/src/access/permissions';

const storage = (values: Record<string, string>) => ({
  getItem: (key: string) => values[key] ?? null,
});
const remembered = (uid: string, modalityId: string) =>
  storage({ 'pacsai.studySourceModality': JSON.stringify([[uid, modalityId]]) });

jest.mock('@pacs-ai/extension-core/src/pacsAPIAxios');

const modalities = {
  MHI_PACS: { aet: 'MHI_FIND', targetCStoreEnabled: false },
  MHI_STORE: { aet: 'MHI_STORE', targetCStoreEnabled: true },
  ARCHIVE_STORE: { aet: 'ARCHIVE', targetCStoreEnabled: true },
};

describe('resolveWriteDestinations (PACS-184)', () => {
  it("writes to the C-STORE modality linked to the study's PACS, as before", async () => {
    const loadLinked = jest.fn(async () => ({
      modalityId: 'MHI_STORE',
      aet: 'MHI_STORE',
      cStoreEnabled: true,
    }));
    const found = await resolveWriteDestinations({
      studyInstanceUID: '1.2.3',
      loadModalities: async () => modalities,
      loadLinked,
      sessionStorage: remembered('1.2.3', 'MHI_PACS'),
      localStorage: storage({}),
    });
    expect(loadLinked).toHaveBeenCalledWith('MHI_PACS');
    expect(found).toEqual([{ modalityId: 'MHI_STORE', aet: 'MHI_STORE' }]);
  });

  it.each([
    ['unlisted receiver', 'STALE', 'STALE', true],
    ['different AE title', 'MHI_STORE', 'STALE', true],
    ['disabled link', 'MHI_STORE', 'MHI_STORE', false],
    ['disabled receiver', 'MHI_PACS', 'MHI_FIND', true],
  ] as const)(
    'blocks %s without substituting another PACS',
    async (_, modalityId, aet, cStoreEnabled) => {
      const found = await resolveWriteDestinations({
        studyInstanceUID: '1.2.3',
        loadModalities: async () => modalities,
        loadLinked: async () => ({ modalityId, aet, cStoreEnabled }),
        sessionStorage: remembered('1.2.3', 'MHI_PACS'),
      });
      expect(found).toEqual([]);
    }
  );

  it('does not rely on a remembered source when the list is unavailable', async () => {
    const found = await resolveWriteDestinations({
      studyInstanceUID: '1.2.3',
      loadModalities: async () => null,
      loadLinked: async () => ({ modalityId: 'MHI_STORE', aet: 'MHI_STORE', cStoreEnabled: true }),
      sessionStorage: remembered('1.2.3', 'MHI_PACS'),
    });
    expect(found).toEqual([]);
  });

  it.each([
    ['a unique registered alias', 't1', false, [{ modalityId: 'MHI_STORE', aet: 'MHI_STORE' }]],
    ['an alias in another tenant', 't2', false, []],
    ['an ambiguous alias', 't1', true, []],
  ] as const)('resolves %s only when verified', async (_, tenantId, duplicate, expected) => {
    const receiver = { ...modalities.MHI_STORE, modalityId: 'alias', tenantId: 't1' };
    const found = await resolveWriteDestinations({
      studyInstanceUID: '1.2.3',
      loadModalities: async () => ({
        ...modalities,
        MHI_STORE: receiver,
        ...(duplicate ? { OTHER: receiver } : {}),
      }),
      loadLinked: async () => ({
        modalityId: 'alias',
        aet: 'MHI_STORE',
        cStoreEnabled: true,
        tenantId,
      }),
      sessionStorage: remembered('1.2.3', 'MHI_PACS'),
    });
    expect(found).toEqual(expected);
  });

  it('does not redirect a disabled receiver to an alias', async () => {
    const found = await resolveWriteDestinations({
      studyInstanceUID: '1.2.3',
      loadModalities: async () => ({
        ...modalities,
        MHI_STORE: { ...modalities.MHI_STORE, targetCStoreEnabled: false },
        OTHER: { ...modalities.MHI_STORE, modalityId: 'MHI_STORE' },
      }),
      loadLinked: async () => ({ modalityId: 'MHI_STORE', aet: 'MHI_STORE', cStoreEnabled: true }),
      sessionStorage: remembered('1.2.3', 'MHI_PACS'),
    });
    expect(found).toEqual([]);
  });

  it('has nowhere to write when the PACS has no linked C-STORE modality', async () => {
    const found = await resolveWriteDestinations({
      studyInstanceUID: '1.2.3',
      loadModalities: async () => modalities,
      loadLinked: async () => {
        throw new Error('missing');
      },
      sessionStorage: remembered('1.2.3', 'MHI_PACS'),
      localStorage: storage({}),
    });
    expect(found).toEqual([]);
  });

  it('offers every C-STORE modality when the source PACS is unknown', async () => {
    const loadLinked = jest.fn();
    const found = await resolveWriteDestinations({
      studyInstanceUID: '1.2.3',
      loadModalities: async () => ({
        ...modalities,
        MHI_PACS: { ...modalities.MHI_PACS, allowMove: true },
        OTHER: {},
      }),
      loadLinked,
      sessionStorage: storage({}),
      localStorage: storage({}),
    });
    expect(loadLinked).not.toHaveBeenCalled();
    expect(found.map(d => d.modalityId)).toEqual(['ARCHIVE_STORE', 'MHI_STORE']);
  });

  it.each([
    ['one PACS', ['MHI_PACS']],
    ['several PACS', ['ARCHIVE', 'MHI_PACS']],
  ])('still offers every C-STORE modality after a direct link, %s', async (_, sources) => {
    const pacs = { allowMove: false, targetCMoveEnabled: true, targetCStoreEnabled: false };
    const receiver = { allowMove: false, targetCMoveEnabled: false, targetCStoreEnabled: true };
    const workspace = {
      ...Object.fromEntries(sources.map(id => [id, { ...pacs, aet: id }])),
      ARCHIVE_STORE: { ...receiver, aet: 'ARCHIVE' },
      MHI_STORE: { ...receiver, aet: 'MHI_STORE' },
    };
    const loadLinked = jest.fn(async () => ({
      modalityId: 'MHI_STORE',
      aet: 'MHI_STORE',
      cStoreEnabled: true,
    }));
    const values = new Map<string, string>();
    const session = {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => void values.set(key, value),
    };
    const offered = async () =>
      (
        await resolveWriteDestinations({
          studyInstanceUID: '1.2.3',
          loadModalities: async () => workspace,
          loadLinked,
          sessionStorage: session,
          localStorage: storage({}),
        })
      ).map(d => d.modalityId);
    const every = ['ARCHIVE_STORE', 'MHI_STORE'];
    expect(await offered()).toEqual(every);

    const outcome = await prepareStudyForViewer({
      studyInstanceUID: '1.2.3',
      repository: {
        loadModalities: async () => workspace,
        retrieveStudy: async () => [{ id: 'a', order: 0 }],
        loadJobs: async () => [{ id: 'a', progress: 100, state: 'Success' }],
        isStored: async () => false,
      },
      guessSourceUnlessUploaded: async () => new Set(),
      sessionStorage: session,
      localStorage: storage({}),
    });
    expect(outcome.status).toBe('open');
    expect(await offered()).toEqual(every);
    expect(loadLinked).not.toHaveBeenCalled();
  });

  it('has nowhere to write when the workspace has no C-STORE modality', async () => {
    const found = await resolveWriteDestinations({
      studyInstanceUID: '1.2.3',
      loadModalities: async () => {
        throw new Error('offline');
      },
      loadLinked: jest.fn(),
      sessionStorage: storage({}),
      localStorage: storage({}),
    });
    expect(found).toEqual([]);
  });
});

describe('canWriteToStudy', () => {
  it('lets owners and admins write', () => {
    expect(canWriteToStudy(accessForRole('OWNER'))).toBe(true);
    expect(canWriteToStudy(accessForRole('ADMIN'))).toBe(true);
  });

  it('greys out for a plain user or while access is unknown', () => {
    expect(canWriteToStudy(accessForRole('USER'))).toBe(false);
    expect(canWriteToStudy(null)).toBe(false);
  });

  it('needs processing.manage and every model, as the gateway does', () => {
    expect(
      canWriteToStudy(
        normalizeUserAccess({
          role: 'USER' as never,
          permissions: ['processing.manage'],
          allModels: true,
        })
      )
    ).toBe(true);
    expect(
      canWriteToStudy(
        normalizeUserAccess({
          role: 'USER' as never,
          permissions: ['processing.manage'],
          allModels: false,
          modelIds: ['A'],
        })
      )
    ).toBe(false);
  });
});
