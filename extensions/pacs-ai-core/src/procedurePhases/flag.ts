import { parseBooleanFeatureFlag } from '../studyProcessing/featureFlags';

/**
 * Procedure phases of an exam (diagnostic, post-PCI): one result per phase. Off unless the
 * deployed app-config.js sets `phases: { enabled: true }`; read on each call, no rebuild needed.
 */
export function procedurePhasesEnabled(): boolean {
  const config = (typeof window === 'undefined' ? undefined : (window as any).config) as
    | { phases?: { enabled?: boolean | string } }
    | undefined;
  return parseBooleanFeatureFlag(config?.phases?.enabled, false);
}

const PHASE_MODELS = ['DeepCORO-JEPA'];

/**
 * The models known to have procedure phases when the server cannot say: `phases.models` of the
 * deployed app-config.js, DeepCORO-JEPA when absent. The server's answer always comes first.
 */
export function procedurePhaseModels(): string[] {
  const config = (typeof window === 'undefined' ? undefined : (window as any).config) as
    | { phases?: { models?: unknown } }
    | undefined;
  const models = config?.phases?.models;
  return Array.isArray(models)
    ? models.filter((name): name is string => typeof name === 'string' && name.trim() !== '')
    : PHASE_MODELS;
}
