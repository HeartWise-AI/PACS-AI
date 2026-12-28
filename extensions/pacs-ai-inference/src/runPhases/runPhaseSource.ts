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
  post<T>(url: string, body: unknown): Promise<{ data: T }>;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const text = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() !== '' ? value.trim() : null;

/** api-pacs's answer to phase-advice, or its `data`; anything else reads as "no phase". */
export function mapRunPhaseAdvice(body: unknown): RunPhaseAdvice {
  const data = isRecord(body) && isRecord(body.data) ? body.data : body;
  const phases: RunPhaseChoice[] = [];
  if (isRecord(data) && Array.isArray(data.phases)) {
    for (const item of data.phases) {
      const phase = isRecord(item) ? text(item.phase) : null;
      if (!phase || phases.some(known => known.phase === phase)) {
        continue;
      }
      const label = isRecord(item) && isRecord(item.label) ? item.label : {};
      phases.push({ phase, label: { fr: text(label.fr), en: text(label.en) } });
    }
  }
  const suggested = isRecord(data) ? text(data.suggestedPhase) : null;
  return {
    phases,
    // Only a phase the user can choose is suggested.
    suggestedPhase: suggested && phases.some(item => item.phase === suggested) ? suggested : null,
    reason: isRecord(data) ? text(data.reason) : null,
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
            { seriesInstanceUIDs, ...(runModality ? { modality: runModality } : {}) }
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
