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
  // The version is not known to this viewer, so neither is what its fields mean.
  | 'version'
  // 6.2.x: the call is missing or does not agree with the rest of the result.
  | 'call'
  // The stored fields are missing, out of range or contradict each other.
  | 'unreadable';

export type DeepCoroSyntaxCallReading =
  | {
      /** 6.2.x: the score is scaled, so it always agrees with the call. */
      kind: 'scaled';
      call: DeepCoroSyntaxCall;
      /** As shown, with one decimal; so are the sides. */
      score: number;
      /** Null when they do not add up to the score. */
      sides: { left: number; right: number } | null;
      /** The model's own left + right; never shown beside the score. */
      modelSum: number | null;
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

// The scores and the categories each call can have: from the first score, below the second.
const CALLS: Record<
  DeepCoroSyntaxCall,
  { scores: readonly [number, number]; bandIndexes: readonly number[]; words: RegExp }
> = {
  negative: { scores: [0, 23], bandIndexes: [0, 1], words: /^(?:Zero|Low)\b/ },
  intermediate_or_higher: { scores: [23, 33], bandIndexes: [2], words: /^Intermediate\b/ },
  high: { scores: [33, Infinity], bandIndexes: [3], words: /^High\b/ },
};
// No modified SYNTAX score comes near it: a larger number is not a score.
const MAX_SCORE = 200;
// What rounding to one decimal can add to a number.
const ROUNDING = 0.0501;

/** How a stored result is read. A version that is missing or later than 6.2.x is never guessed. */
export function deepCoroSyntaxVersionKind(
  version: string | null | undefined
): 'earlier' | 'scaled' | 'unsupported' {
  const parts = /^(\d+)\.(\d+)\.\d+$/.exec(version ?? '');
  if (!parts) {
    return 'unsupported';
  }
  const [major, minor] = [Number(parts[1]), Number(parts[2])];
  if (major === 6 && minor === 2) {
    return 'scaled';
  }
  return major < 6 || (major === 6 && minor < 2) ? 'earlier' : 'unsupported';
}

function toTenth(value: number): number {
  return Number(value.toFixed(1));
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

function readSides(territory: unknown): { left: number; right: number } | null {
  return isRecord(territory) &&
    isNumberInRange(territory.left, 0, MAX_SCORE) &&
    isNumberInRange(territory.right, 0, MAX_SCORE)
    ? { left: toTenth(territory.left), right: toTenth(territory.right) }
    : null;
}

function notShown(reason: DeepCoroSyntaxNotShownReason): DeepCoroSyntaxCallReading {
  return { kind: 'not-shown', reason };
}

/**
 * What to show of a stored result, by the version that wrote it. Null when it is one from before
 * 6.2.0 that was read and does not contradict itself: it is then shown as stored. A result that is
 * malformed, contradictory or of an unknown version gives no class and no number.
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
  const { syntax } = predictions;
  if (
    !isRecord(syntax) ||
    !isNumberInRange(syntax.value, 0, MAX_SCORE) ||
    (syntax.unit !== undefined && syntax.unit !== 'points')
  ) {
    return notShown('unreadable');
  }
  return versionKind === 'scaled'
    ? readScaled(value as Record<string, unknown>, predictions, syntax, syntax.value)
    : readEarlier(predictions, syntax, syntax.value);
}

function readEarlier(
  { territory, intermediateToHigh, totalSource }: Record<string, unknown>,
  syntax: Record<string, unknown>,
  score: number
): DeepCoroSyntaxCallReading | null {
  if (!isRecord(intermediateToHigh) || typeof intermediateToHigh.positive !== 'boolean') {
    return notShown('unreadable');
  }
  const { positive, threshold } = intermediateToHigh;
  const lowIndex = CALLS.negative.bandIndexes.some(index => index === syntax.bandIndex);
  const lowWords = typeof syntax.band === 'string' && CALLS.negative.words.test(syntax.band);
  const from23 = CALLS.intermediate_or_higher.scores[0];

  if (!positive) {
    // Every version flags what reaches its threshold, which is under 23.
    const limit = isNumberInRange(threshold, 0, from23) ? threshold : from23;
    const highWords =
      typeof syntax.band === 'string' &&
      (CALLS.intermediate_or_higher.words.test(syntax.band) || CALLS.high.words.test(syntax.band));
    return score > limit + ROUNDING || !lowIndex || highWords ? notShown('unreadable') : null;
  }
  if (score >= from23 && !lowIndex && !lowWords) {
    return null;
  }
  const heads = isRecord(totalSource) && totalSource.modelHeads;
  const alone =
    isRecord(heads) &&
    isNumberInRange(heads.syntax, 0, MAX_SCORE) &&
    isNumberInRange(heads.syntax_left, 0, MAX_SCORE) &&
    isNumberInRange(heads.syntax_right, 0, MAX_SCORE) &&
    isNumberInRange(threshold, 0, heads.syntax) &&
    heads.syntax_left + heads.syntax_right < threshold;
  return {
    kind: 'earlier',
    call: 'intermediate_or_higher',
    estimate: toTenth(score),
    sides: readSides(territory),
    separateTotal: alone ? toTenth(heads.syntax as number) : null,
    sumOfSides: isRecord(totalSource),
  };
}

// Whether the rest of the result says the same as its call. A field that is not there says nothing.
function agreesWithCall(
  call: DeepCoroSyntaxCall,
  score: number,
  { territory, screening, intermediateToHigh }: Record<string, unknown>,
  syntax: Record<string, unknown>
): boolean {
  const { scores, bandIndexes, words } = CALLS[call];
  if (score < scores[0] || score >= scores[1]) {
    return false;
  }
  if (syntax.bandIndex !== undefined && !bandIndexes.some(index => index === syntax.bandIndex)) {
    return false;
  }
  if (syntax.band !== undefined && !(typeof syntax.band === 'string' && words.test(syntax.band))) {
    return false;
  }
  if (
    isRecord(intermediateToHigh) &&
    intermediateToHigh.positive !== undefined &&
    intermediateToHigh.positive !== (call !== 'negative')
  ) {
    return false;
  }
  if (call !== 'negative') {
    return true;
  }
  // Nothing may speak for 23 or more in a result that is shown as under 23.
  const cutoffs = isRecord(screening) && isRecord(screening.cutoffs) ? screening.cutoffs : {};
  const cutoff = cutoffs.intermediate_or_higher;
  const reached =
    isNumberInRange(syntax.modelSum, 0, Infinity) &&
    isNumberInRange(cutoff, 0, Infinity) &&
    syntax.modelSum >= cutoff;
  const sides = readSides(territory);
  return !reached && !(sides && toTenth(sides.left + sides.right) >= scores[1]);
}

function readScaled(
  value: Record<string, unknown>,
  predictions: Record<string, unknown>,
  syntax: Record<string, unknown>,
  stored: number
): DeepCoroSyntaxCallReading {
  const { screening, territory } = predictions;
  const call = isRecord(screening) ? screening.call : null;
  // Compared as shown, with one decimal.
  const score = toTenth(stored);
  if (
    !isOneOf(call, ['negative', 'intermediate_or_higher', 'high'] as const) ||
    !agreesWithCall(call, score, predictions, syntax)
  ) {
    return notShown('call');
  }
  const sides = readSides(territory);
  const texts = isRecord(value.modelRecommendations) ? value.modelRecommendations : {};
  return {
    kind: 'scaled',
    call,
    score,
    sides: sides && toTenth(sides.left + sides.right) === score ? sides : null,
    modelSum: isNumberInRange(syntax.modelSum, 0, MAX_SCORE) ? syntax.modelSum : null,
    advice: { en: adviceAfterSentence(texts.en), fr: adviceAfterSentence(texts.fr) },
  };
}
