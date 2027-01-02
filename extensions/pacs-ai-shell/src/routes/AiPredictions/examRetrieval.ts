// "Retrieve from PACS and open" for exams whose images the local store no
// longer has (they are removed about 24 hours after they arrive). It is the
// flow of the viewer's "Refresh study from PACS": the PACS source of the
// study is resolved, POST /v1/orthanc/modality/retrieve starts the retrieval
// and /v1/orthanc/jobs is polled until every job completed.

import uploadsRepository from '@pacs-ai/extension-core/src/api/uploadsRepository';
import {
  pollRetrieveJobs,
  RetrieveJobsError,
  type RetrieveJobsFailure,
} from '@pacs-ai/extension-inference/src/studyRefresh/retrieveJobs';
import {
  pacsRetrieveFailureOfError,
  type PacsRetrieveFailure,
} from '@pacs-ai/extension-inference/src/studyRefresh/pacsRetrieveFailure';
import { isNotOnPacs } from '@pacs-ai/extension-inference/src/studyRefresh/openStudyRetrieve';
import {
  rememberStudySourceModality,
  resolveOpenSources,
  type SourceModalities,
} from '@pacs-ai/extension-inference/src/studyRefresh/sourceModality';
import type { StudyRefreshRepository } from '@pacs-ai/extension-inference/src/studyRefresh/useStudyRefresh';

export type ExamRetrievalFailure =
  | RetrieveJobsFailure
  | 'startFailed'
  // The PACS does not have the exam.
  | 'notFound'
  // Nobody chose a source and none of the workspace's PACS has the exam.
  | 'noSource';

export class ExamRetrievalError extends Error {
  readonly reason: ExamRetrievalFailure;
  // Why, for the user: what the retrieval jobs answered ('unknown' without them).
  readonly failure: PacsRetrieveFailure;

  constructor(reason: ExamRetrievalFailure, cause: unknown = null) {
    super(`Exam retrieval ${reason}`);
    this.name = 'ExamRetrievalError';
    this.reason = reason;
    this.failure = pacsRetrieveFailureOfError(cause, reason === 'timedOut');
  }
}

export interface ExamRetriever {
  /**
   * The PACS source to retrieve the exam from, or null when none can be
   * resolved or the exam is an upload and nobody chose a source.
   */
  source(studyInstanceUID: string): Promise<string | null>;
  /**
   * Retrieves the exam into the local store; when source() had to guess, the
   * other PACS are tried after modalityId, once each, while the exam is not found. onProgress receives the
   * percentage (null while unknown). Rejects with ExamRetrievalError.
   */
  retrieve(
    studyInstanceUID: string,
    modalityId: string,
    onProgress: (percent: number | null) => void,
    isCancelled?: () => boolean
  ): Promise<boolean>;
}

export interface ExamRetrieverOptions {
  intervalMs?: number;
  timeoutMs?: number;
  wait?: (ms: number) => Promise<void>;
  loadUploadedStudyUIDs?: () => Promise<ReadonlySet<string>>;
  sessionStorage?: Pick<Storage, 'getItem' | 'setItem'> | null;
  localStorage?: Pick<Storage, 'getItem'> | null;
}

export function createExamRetriever(
  repository: StudyRefreshRepository,
  options: ExamRetrieverOptions = {}
): ExamRetriever {
  // The tenant's PACS sources are listed once per page; a failed listing is retried.
  let modalities: Promise<SourceModalities | null | undefined> | null = null;
  const loadModalities = () => {
    if (!modalities) {
      modalities = repository.loadModalities();
      modalities.catch(() => {
        modalities = null;
      });
    }
    return modalities;
  };
  const loadUploads = options.loadUploadedStudyUIDs ?? uploadsRepository.GetUploadedStudyUIDs;
  let uploads: Promise<ReadonlySet<string>> | null = null;
  const loadUploaded = () => {
    if (!uploads) {
      uploads = loadUploads();
      uploads.catch(() => {
        uploads = null;
      });
    }
    return uploads;
  };
  // The sources of the exams nobody chose a source for.
  const guesses = new Map<string, string[]>();

  const retrieveFrom: ExamRetriever['retrieve'] = async (
    studyInstanceUID,
    modalityId,
    onProgress,
    isCancelled
  ) => {
    let jobIds: string[];
    try {
      jobIds = await repository.retrieveStudy({ modalityId, studyInstanceUID });
    } catch (error: unknown) {
      throw new ExamRetrievalError(isNotOnPacs(error) ? 'notFound' : 'startFailed');
    }
    try {
      return await pollRetrieveJobs({
        jobIds,
        loadJobs: repository.loadJobs,
        onProgress: summary => onProgress(summary.total ? summary.averageProgress : null),
        ...(isCancelled ? { isCancelled } : {}),
        ...(options.intervalMs !== undefined ? { intervalMs: options.intervalMs } : {}),
        ...(options.timeoutMs !== undefined ? { timeoutMs: options.timeoutMs } : {}),
        ...(options.wait ? { wait: options.wait } : {}),
      });
    } catch (error: unknown) {
      throw new ExamRetrievalError(
        error instanceof RetrieveJobsError ? error.reason : 'failed',
        error
      );
    }
  };

  return {
    async source(studyInstanceUID) {
      guesses.delete(studyInstanceUID);
      const { modalityIds, guessed } = await resolveOpenSources({
        studyInstanceUID,
        loadModalities,
        ...(options.sessionStorage !== undefined ? { sessionStorage: options.sessionStorage } : {}),
        ...(options.localStorage !== undefined ? { localStorage: options.localStorage } : {}),
      });
      if (guessed && modalityIds.length) {
        // A PACS that has an upload would make it the whole workspace's.
        if ((await loadUploaded()).has(studyInstanceUID)) {
          return null;
        }
        guesses.set(studyInstanceUID, modalityIds);
      }
      return modalityIds[0] ?? null;
    },
    async retrieve(studyInstanceUID, modalityId, onProgress, isCancelled) {
      const guessed = guesses.get(studyInstanceUID);
      if (!guessed) {
        const completed = await retrieveFrom(studyInstanceUID, modalityId, onProgress, isCancelled);
        if (completed) {
          // The viewer's "Refresh study from PACS" then knows the source.
          rememberStudySourceModality(
            studyInstanceUID,
            modalityId,
            options.sessionStorage === undefined ? undefined : options.sessionStorage
          );
        }
        return completed;
      }
      for (const id of guessed) {
        if (isCancelled?.()) {
          return false;
        }
        let failure: unknown = null;
        const completed = await retrieveFrom(studyInstanceUID, id, onProgress, isCancelled).catch(
          (error: unknown) => {
            failure = error;
            return false;
          }
        );
        if (!failure) {
          return completed;
        }
        // Any other failure says nothing about where the exam is.
        if ((failure as ExamRetrievalError).reason !== 'notFound') {
          throw failure;
        }
      }
      throw new ExamRetrievalError('noSource');
    },
  };
}
