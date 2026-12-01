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
