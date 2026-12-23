import { useCallback, useEffect, useRef, useState } from 'react';
import { Error as APIErrorCode } from '@pacs-ai/extension-core/src/api/dto';
import {
  createOpenStudyRepository,
  prepareStudyForViewer,
  type OpenStudyRepository,
} from '@pacs-ai/extension-inference/src/studyRefresh/openStudyRetrieve';
import { rememberStudySourceModality } from '@pacs-ai/extension-inference/src/studyRefresh/sourceModality';
import { IDLE, nextRetrievePhase, type RetrieveEvent, type RetrievePhase } from './retrievePhase';

export interface StartStudyRetrieve {
  studyInstanceUID: string;
  // The work list's selected DICOM modality, if any.
  modalityId?: string | null;
  // Opens the viewer; gets the jobs still moving series.
  onOpen: (remainingJobIds: string[]) => void;
  // The server refused the user's session.
  onUnauthorized: (message: string) => void;
}

/** A pause that ends early, with its timer cleared, when the signal aborts. */
function abortableWait(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise(resolve => {
    if (signal.aborted) {
      resolve();
      return;
    }
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', finish);
      resolve();
    };
    const timer = setTimeout(finish, ms);
    signal.addEventListener('abort', finish);
  });
}

/**
 * Retrieves a study from the hospital PACS and opens it, one at a time.
 * Cancel and unmount abort the request in flight and the polling; nothing the
 * aborted run answers afterwards has an effect.
 */
export function useStudyRetrieve(
  createRepository: (signal: AbortSignal) => OpenStudyRepository = signal =>
    createOpenStudyRepository(undefined, undefined, signal)
) {
  const [phase, setPhase] = useState<RetrievePhase>(IDLE);
  const phaseRef = useRef<RetrievePhase>(IDLE);
  const controllerRef = useRef<AbortController | null>(null);
  const createRepositoryRef = useRef(createRepository);
  createRepositoryRef.current = createRepository;

  // The only writer of the phase. False when the event is not allowed now.
  const send = useCallback((event: RetrieveEvent): boolean => {
    const next = nextRetrievePhase(phaseRef.current, event);
    if (!next) {
      return false;
    }
    phaseRef.current = next;
    setPhase(next);
    return true;
  }, []);

  useEffect(() => () => controllerRef.current?.abort(), []);

  const start = useCallback(
    async ({ studyInstanceUID, modalityId, onOpen, onUnauthorized }: StartStudyRetrieve) => {
      if (!send({ type: 'start' })) {
        return;
      }
      const controller = new AbortController();
      const { signal } = controller;
      controllerRef.current = controller;

      const fail = (event: Extract<RetrieveEvent, { type: 'fail' }>) => {
        if (send(event)) {
          console.warn(`Work list: study retrieve failed (${event.reason})`);
        }
      };

      try {
        // The viewer's "Refresh study from PACS" retrieves from the same modality.
        rememberStudySourceModality(studyInstanceUID, modalityId);
        const api = createRepositoryRef.current(signal);
        // A refused session ends the run, whichever request it answers.
        const guarded = async <T>(request: Promise<T>): Promise<T> => {
          try {
            return await request;
          } catch (error: unknown) {
            const { errorCode, message } = (error ?? {}) as {
              errorCode?: string;
              message?: string;
            };
            if (!signal.aborted && errorCode === APIErrorCode.UNAUTHORIZED_ACCESS) {
              controller.abort();
              fail({ type: 'fail', reason: 'retrieveFailed' });
              onUnauthorized(message ?? '');
            }
            throw error;
          }
        };
        const outcome = await prepareStudyForViewer({
          studyInstanceUID,
          repository: {
            // The selected modality is the source: no need to list them.
            loadModalities: modalityId
              ? async () => ({ [modalityId]: {} })
              : () => guarded(api.loadModalities()),
            retrieveStudy: request => guarded(api.retrieveStudy(request)),
            loadJobs: jobIds => guarded(api.loadJobs(jobIds)),
            isStored: uid => api.isStored(uid),
          },
          onProgress: percent => {
            if (!signal.aborted) {
              send({ type: 'progress', percent });
            }
          },
          isCancelled: () => signal.aborted,
          // The work list retrieves from the modality it shows as selected.
          useDefaultSource: false,
          wait: ms => abortableWait(ms, signal),
        });
        if (signal.aborted || outcome.status === 'cancelled') {
          return;
        }
        if (outcome.status === 'failed') {
          fail({ type: 'fail', reason: outcome.reason });
        } else if (send({ type: 'opened' })) {
          onOpen(outcome.remainingJobIds);
        }
      } catch (error: unknown) {
        if (!signal.aborted) {
          fail({ type: 'fail', reason: 'retrieveFailed' });
        }
      }
    },
    [send]
  );

  const cancel = useCallback(() => {
    if (send({ type: 'cancel' })) {
      controllerRef.current?.abort();
    }
  }, [send]);

  const close = useCallback(() => {
    send({ type: 'close' });
  }, [send]);

  return { phase, start, cancel, close };
}
