// The coronary segments of a stored DeepCORO-JEPA or DeepCoro CLIP generic result, in the words of
// the model's own report page. A port of `final_reading.py` (the same file in both containers and in
// study-service) and, for DeepCoro CLIP generic, of `segments_of` in its report_html.py. The words
// follow the rules the result names (`final_reading.rules`): fr8 now, fr7 before, fr1 to fr3 in
// older results. Tested against tables written by those files: change it with them.

export interface CoronaryWords {
  en: string;
  fr: string;
}

export interface CoronarySegmentReading {
  segment: string;
  // The exact shown %, null when the model gives no usable one.
  percent: number | null;
  severity: string | null;
  // Severe, critical or occluded: red on the report page.
  severe: boolean;
  // Flagged by the model but shown below its severe limit; the page adds "flagged by the model, to
  // verify" to `words`. Rules before fr7 say it in the words themselves.
  toVerify: boolean;
  // Flagged by the model, or severe.
  flagged: boolean;
  // "mid LAD moderate ~65%"; null for a segment the page does not name (0%, or mild and not flagged).
  words: CoronaryWords | null;
}

export interface CoronaryReading {
  segments: CoronarySegmentReading[];
  // Vessels whose own segments were not imaged.
  notImaged: CoronaryWords[];
}

interface DisplayedSegment {
  percent: number | null;
  state: 'severe' | 'possible' | 'not_flagged';
  occluded: boolean;
  occlusionTag: string | null;
  // DeepCoro CLIP generic before fr7: not severe is never rounded up to 70%.
  belowSevere?: boolean;
}

const NAMES: Record<string, CoronaryWords> = {
  left_main: { en: 'left main', fr: 'tronc commun' },
  prox_lad: { en: 'prox LAD', fr: 'IVA proximale' },
  mid_lad: { en: 'mid LAD', fr: 'IVA moyenne' },
  dist_lad: { en: 'dist LAD', fr: 'IVA distale' },
  D1: { en: 'D1', fr: 'D1' },
  D2: { en: 'D2', fr: 'D2' },
  prox_lcx: { en: 'prox LCx', fr: 'Cx proximale' },
  mid_lcx: { en: 'mid LCx', fr: 'Cx moyenne' },
  dist_lcx: { en: 'dist LCx', fr: 'Cx distale' },
  om1: { en: 'OM1', fr: 'OM1' },
  om2: { en: 'OM2', fr: 'OM2' },
  bx: { en: 'ramus', fr: 'ramus' },
  prox_rca: { en: 'prox RCA', fr: 'CD proximale' },
  mid_rca: { en: 'mid RCA', fr: 'CD moyenne' },
  dist_rca: { en: 'dist RCA', fr: 'CD distale' },
  pda: { en: 'PDA', fr: 'IVP' },
  posterolateral: { en: 'PL', fr: 'RVG' },
};
const VESSELS: { name: CoronaryWords; segments: string[] }[] = [
  { name: { en: 'left main', fr: 'tronc commun' }, segments: ['left_main'] },
  { name: { en: 'LAD', fr: 'IVA' }, segments: ['prox_lad', 'mid_lad', 'dist_lad'] },
  { name: { en: 'LCx', fr: 'Cx' }, segments: ['prox_lcx', 'mid_lcx', 'dist_lcx'] },
  { name: { en: 'RCA', fr: 'CD' }, segments: ['prox_rca', 'mid_rca', 'dist_rca'] },
];
// French agreement: le tronc commun, le ramus; the arteries are feminine.
const MASCULINE = new Set(['left_main', 'bx']);

// English, French feminine, French masculine.
const WORDS: Record<string, [string, string, string]> = {
  occluded: ['occluded', 'occluse', 'occlus'],
  critical: ['critical', 'critique', 'critique'],
  significant: ['significant', 'significative', 'significatif'],
  severe: ['severe', 'sévère', 'sévère'],
  moderate_severe: ['moderate to severe', 'modérée à sévère', 'modéré à sévère'],
  mild_to_moderate: ['mild to moderate', 'légère à modérée', 'léger à modéré'],
  mild_named: ['mild', 'légère', 'léger'],
  moderate: ['moderate', 'modérée', 'modéré'],
  intermediate: ['intermediate', 'intermédiaire', 'intermédiaire'],
  possible: [
    'possible significant lesion',
    'lésion significative possible',
    'lésion significative possible',
  ],
};
const UNNAMED = new Set(['mild', 'normal', 'not_flagged']);
const LEFT_MAIN_SEVERE_FROM = 45;
const EARLIER_RULES = new Set(['fr1', 'fr2', 'fr3']);

/** The rules of a result; one that names none was written before they were stored. */
function rulesOf(finalReading: unknown): string {
  const rules = isRecord(finalReading) ? finalReading.rules : null;
  return typeof rules === 'string' ? rules : 'fr3';
}

/** From fr7: the first % of each word. */
function scale(segment: string): [number, string][] {
  return segment === 'left_main'
    ? [
        [1, 'mild'],
        [30, 'mild_to_moderate'],
        [LEFT_MAIN_SEVERE_FROM, 'severe'],
        [90, 'critical'],
      ]
    : [
        [1, 'mild'],
        [30, 'mild_to_moderate'],
        [50, 'moderate'],
        [70, 'severe'],
        [90, 'critical'],
      ];
}

const nearestTen = (percent: number) => Math.max(Math.floor(percent / 10 + 0.5) * 10, 10);

/** The % printed beside the word: from fr7 it never reaches the next word (69% reads "~65%"). */
function printedPercent(
  segment: string,
  { percent, state, belowSevere }: DisplayedSegment,
  graded: boolean
): number {
  const shown = percent ?? 0;
  const rounded = nearestTen(shown);
  if (graded) {
    const limit = scale(segment).find(([first]) => first > Math.max(shown, 1))?.[0] ?? 100;
    return rounded < limit ? rounded : limit - 5;
  }
  return belowSevere && state !== 'severe' && rounded >= 70 ? 65 : Math.min(rounded, 90);
}

/** From fr7: the word of the exact shown %. */
function severityOf(segment: string, { percent, state, occluded }: DisplayedSegment) {
  if (occluded) {
    return 'occluded';
  }
  if (percent === null) {
    return null;
  }
  if (percent === 0 && state !== 'possible') {
    return 'normal';
  }
  return scale(segment)
    .filter(([first]) => first <= Math.max(percent, 1))
    .pop()![1];
}

function earlierWord(segment: string, { percent, state, occluded }: DisplayedSegment): string {
  if (percent === null) {
    return state === 'possible' ? 'possible' : 'not_flagged';
  }
  if (occluded) {
    return 'occluded';
  }
  if (state === 'severe') {
    return percent >= 90
      ? 'critical'
      : segment === 'left_main' && percent < 70
        ? 'significant'
        : 'severe';
  }
  if (state === 'possible') {
    return percent >= 30 ? 'moderate_severe' : 'mild_to_moderate';
  }
  return percent === 0
    ? 'normal'
    : percent < 30
      ? 'mild'
      : percent < 50
        ? 'moderate'
        : 'intermediate';
}

/** One displayed segment, in the words of `rules`. */
export function wordSegment(
  segment: string,
  shown: DisplayedSegment,
  rules: string
): CoronarySegmentReading {
  const { percent, occlusionTag } = shown;
  const graded = !EARLIER_RULES.has(rules);
  const severity = graded ? severityOf(segment, shown) : null;
  const severe =
    shown.state === 'severe' ||
    shown.occluded ||
    ['severe', 'critical'].includes(severity as string);
  // fr7 still says "possible significant lesion" of a flagged segment without a %.
  const earlier = !graded || (rules === 'fr7' && percent === null);
  const toVerify = !earlier && !severe && shown.state === 'possible';
  const word = earlier
    ? earlierWord(segment, shown)
    : severity === 'mild' && toVerify
      ? 'mild_named'
      : (severity ?? 'not_flagged');
  const name = NAMES[segment];
  let words: CoronaryWords | null = null;
  if (!UNNAMED.has(word)) {
    const [en, feminine, masculine] = WORDS[word];
    const fr = MASCULINE.has(segment) ? masculine : feminine;
    const value = printedPercent(segment, shown, graded);
    const tag = occlusionTag === 'CTO' ? ' (CTO)' : '';
    words =
      word === 'occluded'
        ? { en: `${name.en} ${en}${tag}`, fr: `${name.fr} ${fr}${tag}` }
        : word === 'possible'
          ? { en: `${name.en} ${en}`, fr: `${name.fr} ${fr}` }
          : { en: `${name.en} ${en} ~${value}%`, fr: `${name.fr} ${fr} ~${value} %` };
  } else if (toVerify) {
    words = name; // no usable %: only the flag is said
  }
  return {
    segment,
    percent,
    severity,
    severe,
    toVerify,
    flagged: severe || shown.state === 'possible',
    words,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * The reading of a DeepCORO-JEPA result, from its stored display fields. Null when it has none
 * (before 2.2.3) or when a segment lacks them: nothing is concluded from a part of the segments.
 */
export function jepaReading(result: unknown): CoronaryReading | null {
  const predictions = isRecord(result) ? result.predictions : null;
  const stored = isRecord(predictions) ? predictions.segments : null;
  if (!isRecord(predictions) || !isRecord(stored)) {
    return null;
  }
  const rules = rulesOf(predictions.final_reading);
  const unsupported = Array.isArray(predictions.unsupported_segments)
    ? predictions.unsupported_segments
    : [];
  const segments: CoronarySegmentReading[] = [];
  const notAssessed = new Set<string>();
  for (const segment of Object.keys(NAMES)) {
    const data = stored[segment];
    if (!isRecord(data) || unsupported.includes(segment)) {
      continue;
    }
    if (data.assessed === false) {
      notAssessed.add(segment);
      continue;
    }
    const { display_pct: percent, display_state: state } = data;
    const isNumber = typeof percent === 'number' && Number.isFinite(percent);
    if (
      (percent !== null && !isNumber) ||
      (state !== 'severe' && state !== 'possible' && state !== 'not_flagged')
    ) {
      return null;
    }
    segments.push(
      wordSegment(
        segment,
        {
          percent: isNumber ? Math.trunc(percent as number) : null,
          state,
          occluded: data.display_category === 'occluded',
          occlusionTag: typeof data.occlusion_tag === 'string' ? data.occlusion_tag : null,
        },
        rules
      )
    );
  }
  const notImaged = VESSELS.filter(vessel => vessel.segments.some(name => notAssessed.has(name)));
  return segments.length || notImaged.length
    ? { segments, notImaged: notImaged.map(({ name }) => name) }
    : null;
}

// Segment -> its name in the stored result of DeepCoro CLIP generic (class_mapping.json).
export const CLIP_SEGMENTS: Record<string, string> = {
  left_main: 'Left Main Branch',
  prox_lad: 'Proximal LAD',
  mid_lad: 'Mid LAD',
  dist_lad: 'Distal LAD',
  D1: 'D1 Branch',
  D2: 'D2 Branch',
  prox_lcx: 'Proximal LCX',
  mid_lcx: 'Mid LCX',
  dist_lcx: 'Distal LCX',
  om1: 'OM1 (Obtuse Marginal 1)',
  om2: 'OM2 (Obtuse Marginal 2)',
  bx: 'Branch Vessel',
  prox_rca: 'Proximal RCA',
  mid_rca: 'Mid RCA',
  dist_rca: 'Distal RCA',
  pda: 'Posterior Descending Artery',
  posterolateral: 'Posterolateral Branch',
};
// The only segments whose estimate is usable as a %, all severe from 70%.
const CLIP_PERCENT_SEGMENTS = new Set(['prox_rca', 'mid_rca', 'prox_lad', 'mid_lad', 'prox_lcx']);
const CLIP_MIN_SHOWN_PERCENT = 5;
const CLIP_SEVERE_FROM = 70;

/** The reading of a DeepCoro CLIP generic result; null when a segment is missing. */
export function clipGenericReading(result: unknown): CoronaryReading | null {
  const predictions = isRecord(result) ? result.predictions : null;
  if (!isRecord(result) || !isRecord(predictions)) {
    return null;
  }
  const rules = rulesOf(result.final_reading);
  const graded = !EARLIER_RULES.has(rules);
  const segments: CoronarySegmentReading[] = [];
  for (const [segment, name] of Object.entries(CLIP_SEGMENTS)) {
    const data = predictions[name];
    if (
      !isRecord(data) ||
      typeof data.regression !== 'number' ||
      !Number.isFinite(data.regression) ||
      typeof data.diagnosis_stenosis !== 'string'
    ) {
      return null;
    }
    const flagged = data.diagnosis_stenosis !== 'normal';
    // The word follows the estimate as the page prints it, with one decimal: 69.96 is 70.
    const printed = graded ? Number(data.regression.toFixed(1)) : data.regression;
    let percent =
      CLIP_PERCENT_SEGMENTS.has(segment) && printed >= CLIP_MIN_SHOWN_PERCENT
        ? Math.trunc(printed)
        : null;
    if (percent !== null && !flagged) {
      percent = Math.min(percent, CLIP_SEVERE_FROM - 1);
    }
    const severe = flagged && percent !== null && percent >= CLIP_SEVERE_FROM;
    segments.push(
      wordSegment(
        segment,
        {
          percent,
          state: severe ? 'severe' : flagged ? 'possible' : 'not_flagged',
          occluded: graded && severe && (percent as number) >= 100,
          occlusionTag: null,
          belowSevere: true,
        },
        rules
      )
    );
  }
  return { segments, notImaged: [] };
}
