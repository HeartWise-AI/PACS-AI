import { resolveSourceModality, type SourceModalities } from '../studyRefresh/sourceModality';
import { Permission, can, type UserAccess } from '@pacs-ai/extension-core/src/access/permissions';

/** A PACS that Write to Study can send the AI result to (C-STORE enabled). */
export interface WriteDestination {
  modalityId: string;
  aet: string;
}

type LinkedModality =
  | {
      modalityId?: string;
      aet?: string;
      cStoreEnabled?: boolean;
    }
  | null
  | undefined;

type ListedModality = { aet?: string; targetCStoreEnabled?: boolean } | null | undefined;

export interface ResolveWriteDestinationsOptions {
  studyInstanceUID: string;
  loadModalities: () => Promise<SourceModalities | null | undefined>;
  // The C-STORE modality linked to a source (same PACS host); rejects when none.
  loadLinked: (modalityId: string) => Promise<LinkedModality>;
  sessionStorage?: Pick<Storage, 'getItem'> | null;
  localStorage?: Pick<Storage, 'getItem'> | null;
}

/**
 * Where Write to Study can store the result of this study.
 *
 * As before, the study's source PACS decides: the result goes to the C-STORE
 * modality linked to it. When the source is unknown, every C-STORE modality of
 * the workspace is a candidate, and the user picks one when there are several.
 * [] means there is nowhere to write.
 */
export async function resolveWriteDestinations({
  studyInstanceUID,
  loadModalities,
  loadLinked,
  sessionStorage,
  localStorage,
}: ResolveWriteDestinationsOptions): Promise<WriteDestination[]> {
  let modalities: SourceModalities | null = null;
  const loadOnce = async () => {
    try {
      const loaded = await loadModalities();
      modalities = loaded || null;
    } catch (error: unknown) {
      modalities = null;
    }
    return modalities;
  };
  const source = await resolveSourceModality({
    studyInstanceUID,
    loadModalities: loadOnce,
    ...(sessionStorage !== undefined ? { sessionStorage } : {}),
    ...(localStorage !== undefined ? { localStorage } : {}),
  });

  if (source) {
    try {
      const linked = await loadLinked(source.modalityId);
      if (linked?.modalityId && linked.cStoreEnabled !== false) {
        return [{ modalityId: linked.modalityId, aet: linked.aet || linked.modalityId }];
      }
    } catch (error: unknown) {
      // No linked C-STORE modality for this source.
    }
    return [];
  }

  const listed = (modalities ?? {}) as Record<string, ListedModality>;
  return Object.keys(listed)
    .filter(id => listed[id]?.targetCStoreEnabled === true)
    .sort()
    .map(id => ({ modalityId: id, aet: listed[id]?.aet || id }));
}

/**
 * The gateway stores a result only for users with processing.manage and
 * access to every model (api-pacs router, series/store).
 */
export function canWriteToStudy(access: UserAccess | null | undefined): boolean {
  if (!access || !can(access, Permission.PROCESSING_MANAGE)) {
    return false;
  }
  return access.isAdmin || access.allModels;
}
