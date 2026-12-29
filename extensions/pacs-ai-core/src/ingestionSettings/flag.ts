import { parseBooleanFeatureFlag } from '../studyProcessing/featureFlags';

/**
 * The "Ingestion performance" block of Workspace Settings > Ingestion Jobs.
 * Off unless the deployed app-config.js sets `ingestionSettings: { enabled: true }`;
 * read on each call, no rebuild needed.
 */
export function ingestionSettingsEnabled(): boolean {
  const config =
    typeof window === 'undefined'
      ? undefined
      : (window as unknown as { config?: { ingestionSettings?: { enabled?: boolean | string } } })
          .config;
  return parseBooleanFeatureFlag(config?.ingestionSettings?.enabled, false);
}
