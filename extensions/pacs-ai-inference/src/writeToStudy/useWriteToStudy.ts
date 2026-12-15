import { useEffect, useState } from 'react';
import orthancRepository from '@pacs-ai/extension-core/src/api/orthancRepository';
import { useUserAccess } from '@pacs-ai/extension-core/src/hooks/useUserAccess';
import { createStudyRefreshRepository } from '../studyRefresh/studyRefreshRepository';
import {
  canWriteToStudy,
  resolveWriteDestinations,
  type WriteDestination,
} from './writeDestinations';

export type WriteToStudyBlock = 'loading' | 'permission' | 'destination' | null;

export interface WriteToStudyState {
  destinations: WriteDestination[];
  // Why the button is greyed out, or null when the user can write.
  blockedBy: WriteToStudyBlock;
}

export function useWriteToStudy(studyInstanceUID?: string): WriteToStudyState {
  const { access, loading: accessLoading } = useUserAccess();
  const [resolved, setResolved] = useState<{
    uid: string;
    destinations: WriteDestination[];
  } | null>(null);
  const destinations = !studyInstanceUID
    ? []
    : resolved?.uid === studyInstanceUID
      ? resolved.destinations
      : null;

  useEffect(() => {
    if (!studyInstanceUID) return;
    let cancelled = false;
    const repository = createStudyRefreshRepository();
    void resolveWriteDestinations({
      studyInstanceUID,
      loadModalities: repository.loadModalities,
      loadLinked: async modalityId =>
        (await orthancRepository.GetLnkedDICOMModalityWithEnabledCStore({ modalityId })).data,
    })
      .catch(() => [])
      .then(found => {
        if (!cancelled) {
          setResolved({ uid: studyInstanceUID, destinations: found });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [studyInstanceUID]);

  let blockedBy: WriteToStudyBlock = null;
  if (accessLoading || destinations === null) {
    blockedBy = 'loading';
  } else if (!canWriteToStudy(access)) {
    blockedBy = 'permission';
  } else if (destinations.length === 0) {
    blockedBy = 'destination';
  }
  return { destinations: destinations ?? [], blockedBy };
}

export default useWriteToStudy;
