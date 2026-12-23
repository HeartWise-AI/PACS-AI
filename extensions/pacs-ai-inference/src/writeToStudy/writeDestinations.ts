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
      tenantId?: string;
    }
  | null
  | undefined;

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
  const modalities = await loadModalities().catch(() => null);
  if (!modalities) return [];
  const resolved = await resolveSourceModality({
    studyInstanceUID,
    loadModalities: async () => modalities,
    sessionStorage,
    localStorage,
  });
  // The default among several sources is good enough to try a retrieval, not to
  // decide where a result is written.
  const source = resolved?.origin === 'default' ? null : resolved;

  // A source and its storage receiver normally have different IDs. Match
  // the linked receiver to the active workspace list, never to the source.
  let ids = Object.keys(modalities);
  if (source) {
    const linked = await loadLinked(source.modalityId).catch(() => null);
    if (linked?.cStoreEnabled !== true || !linked.modalityId || !linked.aet?.trim()) return [];
    ids = ids.filter(
      id => id === linked.modalityId || modalities[id]?.modalityId === linked.modalityId
    );
    if (ids.length !== 1) return [];
    const receiver = modalities[ids[0]];
    if (receiver?.aet !== linked.aet) return [];
    if (receiver.tenantId && linked.tenantId && receiver.tenantId !== linked.tenantId) return [];
  }

  return ids.sort().flatMap(modalityId => {
    const entry = modalities[modalityId];
    if (entry?.targetCStoreEnabled !== true || !modalityId.trim() || !entry.aet?.trim()) return [];
    return [{ modalityId, aet: entry.aet }];
  });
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
