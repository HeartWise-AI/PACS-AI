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
