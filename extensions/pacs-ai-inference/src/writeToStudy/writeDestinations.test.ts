import { canWriteToStudy, resolveWriteDestinations } from './writeDestinations';
import { accessForRole, normalizeUserAccess } from '@pacs-ai/extension-core/src/access/permissions';

const storage = (values: Record<string, string>) => ({
  getItem: (key: string) => values[key] ?? null,
});
const remembered = (uid: string, modalityId: string) =>
  storage({ 'pacsai.studySourceModality': JSON.stringify([[uid, modalityId]]) });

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

  it('does not take the default retrieval source for the source PACS', async () => {
    const loadLinked = jest.fn();
    const found = await resolveWriteDestinations({
      studyInstanceUID: '1.2.3',
      loadModalities: async () => ({
        ARCHIVE: { allowMove: false, targetCMoveEnabled: true },
        MHI_PACS: { ...modalities.MHI_PACS, allowMove: false, targetCMoveEnabled: true },
        ARCHIVE_STORE: { ...modalities.ARCHIVE_STORE, targetCMoveEnabled: false },
        MHI_STORE: { ...modalities.MHI_STORE, targetCMoveEnabled: false },
      }),
      loadLinked,
      sessionStorage: storage({}),
      localStorage: storage({}),
    });
    expect(loadLinked).not.toHaveBeenCalled();
    expect(found.map(d => d.modalityId)).toEqual(['ARCHIVE_STORE', 'MHI_STORE']);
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
