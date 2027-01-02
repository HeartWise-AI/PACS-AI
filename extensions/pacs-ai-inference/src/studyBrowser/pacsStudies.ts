// The patient's exams that are only on the PACS, and their on-demand retrieval.
//
// The local store (Orthanc) is a cache: images leave it about 24 hours after
// they arrived, so most of a patient's earlier exams are not in it and the
// study browser (a QIDO on the local store) does not list them. The viewer
// asks the PACS for the patient's studies (C-FIND through api-pacs) and shows
// the missing ones; opening one retrieves it (C-MOVE through api-pacs, as the
// work list and "Refresh study from PACS" do), one retrieval per study.

import { useSyncExternalStore } from 'react';
import orthancRepository from '@pacs-ai/extension-core/src/api/orthancRepository';
import { createStudyRefreshRepository } from '../studyRefresh/studyRefreshRepository';
import { pollRetrieveJobs, type RetrieveJobsSummary } from '../studyRefresh/retrieveJobs';
import {
  pacsRetrieveFailureOfError,
  type PacsRetrieveFailure,
} from '../studyRefresh/pacsRetrieveFailure';
import { rememberStudySourceModality, resolveSourceModality } from '../studyRefresh/sourceModality';

export interface PacsStudy {
  studyInstanceUid: string;
  // YYYYMMDD from the PACS (the study list formats it).
  rawDate: string;
  description: string;
  modalities: string;
  numSeries: number;
  // The PACS (DICOM modality id) the study is retrieved from.
  modalityId: string;
}

// Objects that never make an exam on their own (reports, dose, key images).
const NON_EXAM_MODALITIES = new Set(['DOC', 'SR', 'KO', 'PR', 'OT', 'REG', 'RWV']);
export const PACS_STUDIES_LIMIT = 20;

interface FindRequest {
  modalityId: string;
  patientId: string;
}

type FindStudies = (request: FindRequest) => Promise<
  Array<{
    studyInstanceUID?: string;
    studyDate?: string;
    studyDescription?: string;
    modalitiesInStudy?: string;
    numberOfStudyRelatedSeries?: string;
  }>
>;

const EMPTY_FIND_FIELDS = {
  accessionNumber: '',
  institutionName: '',
  modalitiesInStudy: '',
  numberOfStudyRelatedSeries: '',
  patientBirthDate: '',
  patientName: '',
  patientSex: '',
  referringPhysicianName: '',
  requestingPhysician: '',
  studyDate: '',
  studyDescription: '',
  studyId: '',
  studyInstanceUID: '',
  studyTime: '',
};

const defaultFind: FindStudies = async ({ modalityId, patientId }) => {
  const response = await orthancRepository.GetModalityStudies({
    ...EMPTY_FIND_FIELDS,
    modalityId,
    patientId,
  });
  return (response.data?.studies ?? []) as Awaited<ReturnType<FindStudies>>;
};

/** True when the study has an imaging modality (not only reports or dose objects). */
export function isExamStudy(modalities: string): boolean {
  return (modalities || '')
    .split(/[\\/,]+/)
    .map(part => part.trim().toUpperCase())
    .some(part => part && !NON_EXAM_MODALITIES.has(part));
}

export interface FindPacsOnlyStudiesOptions {
  patientId: string | null | undefined;
  // A study of the patient: where the viewer was opened from (source modality).
  studyInstanceUID: string;
  localStudyInstanceUIDs: Iterable<string>;
  find?: FindStudies;
  loadModalities?: () => Promise<Record<string, unknown> | null | undefined>;
}

/**
 * The patient's exams on the PACS that the local store does not have, newest
 * first. Resolves [] when the PACS or the patient is unknown, or on error.
 */
export async function findPacsOnlyStudies({
  patientId,
  studyInstanceUID,
  localStudyInstanceUIDs,
  find = defaultFind,
  loadModalities = createStudyRefreshRepository().loadModalities,
}: FindPacsOnlyStudiesOptions): Promise<PacsStudy[]> {
  const id = (patientId || '').trim();
  if (!id) {
    return [];
  }
  const source = await resolveSourceModality({
    studyInstanceUID,
    loadModalities: loadModalities as never,
  });
  if (!source) {
    return [];
  }
  let answers: Awaited<ReturnType<FindStudies>> = [];
  try {
    answers = await find({ modalityId: source.modalityId, patientId: id });
  } catch (error: unknown) {
    console.warn('PACS study list unavailable', error);
    return [];
  }
  const local = new Set(localStudyInstanceUIDs);
  const seen = new Set<string>();
  const studies: PacsStudy[] = [];
  for (const answer of answers) {
    const uid = (answer.studyInstanceUID || '').trim();
    const modalities = (answer.modalitiesInStudy || '').trim();
    if (!uid || local.has(uid) || seen.has(uid) || !isExamStudy(modalities)) {
      continue;
    }
    seen.add(uid);
    studies.push({
      studyInstanceUid: uid,
      rawDate: (answer.studyDate || '').trim(),
      description: (answer.studyDescription || '').trim(),
      modalities,
      numSeries: Number(answer.numberOfStudyRelatedSeries) || 0,
      modalityId: source.modalityId,
    });
  }
  return studies.sort((a, b) => b.rawDate.localeCompare(a.rawDate)).slice(0, PACS_STUDIES_LIMIT);
}

// ---------------------------------------------------------------------------
// Retrieval state, shared by the study browser and the AI menu.

export type PacsRetrievalPhase = 'retrieving' | 'stored' | 'failed';

export interface PacsRetrievalState {
  phase: PacsRetrievalPhase;
  // Completed retrieval jobs (one per series batch) of the total, when known.
  completed: number;
  total: number;
  progress: number;
  // Why it failed (what the PACS answered); with phase 'failed' only.
  failure?: PacsRetrieveFailure;
}

type Listener = () => void;

const states = new Map<string, PacsRetrievalState>();
const sources = new Map<string, string>();
const listeners = new Set<Listener>();
const storedCallbacks = new Set<(studyInstanceUID: string) => void>();
let snapshot: ReadonlyMap<string, PacsRetrievalState> = new Map();

function emit() {
  snapshot = new Map(states);
  listeners.forEach(listener => listener());
}

function setState(uid: string, state: PacsRetrievalState) {
  states.set(uid, state);
  emit();
}

/** Remembers which PACS a listed study comes from (needed to retrieve it). */
export function registerPacsStudies(studies: readonly PacsStudy[]) {
  for (const study of studies) {
    sources.set(study.studyInstanceUid, study.modalityId);
  }
}

export function isRetrievablePacsStudy(studyInstanceUID: string | null | undefined): boolean {
  return !!studyInstanceUID && sources.has(studyInstanceUID);
}

/** The study browser imported the retrieved study: it is no longer a PACS-only exam. */
export function forgetPacsStudy(studyInstanceUID: string) {
  sources.delete(studyInstanceUID);
}

/** Called once a retrieved study is in the local store (the study browser adds it). */
export function onPacsStudyStored(callback: (studyInstanceUID: string) => void): () => void {
  storedCallbacks.add(callback);
  return () => storedCallbacks.delete(callback);
}

export interface RetrievePacsStudyDeps {
  retrieveStudy?: (request: { modalityId: string; studyInstanceUID: string }) => Promise<string[]>;
  loadJobs?: Parameters<typeof pollRetrieveJobs>[0]['loadJobs'];
  wait?: (ms: number) => Promise<void>;
}

/**
 * Retrieves the study from its PACS into the local store. One retrieval per
 * study at a time: a second call while one runs joins it. Resolves true once
 * the study is stored.
 */
const inflight = new Map<string, Promise<boolean>>();

export function retrievePacsStudy(
  studyInstanceUID: string,
  deps: RetrievePacsStudyDeps = {}
): Promise<boolean> {
  const uid = (studyInstanceUID || '').trim();
  const modalityId = sources.get(uid);
  if (!uid || !modalityId) {
    return Promise.resolve(false);
  }
  const running = inflight.get(uid);
  if (running) {
    return running;
  }
  const repository = createStudyRefreshRepository();
  const retrieveStudy = deps.retrieveStudy ?? repository.retrieveStudy;
  const loadJobs = deps.loadJobs ?? repository.loadJobs;
  const promise = (async () => {
    setState(uid, { phase: 'retrieving', completed: 0, total: 0, progress: 0 });
    try {
      const jobIds = await retrieveStudy({ modalityId, studyInstanceUID: uid });
      await pollRetrieveJobs({
        jobIds,
        loadJobs,
        wait: deps.wait,
        onProgress: (summary: RetrieveJobsSummary) =>
          setState(uid, {
            phase: 'retrieving',
            completed: summary.completed,
            total: summary.total,
            progress: summary.averageProgress,
          }),
      });
      // Recorded once it delivered the study: a later refresh and Write to
      // Study go by it.
      rememberStudySourceModality(uid, modalityId);
      setState(uid, { phase: 'stored', completed: 1, total: 1, progress: 100 });
      // The source stays known until the study browser has imported the
      // study (forgetPacsStudy): a failed import can then be retried.
      storedCallbacks.forEach(callback => callback(uid));
      return true;
    } catch (error: unknown) {
      const failure = pacsRetrieveFailureOfError(error);
      // The reason only: what the server answered can name a machine or a patient.
      console.warn(`PACS retrieval failed (${failure.reason})`);
      setState(uid, { phase: 'failed', completed: 0, total: 0, progress: 0, failure });
      return false;
    } finally {
      inflight.delete(uid);
    }
  })();
  inflight.set(uid, promise);
  return promise;
}

function subscribe(listener: Listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The retrieval state of a study as it is now (for a handler that just awaited it). */
export function getPacsRetrievalState(studyInstanceUID: string): PacsRetrievalState | undefined {
  return states.get((studyInstanceUID || '').trim());
}

/** The retrieval state of every study (re-renders on change). */
export function usePacsRetrievals(): ReadonlyMap<string, PacsRetrievalState> {
  return useSyncExternalStore(subscribe, () => snapshot);
}

/** For tests. */
export function resetPacsStudiesStore() {
  states.clear();
  sources.clear();
  inflight.clear();
  storedCallbacks.clear();
  emit();
}
