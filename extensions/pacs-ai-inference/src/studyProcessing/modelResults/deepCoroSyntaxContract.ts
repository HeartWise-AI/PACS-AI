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

export type DeepCoroSyntaxCallReading =
  | {
      /** 6.2.x: the score is scaled, so it always agrees with the call. */
      scaled: true;
      /** Null when the call is missing or does not agree with the score: no class is then given. */
      call: DeepCoroSyntaxCall | null;
      score: number | null;
      /** Null when they do not add up to the score. */
      sides: { left: number; right: number } | null;
      /** The model's own left + right; never shown beside the score. */
      modelSum: number | null;
      /** What the model says after its first sentence, as plain text. */
      advice: { en: string; fr: string };
    }
  | {
      /** Before 6.2.0: flagged for 23 or more with a number, or its category, under 23. */
      scaled: false;
      call: 'intermediate_or_higher';
      /** The stored number: up to 6.0.6 the network's own total, not a sum of the sides. */
      estimate: number;
      sides: { left: number; right: number } | null;
      /** 6.0.7: the network's own total, when it alone reached the screening threshold. */
      separateTotal: number | null;
      /** 6.0.7: the number is left + right. */
      sumOfSides: boolean;
    };

// The scores each call can have: from the first, below the second.
const CALL_SCORES: Record<DeepCoroSyntaxCall, readonly [number, number]> = {
  negative: [0, 23],
  intermediate_or_higher: [23, 33],
  high: [33, Infinity],
};
const LOW_BAND_INDEX = 1;

/** The versions whose stored score is scaled to agree with the screening call. */
export function isScaledDeepCoroSyntaxVersion(version: string | null): boolean {
  return /^6\.2\.\d+$/.test(version ?? '');
}

// Only 6.2.0 and later store these, so a result that lacks one of them is still known.
function hasScaledScore(predictions: Record<string, unknown>): boolean {
  const { syntax, territory } = predictions;
  return (
    (isRecord(syntax) &&
      (syntax.modelSum !== undefined ||
        (typeof syntax.band === 'string' && /under 23|flagged by the model/.test(syntax.band)))) ||
    (isRecord(territory) && territory.modelLeft !== undefined)
  );
}

function adviceAfterSentence(value: unknown): string {
  const end = '</strong>';
  const position = typeof value === 'string' ? value.lastIndexOf(end) : -1;
  return position < 0 ? '' : (value as string).slice(position + end.length).trim();
}

function readSides(territory: unknown): { left: number; right: number } | null {
  return isRecord(territory) &&
    isNumberInRange(territory.left, 0, Infinity) &&
    isNumberInRange(territory.right, 0, Infinity)
    ? { left: territory.left, right: territory.right }
    : null;
}

/**
 * The screening call that leads the display of a result, or null when the result is shown as
 * stored: one from before 6.2.0 whose number does not contradict its call. The version is optional;
 * the stored fields of 6.2.0 tell it too.
 */
export function readDeepCoroSyntaxCall(
  value: unknown,
  version: string | null = null
): DeepCoroSyntaxCallReading | null {
  if (!isRecord(value) || !isRecord(value.predictions) || !isRecord(value.predictions.syntax)) {
    return null;
  }
  const { syntax, territory, screening, intermediateToHigh, totalSource } = value.predictions;
  const score = isNumberInRange(syntax.value, 0, Infinity) ? syntax.value : null;
  const sides = readSides(territory);

  if (!isScaledDeepCoroSyntaxVersion(version) && !hasScaledScore(value.predictions)) {
    const flagged = isRecord(intermediateToHigh) && intermediateToHigh.positive === true;
    const low =
      score < CALL_SCORES.intermediate_or_higher[0] ||
      isNumberInRange(syntax.bandIndex, 0, LOW_BAND_INDEX);
    if (score === null || !flagged || !low) {
      return null;
    }
    const heads = isRecord(totalSource) && totalSource.modelHeads;
    const alone =
      isRecord(heads) &&
      isNumberInRange(heads.syntax, 0, Infinity) &&
      isNumberInRange(heads.syntax_left, 0, Infinity) &&
      isNumberInRange(heads.syntax_right, 0, Infinity) &&
      isNumberInRange(intermediateToHigh.threshold, 0, heads.syntax) &&
      heads.syntax_left + heads.syntax_right < intermediateToHigh.threshold;
    return {
      scaled: false,
      call: 'intermediate_or_higher',
      estimate: score,
      sides,
      separateTotal: alone ? (heads.syntax as number) : null,
      sumOfSides: isRecord(totalSource),
    };
  }

  const stored = isRecord(screening) ? screening.call : null;
  const known = isOneOf(stored, ['negative', 'intermediate_or_higher', 'high'] as const)
    ? stored
    : null;
  // Compared as shown, with one decimal.
  const shown = score === null ? null : Number(score.toFixed(1));
  const agrees =
    known !== null &&
    shown !== null &&
    shown >= CALL_SCORES[known][0] &&
    shown < CALL_SCORES[known][1];
  const texts = isRecord(value.modelRecommendations) ? value.modelRecommendations : {};
  return {
    scaled: true,
    call: agrees ? known : null,
    score,
    sides:
      sides && score !== null && Math.abs(sides.left + sides.right - score) < 0.05 ? sides : null,
    modelSum: isNumberInRange(syntax.modelSum, 0, Infinity) ? syntax.modelSum : null,
    advice: agrees
      ? { en: adviceAfterSentence(texts.en), fr: adviceAfterSentence(texts.fr) }
      : { en: '', fr: '' },
  };
}
