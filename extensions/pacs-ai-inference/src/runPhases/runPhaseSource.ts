import Api from '@pacs-ai/extension-core/src/pacsAPIAxios';
import type {
  GetInferenceAvailableModelsResponse,
  RunPhaseAdvice,
  RunPhaseChoice,
  RunPhaseSource,
} from '@pacs-ai/extension-core/src/api/inferenceDTO';
import {
  procedurePhaseModels,
  procedurePhasesEnabled,
} from '@pacs-ai/extension-core/src/procedurePhases/flag';

type RunPhaseHTTPClient = {
  post<T>(url: string, body: unknown, options?: { timeout?: number }): Promise<{ data: T }>;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const text = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() !== '' ? value.trim() : null;

/**
 * api-pacs's answer to phase-advice, or its `data`. "No phases" is only what the server says in
 * so many words (an empty list): an answer that is not one, or a phase without a name, is an
 * error, never a model without phases. A run could otherwise start without its phase.
 */
export function mapRunPhaseAdvice(body: unknown): RunPhaseAdvice {
  if (isRecord(body) && body.success === false) {
    throw new Error('The phase advice was refused.');
  }
  const data = isRecord(body) && 'data' in body ? body.data : body;
  if (!isRecord(data) || !Array.isArray(data.phases)) {
    throw new Error('The phase advice is not one.');
  }
  const phases: RunPhaseChoice[] = [];
  for (const item of data.phases) {
    // api-pacs says `phase`; study-service's own name is `id`.
    const phase = isRecord(item) ? (text(item.phase) ?? text(item.id)) : null;
    if (!phase) {
      throw new Error('A phase of the advice has no name.');
    }
    if (phases.some(known => known.phase === phase)) {
      continue;
    }
    const label = isRecord(item) && isRecord(item.label) ? item.label : {};
    const warning = isRecord(item) ? text(item.warning) : null;
    phases.push({
      phase,
      label: { fr: text(label.fr), en: text(label.en) },
      ...(warning ? { warning } : {}),
    });
  }
  const suggested = text(data.suggestedPhase);
  return {
    phases,
    // Only a phase the user can choose is suggested.
    suggestedPhase: suggested && phases.some(item => item.phase === suggested) ? suggested : null,
    reason: text(data.reason),
  };
}

// The phases of a model do not depend on the exam: the list last read is what the user is asked
// when the request for an exam fails. Only the hint is lost.
const lastPhases = new Map<string, RunPhaseChoice[]>();
// A hint is not worth a long wait in front of a disabled button.
export const RUN_PHASE_ADVICE_TIMEOUT_MS = 8000;

/** For the tests: forget the phases read. */
export function forgetRunPhases(): void {
  lastPhases.clear();
}

/**
 * What the series pop-up needs to ask the procedure phase of a run on ticked series; null with
 * the procedure phases switch off. Whether the model has phases is the server's to say: a model
 * without them answers no phase, and the pop-up asks nothing.
 */
export function createRunPhaseSource(
  model: GetInferenceAvailableModelsResponse | null | undefined,
  modality: string | null | undefined,
  dependencies: { client?: RunPhaseHTTPClient; timeoutMs?: number } = {}
): RunPhaseSource | null {
  const modelRef = model?.containerId?.trim() || model?.modelId?.trim();
  if (!procedurePhasesEnabled() || !modelRef) {
    return null;
  }
  const runModality = modality?.trim();
  return {
    async advise(studyInstanceUID, seriesInstanceUIDs) {
      const client = dependencies.client ?? (Api() as RunPhaseHTTPClient);
      const memory = `${modelRef}\n${runModality ?? ''}`;
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const response = await Promise.race([
          client.post<unknown>(
            `/v1/inference/worklist/studies/${encodeURIComponent(studyInstanceUID)}/models/${encodeURIComponent(modelRef)}/phase-advice`,
            { seriesInstanceUIDs, ...(runModality ? { modality: runModality } : {}) },
            // The request itself ends with the wait.
            { timeout: dependencies.timeoutMs ?? RUN_PHASE_ADVICE_TIMEOUT_MS }
          ),
          new Promise<never>((_resolve, reject) => {
            timer = setTimeout(
              () => reject(new Error('phase advice timed out')),
              dependencies.timeoutMs ?? RUN_PHASE_ADVICE_TIMEOUT_MS
            );
          }),
        ]);
        const advice = mapRunPhaseAdvice(response.data);
        lastPhases.set(memory, advice.phases);
        return advice;
      } catch (error) {
        // The last answer for the model, "no phases" included: the question is asked without
        // its hint, or not asked.
        const phases = lastPhases.get(memory);
        if (phases) {
          return { phases, suggestedPhase: null, reason: null };
        }
        // Never answered: only a model listed as having phases waits for them. An outage of
        // the advice must not stop the manual run of any other model.
        const name = model?.modelName?.trim().toLowerCase();
        if (name && procedurePhaseModels().some(known => known.trim().toLowerCase() === name)) {
          throw error;
        }
        return { phases: [], suggestedPhase: null, reason: null };
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
