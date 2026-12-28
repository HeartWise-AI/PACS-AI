// Getting a study into the local store before the viewer opens it.
//
// The local store (Orthanc) is a cache: a study is removed about 24 hours
// after it arrived. The work list therefore retrieves the study from its PACS
// source (C-MOVE through api-pacs) every time it opens it, and opens the
// viewer once the first series is stored. A link that went straight to
// /viewer (processing notifications, AI Predictions, feedback tabs, the
// sign-in handoff) skipped that step and landed on "study not available" once
// the study had left the cache. Every such link now goes through /open-study,
// which runs this flow first.

import orthancRepository from '@pacs-ai/extension-core/src/api/orthancRepository';
import Api from '@pacs-ai/extension-core/src/pacsAPIAxios';
import { STUDY_NOTIFICATION_QIDO_PATH } from '@pacs-ai/extension-core/src/inferenceProcessing/studyNotificationMetadataRepository';
import { Error as APIErrorCode } from '@pacs-ai/extension-core/src/api/dto';
import {
  RETRIEVE_JOBS_POLL_INTERVAL_MS,
  RETRIEVE_JOBS_TIMEOUT_MS,
  isRetrieveJobFinished,
  summarizeRetrieveJobs,
  type RetrieveJobInfo,
} from './retrieveJobs';
import { classifyPacsRetrieveFailure, type PacsRetrieveFailure } from './pacsRetrieveFailure';
import { firstSeriesJobIds, isReadyToOpen, type RetrieveJobRef } from './progressiveRetrieve';
import {
  rememberStudySourceModality,
  resolveOpenSources,
  resolveSourceModality,
  type OpenSources,
  type SourceModalities,
} from './sourceModality';

export interface OpenStudyRepository {
  loadModalities: () => Promise<SourceModalities | null | undefined>;
  // The retrieval jobs ([] when the local copy already has every series).
  retrieveStudy: (request: {
    modalityId: string;
    studyInstanceUID: string;
  }) => Promise<RetrieveJobRef[]>;
  loadJobs: (jobIds: string[]) => Promise<readonly RetrieveJobInfo[]>;
  // True when the local store has the study, false when it answered that it
  // has not; rejects when it cannot be asked.
  isStored: (studyInstanceUID: string) => Promise<boolean>;
}

type HTTPGet = (
  url: string,
  config: { headers: Record<string, string>; params: Record<string, string>; timeout: number }
) => Promise<{ data?: unknown }>;

/** Asks the local store (the viewer's DICOMweb source) whether it has the study. */
export async function isStudyInLocalStore(
  studyInstanceUID: string,
  get: HTTPGet = (url, config) => Api().get(url, config)
): Promise<boolean> {
  const response = await get(STUDY_NOTIFICATION_QIDO_PATH, {
    headers: { Accept: 'application/dicom+json' },
    params: { StudyInstanceUID: studyInstanceUID, limit: '2' },
    timeout: 10_000,
  });
  const data = response?.data;
  // Only an entry carrying the requested UID counts (a server could ignore the filter).
  return (
    Array.isArray(data) &&
    data.some(
      study =>
        (study as Record<string, { Value?: unknown[] }> | null)?.['0020000D']?.Value?.[0] ===
        studyInstanceUID
    )
  );
}

// A request that never answers must not hold the wait open for ever.
const STATUS_REQUEST_TIMEOUT_MS = 30_000;
// api-pacs itself waits at most 5 minutes for Orthanc.
const RETRIEVE_REQUEST_TIMEOUT_MS = 5 * 60_000;

/**
 * The api-pacs calls of the work list's "open": retrieve, job status, QIDO.
 * Aborting `signal` aborts the request in flight.
 */
export function createOpenStudyRepository(
  api = orthancRepository,
  isStored?: OpenStudyRepository['isStored'],
  signal?: AbortSignal
): OpenStudyRepository {
  const statusConfig = { signal, timeout: STATUS_REQUEST_TIMEOUT_MS };
  return {
    loadModalities: async () => {
      const response = await api.GetDICOMModalities(statusConfig);
      return response.data?.modalities ?? null;
    },
    retrieveStudy: async request => {
      try {
        const response = await api.RetrieveModalityStudy(request, {
          signal,
          timeout: RETRIEVE_REQUEST_TIMEOUT_MS,
        });
        return (response.data ?? []).filter(job => !!job?.id);
      } catch (error: unknown) {
        // "Duplicate": the local copy already has every series of the PACS.
        if ((error as { errorCode?: string } | null)?.errorCode === APIErrorCode.DUPLICATE_RECORD) {
          return [];
        }
        throw error;
      }
    },
    loadJobs: async jobIds => {
      const response = await api.GetJobsInfo({ jobIds }, statusConfig);
      const jobs = response.data as unknown;
      return Array.isArray(jobs) ? jobs : [];
    },
    isStored:
      isStored ??
      (uid => isStudyInLocalStore(uid, (url, config) => Api().get(url, { ...config, signal }))),
  };
}

/** True when a refused retrieve means that the PACS does not have the study. */
export function isNotOnPacs(error: unknown): boolean {
  return (error as { errorCode?: string } | null)?.errorCode === APIErrorCode.MISSING_RECORD;
}

export type OpenStudyFailure =
  // No PACS source to retrieve from (or none of the guessed ones has it),
  // and the local store does not have it.
  | 'noSource'
  // The PACS refused or could not be reached, and the local store does not have it.
  | 'retrieveFailed'
  // The PACS sources or the progress of the retrieve could not be read.
  | 'unavailable'
  | 'timedOut';

export type OpenStudyOutcome =
  | { status: 'open'; remainingJobIds: string[]; modalityId: string | null }
  // failure: set when retrieval jobs failed (what the PACS answered).
  | { status: 'failed'; reason: OpenStudyFailure; failure?: PacsRetrieveFailure }
  | { status: 'cancelled' };

export interface PrepareStudyOptions {
  studyInstanceUID: string;
  repository: OpenStudyRepository;
  // Share of the retrieval jobs completed (0–100), null while unknown.
  onProgress?: (percent: number | null) => void;
  isCancelled?: () => boolean;
  intervalMs?: number;
  timeoutMs?: number;
  wait?: (ms: number) => Promise<void>;
  now?: () => number;
  sessionStorage?: Pick<Storage, 'getItem' | 'setItem'> | null;
  localStorage?: Pick<Storage, 'getItem'> | null;
  // True (default): resolve once the first series is stored, as the work
  // list does. False: wait for every series.
  openOnFirstSeries?: boolean;
  // Given: an exam without a recorded or selected source, neither stored nor
  // one of these uploads, is asked of each PACS we may retrieve from, once
  // each (see resolveOpenSources). Left out: that exam is 'noSource'.
  guessSourceUnlessUploaded?: () => Promise<ReadonlySet<string>>;
}

const defaultWait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
const MAX_STATUS_FAILURES = 3;

/**
 * Makes the study available to the viewer the way the work list does:
 * retrieves it from its PACS source and resolves as soon as the first series
 * is stored (the remaining job ids are handed to the viewer). When it cannot
 * be retrieved, a copy already in the local store is opened as it is.
 */
export async function prepareStudyForViewer({
  studyInstanceUID,
  repository,
  onProgress,
  isCancelled = () => false,
  intervalMs = RETRIEVE_JOBS_POLL_INTERVAL_MS,
  timeoutMs = RETRIEVE_JOBS_TIMEOUT_MS,
  wait = defaultWait,
  now = Date.now,
  sessionStorage,
  localStorage,
  openOnFirstSeries = true,
  guessSourceUnlessUploaded,
}: PrepareStudyOptions): Promise<OpenStudyOutcome> {
  // remainingJobIds: retrieval jobs still moving series when the wait is given
  // up; the viewer follows them if the partial copy is opened.
  const storedFallback = async (
    reason: OpenStudyFailure,
    remainingJobIds: string[] = [],
    failedJobs: readonly RetrieveJobInfo[] | null = null
  ): Promise<OpenStudyOutcome> => {
    if (isCancelled()) {
      return { status: 'cancelled' };
    }
    let stored = false;
    try {
      stored = await repository.isStored(studyInstanceUID);
    } catch (error: unknown) {
      // The viewer loads the study from the same store: it could not open it.
      stored = false;
    }
    if (isCancelled()) {
      return { status: 'cancelled' };
    }
    if (stored) {
      return { status: 'open', remainingJobIds, modalityId: null };
    }
    return failedJobs
      ? { status: 'failed', reason, failure: classifyPacsRetrieveFailure({ jobs: failedJobs }) }
      : { status: 'failed', reason };
  };

  let modalitiesUnreadable = false;
  const sourceOptions = {
    studyInstanceUID,
    loadModalities: async () => {
      try {
        return await repository.loadModalities();
      } catch (error: unknown) {
        modalitiesUnreadable = true;
        throw error;
      }
    },
    ...(sessionStorage !== undefined ? { sessionStorage } : {}),
    ...(localStorage !== undefined ? { localStorage } : {}),
  };
  let sources: OpenSources;
  if (guessSourceUnlessUploaded) {
    sources = await resolveOpenSources(sourceOptions);
  } else {
    const resolved = await resolveSourceModality(sourceOptions);
    sources = { modalityIds: resolved ? [resolved.modalityId] : [], guessed: false };
  }
  if (isCancelled()) {
    return { status: 'cancelled' };
  }
  if (!sources.modalityIds.length) {
    return storedFallback(modalitiesUnreadable ? 'unavailable' : 'noSource');
  }
  const attemptOptions: RetrieveAttemptOptions = {
    studyInstanceUID,
    repository,
    onProgress,
    isCancelled,
    intervalMs,
    timeoutMs,
    wait,
    now,
    openOnFirstSeries,
    storedFallback,
  };
  if (!sources.guessed || !guessSourceUnlessUploaded) {
    const [modalityId] = sources.modalityIds;
    const outcome = await retrieveFromSource(modalityId, attemptOptions);
    if (outcome.status === 'open' && outcome.modalityId) {
      // It delivered the exam: "Refresh study from PACS" then uses the same source.
      rememberStudySourceModality(studyInstanceUID, modalityId, sessionStorage);
    }
    return outcome;
  }

  // Nobody chose a source. A stored copy is opened as it is, and an upload is
  // never asked of a PACS: one that has it would make it the whole workspace's.
  try {
    if (await repository.isStored(studyInstanceUID)) {
      return isCancelled()
        ? { status: 'cancelled' }
        : { status: 'open', remainingJobIds: [], modalityId: null };
    }
    if (isCancelled()) {
      return { status: 'cancelled' };
    }
    const uploads = await guessSourceUnlessUploaded();
    if (isCancelled()) {
      return { status: 'cancelled' };
    }
    if (uploads.has(studyInstanceUID)) {
      return { status: 'failed', reason: 'noSource' };
    }
  } catch (error: unknown) {
    return isCancelled() ? { status: 'cancelled' } : { status: 'failed', reason: 'unavailable' };
  }
  for (const modalityId of sources.modalityIds) {
    let notFound = false;
    const outcome = await retrieveFromSource(modalityId, {
      ...attemptOptions,
      onNotFound: () => {
        notFound = true;
      },
    });
    // Any other failure says nothing about where the exam is, and a request
    // that timed out may still start its retrieval: the pass ends there.
    if (outcome.status !== 'failed' || !notFound) {
      return outcome;
    }
  }
  // Not "try again": the user has to say which PACS has it.
  return { status: 'failed', reason: 'noSource' };
}

interface RetrieveAttemptOptions
  extends Required<
    Pick<
      PrepareStudyOptions,
      | 'studyInstanceUID'
      | 'repository'
      | 'isCancelled'
      | 'intervalMs'
      | 'timeoutMs'
      | 'wait'
      | 'now'
      | 'openOnFirstSeries'
    >
  > {
  onProgress?: PrepareStudyOptions['onProgress'];
  // The PACS answered that it does not have the study.
  onNotFound?: () => void;
  storedFallback: (
    reason: OpenStudyFailure,
    remainingJobIds?: string[],
    failedJobs?: readonly RetrieveJobInfo[] | null
  ) => Promise<OpenStudyOutcome>;
}

/** Retrieves the study from one PACS source and waits until it can be opened. */
async function retrieveFromSource(
  modalityId: string,
  {
    studyInstanceUID,
    repository,
    onProgress,
    isCancelled,
    intervalMs,
    timeoutMs,
    wait,
    now,
    openOnFirstSeries,
    storedFallback,
    onNotFound,
  }: RetrieveAttemptOptions
): Promise<OpenStudyOutcome> {
  let jobs: RetrieveJobRef[];
  try {
    jobs = await repository.retrieveStudy({ modalityId, studyInstanceUID });
  } catch (error: unknown) {
    if (isNotOnPacs(error)) {
      onNotFound?.();
    }
    return storedFallback('retrieveFailed');
  }
  if (isCancelled()) {
    return { status: 'cancelled' };
  }
  const jobIds = jobs.map(job => job.id).filter((id): id is string => !!id);
  if (!jobIds.length) {
    return { status: 'open', remainingJobIds: [], modalityId };
  }

  const firstIds = firstSeriesJobIds(jobs);
  const startedAt = now();
  let statusFailures = 0;
  // Jobs not yet finished, as last seen (all of them before the first answer).
  let unfinished = jobIds;
  const stillMoving = (infos: readonly RetrieveJobInfo[]) =>
    infos
      .filter(job => !isRetrieveJobFinished(job))
      .map(job => job.id)
      .filter((id): id is string => !!id);
  onProgress?.(0);
  for (;;) {
    let infos: readonly RetrieveJobInfo[] | null = null;
    try {
      infos = await repository.loadJobs(jobIds);
      statusFailures = 0;
    } catch (error: unknown) {
      statusFailures += 1;
      if (statusFailures >= MAX_STATUS_FAILURES) {
        return storedFallback('unavailable', unfinished);
      }
    }
    if (isCancelled()) {
      return { status: 'cancelled' };
    }
    if (infos) {
      unfinished = stillMoving(infos);
      const summary = summarizeRetrieveJobs(infos);
      onProgress?.(summary.overallProgress);
      // Waiting for every series: a job that failed will not move any more.
      const allFinished =
        !openOnFirstSeries && infos.length > 0 && infos.every(isRetrieveJobFinished);
      if (allFinished && !summary.done) {
        return storedFallback('retrieveFailed', [], infos);
      }
      if (summary.done || (openOnFirstSeries && isReadyToOpen(infos, firstIds))) {
        return { status: 'open', remainingJobIds: unfinished, modalityId };
      }
      // The first series will not arrive: open what the store has, if anything.
      if (infos.some(job => firstIds.includes(job.id as string) && job.state === 'Failure')) {
        return storedFallback('retrieveFailed', unfinished, infos);
      }
    }
    if (now() - startedAt >= timeoutMs) {
      return storedFallback('timedOut', unfinished);
    }
    await wait(intervalMs);
    if (isCancelled()) {
      return { status: 'cancelled' };
    }
  }
}
