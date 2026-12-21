/**
 * Power of a registered model's container, in api-pacs' own words
 * (entity.ModelPower): the list of models reports it as `power`.
 */
export const MODEL_POWERS = [
  'sleeping',
  'waking',
  'running',
  // Being stopped after its idle time.
  'idle_stopping',
  // Its last start failed, or nobody can start it from here.
  'unavailable',
] as const;

export type ModelPower = (typeof MODEL_POWERS)[number];

/**
 * An api-pacs that predates `power` only reports `state`; a plain list of
 * running models reports neither.
 */
export function modelPowerOf(model: { power?: string; state?: string }): ModelPower {
  return (
    MODEL_POWERS.find(power => power === model.power) ??
    MODEL_POWERS.find(power => power === model.state) ??
    'running'
  );
}
