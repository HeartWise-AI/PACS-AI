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

const currentStudyInstanceUID = () => {
  try {
    return new URLSearchParams(window.location.search).get('StudyInstanceUIDs') || '';
  } catch (error: unknown) {
    return '';
  }
};

/** Whether this user can write the AI result to the open study, and where. */
export function useWriteToStudy(): WriteToStudyState {
  const { access, loading: accessLoading } = useUserAccess();
  const [destinations, setDestinations] = useState<WriteDestination[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    const repository = createStudyRefreshRepository();
    void resolveWriteDestinations({
      studyInstanceUID: currentStudyInstanceUID(),
      loadModalities: repository.loadModalities,
      loadLinked: async modalityId =>
        (await orthancRepository.GetLnkedDICOMModalityWithEnabledCStore({ modalityId })).data,
    })
      .catch(() => [])
      .then(found => {
        if (!cancelled) {
          setDestinations(found);
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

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
