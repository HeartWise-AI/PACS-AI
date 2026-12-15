import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import uploadsRepository from '@pacs-ai/extension-core/src/api/uploadsRepository';
import userRepository from '@pacs-ai/extension-core/src/api/userRepository';
import { Permission } from '@pacs-ai/extension-core/src/access/permissions';
import { useUserAccess } from '@pacs-ai/extension-core/src/hooks/useUserAccess';
import { normalizeUploads, ownUploads, uploadsByStudyUID, type StudyUpload } from './uploadsModel';

export interface StudyUploadsState {
  /** False while loading, or when `/v1/uploads` failed (older gateway): hide chips and filter. */
  available: boolean;
  uploads: StudyUpload[];
  byStudyUID: Map<string, StudyUpload>;
  /** StudyInstanceUIDs of the signed-in user's own uploads. */
  ownStudyUIDs: Set<string>;
  refresh: () => Promise<void>;
}

const EMPTY_UPLOADS: StudyUpload[] = [];

async function fetchCurrentUserId(): Promise<string | null> {
  try {
    const response = await userRepository.GetCurrentUser();
    return response?.data?.id ?? null;
  } catch (error) {
    return null;
  }
}

/**
 * Loads `/v1/uploads` once the user is known. Any failure (404 on a gateway
 * without uploads, network, malformed answer) hides the feature silently.
 */
export function useStudyUploads(): StudyUploadsState {
  const { access } = useUserAccess();
  const [snapshot, setSnapshot] = useState<{
    access: typeof access;
    uploads: StudyUpload[];
    userId: string | null;
  } | null>(null);
  const viewAll = Boolean(access?.isAdmin || access?.permissions.has(Permission.UPLOADS_VIEW_ALL));
  const activeAccess = useRef(access);
  const generationRef = useRef(0);

  const refresh = useCallback(async () => {
    if (!access || activeAccess.current !== access) return;
    const generation = ++generationRef.current;
    try {
      const uploads = normalizeUploads(await uploadsRepository.GetUploads());
      if (generation !== generationRef.current) return;
      const userId = viewAll ? await fetchCurrentUserId() : null;
      if (generation === generationRef.current) setSnapshot({ access, uploads, userId });
    } catch (error) {
      if (generation === generationRef.current) setSnapshot(null);
    }
  }, [access, viewAll]);

  useEffect(() => {
    activeAccess.current = access;
    setSnapshot(null);
    void refresh();
    return () => {
      activeAccess.current = null;
      generationRef.current++;
    };
  }, [refresh]);

  const current = access && snapshot?.access === access ? snapshot : null;
  const available = Boolean(current);
  const uploads = current?.uploads ?? EMPTY_UPLOADS;
  const userId = current?.userId ?? null;

  const byStudyUID = useMemo(() => uploadsByStudyUID(uploads), [uploads]);
  const ownStudyUIDs = useMemo(
    () => new Set(ownUploads(uploads, { viewAll, userId }).map(upload => upload.studyInstanceUID)),
    [uploads, viewAll, userId]
  );

  return { available, uploads, byStudyUID, ownStudyUIDs, refresh };
}

export default useStudyUploads;
