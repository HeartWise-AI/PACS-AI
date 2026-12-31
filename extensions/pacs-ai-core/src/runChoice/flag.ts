import { parseBooleanFeatureFlag } from '../studyProcessing/featureFlags';

/**
 * Choosing the best run of a model by hand, and editing a run's label in place. Off unless the
 * deployed app-config.js sets `runChoice: { enabled: true }`; read on each call, no rebuild needed.
 * A choice made elsewhere is marked whatever the switch says.
 */
export function runChoiceEnabled(): boolean {
  const config = (typeof window === 'undefined' ? undefined : (window as any).config) as
    | { runChoice?: { enabled?: boolean | string } }
    | undefined;
  return parseBooleanFeatureFlag(config?.runChoice?.enabled, false);
}
