import { useEffect, useState } from 'react';
import {
  ECHO_SR_MODEL_NAME,
  ECHO_SR_NOT_READ,
  type EchoSrNotRead,
  type EchoSrResultPayload,
  parseEchoSrResultPayload,
} from '../studyProcessing/modelResults/echoSrContract';
import { ECHO_ALIGN_MODEL_NAMES } from '../studyProcessing/modelResults/echoAlignContract';
import {
  createViewerResultsRepository,
  type ViewerResultsRepository,
} from './viewerResultsRepository';

// Echo AI models whose drawer uses the study's measured SR values.
export const MEASURED_FIRST_MODELS = new Set(['PanEcho', 'EchoPrime', ...ECHO_ALIGN_MODEL_NAMES]);
// Structured echo report (sections by structure, measured values interleaved, conclusion):
// the measured values go into the report instead of the block above it.
export const STRUCTURED_REPORT_MODELS = new Set(['PanEcho', ...ECHO_ALIGN_MODEL_NAMES]);

export type MeasuredValuesRepository = Pick<
  ViewerResultsRepository,
  'loadLatestResults' | 'loadJobResult'
>;

/** Null: the study has no SR result. ECHO_SR_NOT_READ: it may have one, which could not be read. */
export type StudyMeasuredValues = EchoSrResultPayload | EchoSrNotRead | null;

async function loadMeasuredValues(
  repository: MeasuredValuesRepository,
  studyInstanceUID: string
): Promise<StudyMeasuredValues> {
  const results = await repository.loadLatestResults(studyInstanceUID);
  const measured = results.find(result => result.modelName === ECHO_SR_MODEL_NAME);
  if (!measured) {
    return null;
  }
  if (!measured.studyServiceJobId || !repository.loadJobResult) {
    return ECHO_SR_NOT_READ;
  }
  const stored = await repository.loadJobResult(measured);
  return parseEchoSrResultPayload(stored.result) ?? ECHO_SR_NOT_READ;
}

/**
 * The measured SR values of a study for a page outside the viewer, read as the viewer reads them.
 * Undefined while they load: a report must not be shown without them before it is known that there
 * are none. Nothing is loaded for a model that does not use them.
 */
export function useStudyMeasuredValues(
  selection: { studyInstanceUID: string; executionId: string; modelName: string } | null,
  repository?: MeasuredValuesRepository
): StudyMeasuredValues | undefined {
  const isUsed = !!selection && MEASURED_FIRST_MODELS.has(selection.modelName);
  // Read again for each result opened: the SR may have come since.
  const key = isUsed ? JSON.stringify([selection.studyInstanceUID, selection.executionId]) : null;
  const [loaded, setLoaded] = useState<{ key: string; values: StudyMeasuredValues } | null>(null);

  useEffect(() => {
    setLoaded(null);
    if (!key || !selection) {
      return;
    }
    let cancelled = false;
    const show = (values: StudyMeasuredValues) => !cancelled && setLoaded({ key, values });
    loadMeasuredValues(
      repository ?? createViewerResultsRepository(),
      selection.studyInstanceUID
    ).then(show, () => show(ECHO_SR_NOT_READ));
    return () => {
      cancelled = true;
    };
    // The key identifies what is loaded.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, repository]);

  if (!key) {
    return null;
  }
  return loaded?.key === key ? loaded.values : undefined;
}
