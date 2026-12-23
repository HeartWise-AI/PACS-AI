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
