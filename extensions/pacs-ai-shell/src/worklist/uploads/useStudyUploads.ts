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

/**
 * Loads `/v1/uploads` once the user is known. Any failure (404 on a gateway
 * without uploads, network, malformed answer) hides the feature silently.
 */
export function useStudyUploads(): StudyUploadsState {
  const { access } = useUserAccess();
  const [available, setAvailable] = useState(false);
  const [uploads, setUploads] = useState<StudyUpload[]>([]);
  const [userId, setUserId] = useState<string | null>(null);
  const viewAll = Boolean(access?.isAdmin || access?.permissions.has(Permission.UPLOADS_VIEW_ALL));
  const generationRef = useRef(0);

  const refresh = useCallback(async () => {
    const generation = ++generationRef.current;
    try {
      const raw = await uploadsRepository.GetUploads();
      if (generation === generationRef.current) {
        setUploads(normalizeUploads(raw));
        setAvailable(true);
      }
    } catch (error) {
      void error;
      if (generation === generationRef.current) {
        setUploads([]);
        setAvailable(false);
      }
    }
  }, []);

  useEffect(() => {
    if (!access) {
      return;
    }
    void refresh();
  }, [access, refresh]);

  // With uploads.view_all the list holds everyone's uploads; "My uploads"
  // needs the caller's id to keep their own.
  useEffect(() => {
    if (!viewAll || !available) {
      return;
    }
    let cancelled = false;
    userRepository
      .GetCurrentUser()
      .then(response => {
        if (!cancelled) {
          setUserId(response?.data?.id ?? null);
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [viewAll, available]);

  const byStudyUID = useMemo(() => uploadsByStudyUID(uploads), [uploads]);
  const ownStudyUIDs = useMemo(
    () => new Set(ownUploads(uploads, { viewAll, userId }).map(upload => upload.studyInstanceUID)),
    [uploads, viewAll, userId]
  );

  return { available, uploads, byStudyUID, ownStudyUIDs, refresh };
}

export default useStudyUploads;
