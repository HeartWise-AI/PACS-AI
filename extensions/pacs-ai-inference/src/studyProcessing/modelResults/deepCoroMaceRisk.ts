/**
 * The combined score of DeepCORO-MACE and its risk group (Robert, 2027-01-02). The container stores it
 * from 1.1.0 (`predictions.riskScore`); for a 1.0.x result it is computed here from the stored
 * probabilities, with the container's rule (inference-models/DeepCORO-MACE/risk_score.py).
 */
export const DEEP_CORO_MACE_RISK_OUTCOMES = [
  'urgentRevascularization',
  'nonFatalMyocardialInfarction',
  'completeCoronaryOcclusion',
] as const;

export type DeepCoroMaceRiskGroup = 'low' | 'intermediate' | 'high';

export interface DeepCoroMaceRisk {
  value: number;
  group: DeepCoroMaceRiskGroup;
}

const CUTOFF_LOW = 0.22;
const CUTOFF_HIGH = 0.52;

// The validation exams: in all, with one of the three events within 1 year, and by group. `exams` of the
// low group are those without an event.
export const DEEP_CORO_MACE_VALIDATION = { total: 262, events: 75, rate: 29 } as const;
export const DEEP_CORO_MACE_GROUPS = {
  low: { total: 152, exams: 136, rate: 89 },
  intermediate: { total: 62, exams: 29, rate: 47 },
  high: { total: 48, exams: 30, rate: 62 },
} as const;
export const DEEP_CORO_MACE_SUBSCORES = [
  { key: 'urgentRevascularization', auroc: 0.77, events: 61 },
  { key: 'nonFatalMyocardialInfarction', auroc: 0.78, events: 21 },
  { key: 'completeCoronaryOcclusion', auroc: 0.85, events: 20 },
  { key: 'compositeMace', auroc: 0.69, events: 105 },
] as const;

/** Python's round(): toFixed, but an exact half goes to the even digit, as in the model's report. */
function roundLikeModel(value: number, digits: number): number {
  const scaled = value * 10 ** digits;
  const below = Math.floor(scaled);
  if (scaled - below === 0.5 && Number.isInteger(value * 2 ** (digits + 1))) {
    return (below % 2 ? below + 1 : below) / 10 ** digits;
  }
  return Number(value.toFixed(digits));
}

function riskGroup(value: number): DeepCoroMaceRiskGroup {
  if (value < CUTOFF_LOW) {
    return 'low';
  }
  return value < CUTOFF_HIGH ? 'intermediate' : 'high';
}

function record(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
}

/** Null when one of the three probabilities is missing, or when the stored score is not theirs. */
export function readDeepCoroMaceRisk(predictions: unknown): DeepCoroMaceRisk | null {
  const { primary, riskScore } = record(predictions);
  const probabilities = DEEP_CORO_MACE_RISK_OUTCOMES.map(
    key => record(record(primary)[key]).probability
  );
  if (!probabilities.every((p): p is number => typeof p === 'number' && p >= 0 && p <= 1)) {
    return null;
  }
  const [revascularization, infarction, occlusion] = probabilities;
  const value = roundLikeModel(1 - (1 - revascularization) * (1 - infarction) * (1 - occlusion), 3);
  const risk = { value, group: riskGroup(value) };
  if (riskScore !== undefined) {
    const stored = record(riskScore);
    if (stored.value !== risk.value || stored.group !== risk.group) {
      return null;
    }
  }
  return risk;
}

function decimals(value: number, digits: number, locale?: string): string {
  return new Intl.NumberFormat(locale, {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(roundLikeModel(value, digits));
}

/** Two decimals, or three where two would read as another group: 0.519 is never "0.52". */
export function formatDeepCoroMaceRisk(value: number, locale?: string): string {
  return decimals(value, riskGroup(roundLikeModel(value, 2)) === riskGroup(value) ? 2 : 3, locale);
}

/** Two decimals, or three under 0.01. */
export function formatDeepCoroMaceSubscore(value: number, locale?: string): string {
  return decimals(value, value >= 0.01 ? 2 : 3, locale);
}
