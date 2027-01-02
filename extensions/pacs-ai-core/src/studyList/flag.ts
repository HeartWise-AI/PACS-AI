import { parseBooleanFeatureFlag } from '../studyProcessing/featureFlags';

/**
 * The study list with the main result of each exam. Off, today's list, unless the deployed
 * app-config.js sets `studyListV2: { enabled: true }`; no rebuild needed.
 */
export function studyListV2Enabled(): boolean {
  const config =
    typeof window === 'undefined'
      ? undefined
      : (window as unknown as { config?: { studyListV2?: { enabled?: boolean | string } } }).config;
  return parseBooleanFeatureFlag(config?.studyListV2?.enabled, false);
}
