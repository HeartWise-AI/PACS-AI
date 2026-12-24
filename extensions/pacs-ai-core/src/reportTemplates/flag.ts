import { parseBooleanFeatureFlag } from '../studyProcessing/featureFlags';

/**
 * Report templates and dot phrases. Off unless the deployed app-config.js sets
 * `reportTemplates: { enabled: true }`; read on each call, no rebuild needed.
 */
export function reportTemplatesEnabled(): boolean {
  const config = (typeof window === 'undefined' ? undefined : (window as any).config) as
    | { reportTemplates?: { enabled?: boolean | string } }
    | undefined;
  return parseBooleanFeatureFlag(config?.reportTemplates?.enabled, false);
}
