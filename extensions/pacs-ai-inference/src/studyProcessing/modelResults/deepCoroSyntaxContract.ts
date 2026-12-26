export const DEEP_CORO_SYNTAX_MODEL_NAME = 'DeepCORO-SYNTAX';
export const DEEP_CORO_SYNTAX_SUPPORTED_MODEL_VERSIONS = ['5.0.0'] as const;

export const DEEP_CORO_SYNTAX_BANDS = [
  'Zero',
  'Low (1-22)',
  'Intermediate (23-32)',
  'High (>=33)',
] as const;
export const DEEP_CORO_SYNTAX_SEVERITY_CLASSES = ['0', '1-22', '23-32', '>=33'] as const;

export type DeepCoroSyntaxBand = (typeof DEEP_CORO_SYNTAX_BANDS)[number];
export type DeepCoroSyntaxSeverityClass = (typeof DEEP_CORO_SYNTAX_SEVERITY_CLASSES)[number];

export interface DeepCoroSyntaxResultPayload {
  diagnosis: string;
  predictions: {
    syntax: {
      value: number;
      unit: 'points';
      band: DeepCoroSyntaxBand;
      bandIndex: number;
    };
    territory: {
      left: number;
      right: number;
      unit: 'points';
    };
    severityHead: {
      class: DeepCoroSyntaxSeverityClass;
      probabilities: Record<DeepCoroSyntaxSeverityClass, number>;
    };
    intermediateToHigh: {
      positive: boolean;
      threshold: number;
      note: string;
    };
  };
  modelRecommendations: {
    en: string;
    fr: string;
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNumberInRange(value: unknown, minimum: number, maximum: number): value is number {
  return (
    typeof value === 'number' && Number.isFinite(value) && value >= minimum && value <= maximum
  );
}

function isOneOf<T extends string>(value: unknown, options: readonly T[]): value is T {
  return typeof value === 'string' && options.some(option => option === value);
}

export function parseDeepCoroSyntaxResultPayload(
  value: unknown
): DeepCoroSyntaxResultPayload | null {
  if (
    !isRecord(value) ||
    typeof value.diagnosis !== 'string' ||
    !isRecord(value.predictions) ||
    !isRecord(value.modelRecommendations)
  ) {
    return null;
  }

  const { predictions, modelRecommendations } = value;
  const syntax = predictions.syntax;
  const territory = predictions.territory;
  const severityHead = predictions.severityHead;
  const intermediateToHigh = predictions.intermediateToHigh;

  if (
    !isRecord(syntax) ||
    !isRecord(territory) ||
    !isRecord(severityHead) ||
    !isRecord(severityHead.probabilities) ||
    !isRecord(intermediateToHigh) ||
    !isNumberInRange(syntax.value, 0, 100) ||
    syntax.unit !== 'points' ||
    !isOneOf(syntax.band, DEEP_CORO_SYNTAX_BANDS) ||
    !Number.isInteger(syntax.bandIndex) ||
    !isNumberInRange(syntax.bandIndex, 0, 3) ||
    !isNumberInRange(territory.left, 0, 100) ||
    !isNumberInRange(territory.right, 0, 100) ||
    territory.unit !== 'points' ||
    !isOneOf(severityHead.class, DEEP_CORO_SYNTAX_SEVERITY_CLASSES) ||
    typeof intermediateToHigh.positive !== 'boolean' ||
    !isNumberInRange(intermediateToHigh.threshold, 0, 100) ||
    typeof intermediateToHigh.note !== 'string' ||
    typeof modelRecommendations.en !== 'string' ||
    typeof modelRecommendations.fr !== 'string'
  ) {
    return null;
  }

  const probabilities = {} as Record<DeepCoroSyntaxSeverityClass, number>;
  for (const severityClass of DEEP_CORO_SYNTAX_SEVERITY_CLASSES) {
    const probability = severityHead.probabilities[severityClass];
    if (!isNumberInRange(probability, 0, 1)) {
      return null;
    }
    probabilities[severityClass] = probability;
  }

  return {
    diagnosis: value.diagnosis,
    predictions: {
      syntax: {
        value: syntax.value,
        unit: 'points',
        band: syntax.band,
        bandIndex: syntax.bandIndex,
      },
      territory: { left: territory.left, right: territory.right, unit: 'points' },
      severityHead: { class: severityHead.class, probabilities },
      intermediateToHigh: {
        positive: intermediateToHigh.positive,
        threshold: intermediateToHigh.threshold,
        note: intermediateToHigh.note,
      },
    },
    modelRecommendations: {
      en: modelRecommendations.en,
      fr: modelRecommendations.fr,
    },
  };
}

// 6.0.0 to 6.0.4 wrote the position against the screening threshold in their summary. 6.0.5 writes
// the category of the score instead, in the words below.
const THRESHOLD_SENTENCES = {
  en: /(?:Above|Below) the intermediate-to-high operating threshold\. /,
  fr: /(?:Au-dessus du|Sous le) seuil intermédiaire-à-élevé\. /,
} as const;
const CATEGORY_SENTENCES = {
  en: ['zero', 'low', 'intermediate', 'high'].map(name => `In the ${name} category. `),
  fr: ['zéro', 'faible', 'intermédiaire', 'élevée'].map(name => `Dans la catégorie ${name}. `),
} as const;

/**
 * The stored result with the summary worded as 6.0.5 writes it. The category is the stored band,
 * the one of the badge: the model takes it before it rounds the score, so 32.96 is stored as 33.0
 * and Intermediate, and the rounded score cannot give it back. Without a known band the threshold
 * sentence is left out. The tables show plain text, so the <strong> tags of the summary go too;
 * the longest one then has 393 characters, within the 400 the tables show. Any other result is
 * returned as it is.
 */
export function withDeepCoroSyntaxCategory(modelName: string, value: unknown): unknown {
  if (
    modelName !== DEEP_CORO_SYNTAX_MODEL_NAME ||
    !isRecord(value) ||
    !isRecord(value.modelRecommendations)
  ) {
    return value;
  }
  const syntax = isRecord(value.predictions) ? value.predictions.syntax : null;
  const band = DEEP_CORO_SYNTAX_BANDS.findIndex(name => isRecord(syntax) && syntax.band === name);
  const modelRecommendations = { ...value.modelRecommendations };
  for (const language of ['en', 'fr'] as const) {
    const text = modelRecommendations[language];
    if (typeof text === 'string') {
      modelRecommendations[language] = text
        .replace(THRESHOLD_SENTENCES[language], CATEGORY_SENTENCES[language][band] ?? '')
        .replace(/<\/?strong>/g, '');
    }
  }
  return { ...value, modelRecommendations };
}

export type DeepCoroSyntaxCall = 'negative' | 'intermediate_or_higher' | 'high';

/** Why no class and no number of a result are shown. */
export type DeepCoroSyntaxNotShownReason =
  // The version is missing or not known to this viewer, so neither is what its fields mean.
  | 'version'
  // 6.2.x: the call is missing, or not one that this viewer knows.
  | 'call'
  // The stored fields are missing, out of range or contradict each other.
  | 'unreadable';

export type DeepCoroSyntaxCallReading =
  | {
      /** 6.2.x: the score is scaled, so it always agrees with the call. */
      kind: 'scaled';
      call: DeepCoroSyntaxCall;
      score: number;
      /** They add up to the score. */
      sides: { left: number; right: number };
      /** The model's own left + right; never shown beside the score. */
      modelSum: number;
      /** What the model says after its first sentence, as plain text; '' when not found. */
      advice: { en: string; fr: string };
    }
  | {
      /** Before 6.2.0: flagged for 23 or more with a number, or its category, under 23. */
      kind: 'earlier';
      call: 'intermediate_or_higher';
      /** The stored number: up to 6.0.6 the network's own total, not a sum of the sides. */
      estimate: number;
      sides: { left: number; right: number } | null;
      /** 6.0.7: the network's own total, when it alone reached the screening threshold. */
      separateTotal: number | null;
      /** 6.0.7: the number is left + right. */
      sumOfSides: boolean;
    }
  | { kind: 'not-shown'; reason: DeepCoroSyntaxNotShownReason };

// The checks below are those of study-service (cardio-agent, report_elements/checks.py), so that a
// result is read here and in the reports, or in neither.

const CALLS = ['negative', 'intermediate_or_higher', 'high'] as const;
// How the stored text of each category starts, in every version.
const CATEGORY_WORDS = ['Zero', 'Low', 'Intermediate', 'High'];
const LOW = 1;
// No modified SYNTAX score comes near it: a larger number is not a score.
const MAX_SCORE = 200;

type VersionKind =
  // Up to 6.0.6: the total of the network. The category and the call were read before it was
  // rounded: 22.96 is stored as 23.0 with the category under 23.
  | 'own-total'
  // 6.0.7: left + right, rounded once. That sum and the total of the network count for the call.
  | 'sum'
  // 6.2.x.
  | 'scaled'
  // Missing, later, or never deployed (6.1.x): never guessed.
  | 'unsupported';

export function deepCoroSyntaxVersionKind(version: string | null | undefined): VersionKind {
  const parts = /^(\d+)\.(\d+)\.(\d+)$/.exec(version ?? '');
  const [major, minor, patch] = (parts ?? []).slice(1).map(Number);
  if (major === 5 || (major === 6 && minor === 0 && patch < 7)) {
    return 'own-total';
  }
  if (major === 6 && minor === 0 && patch === 7) {
    return 'sum';
  }
  return major === 6 && minor === 2 ? 'scaled' : 'unsupported';
}

function toTenth(value: number): number {
  return Number(value.toFixed(1));
}

/** Every version stores its scores with one decimal. */
function isStoredScore(value: unknown): value is number {
  return isNumberInRange(value, 0, MAX_SCORE) && toTenth(value) === value;
}

function isFiniteNumber(value: unknown): value is number {
  return isNumberInRange(value, -Infinity, Infinity);
}

/** The index of the stored category, which its text repeats; null when they disagree. */
function readCategory(syntax: Record<string, unknown>): number | null {
  const { band, bandIndex } = syntax;
  const words = typeof bandIndex === 'number' ? CATEGORY_WORDS[bandIndex] : undefined;
  return words && typeof band === 'string' && band.startsWith(words) ? (bandIndex as number) : null;
}

/** The category of a number: zero under 0.5, low, 23 or more, 33 or more. */
function categoryOf(score: number): number {
  return score < 0.5 ? 0 : LOW + Number(score >= 23) + Number(score >= 33);
}

function readSides(territory: unknown): { left: number; right: number } | null {
  return isRecord(territory) && isStoredScore(territory.left) && isStoredScore(territory.right)
    ? { left: territory.left, right: territory.right }
    : null;
}

function adviceAfterSentence(value: unknown): string {
  const end = '</strong>';
  const position = typeof value === 'string' ? value.indexOf(end) : -1;
  return position < 0
    ? ''
    : (value as string)
        .slice(position + end.length)
        .split(/<\/?strong>/)
        .join('')
        .trim();
}

function notShown(reason: DeepCoroSyntaxNotShownReason): DeepCoroSyntaxCallReading {
  return { kind: 'not-shown', reason };
}

/**
 * What to show of a stored result, by the version that wrote it. Null when it is one from before
 * 6.2.0 that agrees with itself: it is then shown as stored. A result that is malformed,
 * contradictory or of an unknown version gives no class and no number.
 */
export function readDeepCoroSyntaxCall(
  value: unknown,
  version: string | null | undefined
): DeepCoroSyntaxCallReading | null {
  const versionKind = deepCoroSyntaxVersionKind(version);
  if (versionKind === 'unsupported') {
    return notShown('version');
  }
  const predictions = isRecord(value) && isRecord(value.predictions) ? value.predictions : {};
  const syntax = isRecord(predictions.syntax) ? predictions.syntax : {};
  const category = readCategory(syntax);
  const score = syntax.value;
  if (
    category === null ||
    !isStoredScore(score) ||
    (syntax.unit !== undefined && syntax.unit !== 'points')
  ) {
    return notShown('unreadable');
  }
  if (versionKind === 'scaled') {
    const { modelRecommendations } = value as Record<string, unknown>;
    return readScaled(predictions, syntax, score, category, modelRecommendations);
  }
  return readEarlier(predictions, score, category, versionKind === 'sum');
}

function readEarlier(
  { territory, intermediateToHigh, totalSource }: Record<string, unknown>,
  score: number,
  category: number,
  isSum: boolean
): DeepCoroSyntaxCallReading | null {
  const { positive, threshold } = isRecord(intermediateToHigh)
    ? intermediateToHigh
    : ({} as Record<string, unknown>);
  if (
    typeof positive !== 'boolean' ||
    !isFiniteNumber(threshold) ||
    threshold <= 0 ||
    threshold >= 23 ||
    (category > LOW && !positive)
  ) {
    return notShown('unreadable');
  }

  let separateTotal: number | null = null;
  if (isSum) {
    const heads = isRecord(totalSource) && totalSource.modelHeads;
    if (
      !isRecord(heads) ||
      !isNumberInRange(heads.syntax, 0, Infinity) ||
      !isNumberInRange(heads.syntax_left, 0, Infinity) ||
      !isNumberInRange(heads.syntax_right, 0, Infinity)
    ) {
      return notShown('unreadable');
    }
    const sum = heads.syntax_left + heads.syntax_right;
    if (
      Math.abs(sum - score) > 0.0501 ||
      category !== categoryOf(score) ||
      positive !== Math.max(sum, heads.syntax) >= threshold
    ) {
      return notShown('unreadable');
    }
    separateTotal = positive && sum < threshold ? heads.syntax : null;
  } else {
    // Both limits of a category are allowed, as for the threshold: the number was rounded after.
    const limits = [0, 0.5, 23, 33, MAX_SCORE];
    const limit = toTenth(threshold);
    if (
      score < limits[category] ||
      score > limits[category + 1] ||
      (positive ? score < limit : score > limit) ||
      (totalSource !== undefined && totalSource !== null)
    ) {
      return notShown('unreadable');
    }
  }

  if (!positive || category > LOW) {
    return null;
  }
  return {
    kind: 'earlier',
    call: 'intermediate_or_higher',
    estimate: score,
    sides: readSides(territory),
    separateTotal,
    sumOfSides: isSum,
  };
}

function readScaled(
  { territory, screening, intermediateToHigh }: Record<string, unknown>,
  { modelSum }: Record<string, unknown>,
  score: number,
  category: number,
  texts: unknown
): DeepCoroSyntaxCallReading {
  const call = isRecord(screening) ? screening.call : null;
  if (!isOneOf(call, CALLS)) {
    return notShown('call');
  }
  // The cut-offs are on the scale of the model's own sum.
  const cutoffs = isRecord(screening) && isRecord(screening.cutoffs) ? screening.cutoffs : {};
  const { intermediate_or_higher: from23, high: from33 } = cutoffs;
  const sides = readSides(territory);
  if (
    !sides ||
    !isNumberInRange(modelSum, 0, Infinity) ||
    !isFiniteNumber(from23) ||
    !isFiniteNumber(from33) ||
    from23 <= 0 ||
    from23 >= from33
  ) {
    return notShown('unreadable');
  }
  const level = Number(modelSum >= from23) + Number(modelSum >= from33);
  if (
    call !== CALLS[level] ||
    !isRecord(intermediateToHigh) ||
    intermediateToHigh.positive !== level > 0 ||
    level !== Number(score >= 23) + Number(score >= 33) ||
    category !== categoryOf(score) ||
    toTenth(sides.left + sides.right) !== score
  ) {
    return notShown('unreadable');
  }
  const { en, fr } = isRecord(texts) ? texts : ({} as Record<string, unknown>);
  return {
    kind: 'scaled',
    call,
    score,
    sides,
    modelSum,
    advice: { en: adviceAfterSentence(en), fr: adviceAfterSentence(fr) },
  };
}

/**
 * Whether the model flagged a result for 23 or more, the one call that every version makes. Null
 * when the result is not shown.
 */
export function readDeepCoroSyntaxFlag(
  value: unknown,
  version: string | null | undefined
): boolean | null {
  const reading = readDeepCoroSyntaxCall(value, version);
  if (reading === null) {
    // Read and shown as stored: the flag was checked.
    const { predictions } = value as { predictions: { intermediateToHigh: { positive: boolean } } };
    return predictions.intermediateToHigh.positive;
  }
  return reading.kind === 'not-shown' ? null : reading.call !== 'negative';
}
