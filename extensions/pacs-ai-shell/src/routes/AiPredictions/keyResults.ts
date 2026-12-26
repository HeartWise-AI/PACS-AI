// One-line key result of a completed model run, computed from the result
// payload the viewer already loads for the result drawer. The gateway does not
// store a summary; the rules follow the chat agent's findings digest
// (cardio-agent `findings_digest.py`): the model's own calls and flags are
// reported, never re-thresholded. Only the main models are summarised;
// anything else (or an unexpected payload) has no key result.

import { parseEmbeddedJSON } from '@pacs-ai/extension-inference/src/studyProcessing/readableResult';
import {
  type DeepCoroSyntaxCall,
  type DeepCoroSyntaxNotShownReason,
  deepCoroSyntaxVersionKind,
  readDeepCoroSyntaxCall,
  readDeepCoroSyntaxFlag,
} from '@pacs-ai/extension-inference/src/studyProcessing/modelResults/deepCoroSyntaxContract';
import {
  clipGenericReading,
  type CoronaryReading,
  type CoronarySegmentReading,
  jepaReading,
} from '@pacs-ai/extension-inference/src/studyProcessing/modelResults/coronaryReading';
import { viewerLocale } from '@pacs-ai/extension-core/src/utils/viewerDate';

export type Translate = (key: string, options?: Record<string, unknown>) => string;

export type KeyResultModel =
  | 'jepa'
  | 'clip-generic'
  | 'syntax'
  | 'cto'
  | 'mace'
  | 'cathef-clip'
  | 'deeprv-clip'
  | 'panecho';

const MODEL_KEYS: Record<string, KeyResultModel> = {
  deepcorojepa: 'jepa',
  deepcoroclipgeneric: 'clip-generic',
  deepcorosyntax: 'syntax',
  deepcorocto: 'cto',
  deepcoromace: 'mace',
  cathefclip: 'cathef-clip',
  deeprvclip: 'deeprv-clip',
  panecho: 'panecho',
};

export function keyResultModel(modelName: string): KeyResultModel | null {
  return MODEL_KEYS[modelName.toLowerCase().replace(/[^a-z0-9]/g, '')] ?? null;
}

// Segment names as the JEPA projection publishes them (study_results.py).
const JEPA_SEGMENTS: Record<string, string> = {
  left_main: 'Left main',
  prox_lad: 'Proximal LAD',
  mid_lad: 'Mid LAD',
  dist_lad: 'Distal LAD',
  D1: 'First diagonal',
  D2: 'Second diagonal',
  prox_lcx: 'Proximal LCx',
  mid_lcx: 'Mid LCx',
  dist_lcx: 'Distal LCx',
  om1: 'First obtuse marginal',
  om2: 'Second obtuse marginal',
  bx: 'Ramus',
  prox_rca: 'Proximal RCA',
  mid_rca: 'Mid RCA',
  dist_rca: 'Distal RCA',
  pda: 'PDA',
  posterolateral: 'Posterolateral',
  lvp: 'Posterior left ventricular',
};
const LOW_CATEGORIES = new Set(['normal', 'mild', 'moderate']);
const MAX_LISTED = 3;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function finite(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function round(value: number, places: number): string {
  const factor = 10 ** places;
  return String(Math.round(value * factor) / factor);
}

function predictions(result: Record<string, unknown>): Record<string, unknown> {
  return isRecord(result.predictions) ? result.predictions : {};
}

function listed(items: string[], t: Translate): string {
  const shown = items.slice(0, MAX_LISTED).join(', ');
  return items.length > MAX_LISTED
    ? t('{{items}} and {{count}} more', { items: shown, count: items.length - MAX_LISTED })
    : shown;
}

/** What the page adds to segments shown below their severe limit; without a % it is all it says. */
function flagWords(segments: CoronarySegmentReading[], language: 'en' | 'fr'): string {
  const masculine = ['left_main', 'bx'].includes(segments[0].segment);
  const flag =
    language === 'en'
      ? 'flagged by the model, to verify'
      : `${segments.length > 1 ? 'signalées' : masculine ? 'signalé' : 'signalée'} par le modèle, à vérifier`;
  return segments.every(({ percent }) => percent === null) ? flag : `(${flag})`;
}

/**
 * The severe and the flagged segments in the words of the model's report page: "Mid LAD severe ~80% ·
 * D2 moderate ~65% (flagged by the model, to verify)".
 */
function summarizeCoronaries(
  { segments, notImaged }: CoronaryReading,
  t: Translate,
  language: string,
  none: string
): string {
  const key = language.toLowerCase().startsWith('fr') ? 'fr' : 'en';
  // The highest % first: only the first few are listed.
  const named = segments
    .filter(segment => segment.flagged && segment.words)
    .sort((a, b) => (b.percent ?? -1) - (a.percent ?? -1));
  const list = (items: typeof named) =>
    listed(
      items.map(({ words }) => words![key]),
      t
    );
  const severe = named.filter(segment => segment.severe);
  const below = named.filter(segment => !segment.severe);
  const parts: string[] = [];
  if (severe.length) {
    parts.push(list(severe));
  }
  if (below.length) {
    parts.push(below[0].toVerify ? `${list(below)} ${flagWords(below, key)}` : list(below));
  }
  if (!parts.length) {
    parts.push(t(none));
  }
  if (notImaged.length) {
    parts.push(
      t('Not imaged {{vessels}}', { vessels: notImaged.map(name => name[key]).join(', ') })
    );
  }
  const text = parts.join(' · ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** What two runs of a coronary model are compared by: the exact % and flags, not their words. */
function coronaryFindings({ segments, notImaged }: CoronaryReading): string {
  return JSON.stringify([
    segments.filter(({ flagged }) => flagged).map(({ segment, percent }) => [segment, percent]),
    notImaged.map(({ en }) => en),
  ]);
}

function coronaryReading(model: KeyResultModel | null, result: unknown): CoronaryReading | null {
  return model === 'jepa'
    ? jepaReading(result)
    : model === 'clip-generic'
      ? clipGenericReading(result)
      : null;
}

function summarizeClipGeneric(
  result: Record<string, unknown>,
  t: Translate,
  _modelVersion: string | null,
  language: string
): string | null {
  const reading = clipGenericReading(result);
  return reading && summarizeCoronaries(reading, t, language, 'No stenosis flagged');
}

function summarizeJepa(
  result: Record<string, unknown>,
  t: Translate,
  _modelVersion: string | null,
  language: string
): string | null {
  const segments = predictions(result).segments;
  if (!isRecord(segments)) {
    return null;
  }
  if (Object.values(segments).some(data => isRecord(data) && 'display_state' in data)) {
    const reading = jepaReading(result);
    return reading && summarizeCoronaries(reading, t, language, 'No significant stenosis');
  }
  // Before 2.2.3 the result has no display states: the model's own flags, as stored.
  const significant: string[] = [];
  const occluded: string[] = [];
  let assessed = 0;
  for (const [key, name] of Object.entries(JEPA_SEGMENTS)) {
    const data = segments[key];
    if (!isRecord(data) || data.unsupported === true) {
      continue;
    }
    assessed += 1;
    const shown = finite(data.display_pct) ?? finite(data.stenosis_pct);
    const category = typeof data.display_category === 'string' ? data.display_category : null;
    if (data.cto === true) {
      occluded.push(name);
    } else if (
      (data.significant === true && (category === null || !LOW_CATEGORIES.has(category))) ||
      category === 'severe'
    ) {
      significant.push(shown === null ? name : `${name} ${round(shown, 0)}%`);
    }
  }
  if (!assessed) {
    return null;
  }
  const parts: string[] = [];
  if (significant.length) {
    parts.push(t('Significant stenosis {{segments}}', { segments: listed(significant, t) }));
  }
  if (occluded.length) {
    parts.push(t('Occlusion {{segments}}', { segments: listed(occluded, t) }));
  }
  return parts.length ? parts.join(' · ') : t('No significant stenosis');
}

// The class DeepCORO-SYNTAX 6.2.0 screened for, then its score. The number is cut at its decimal so
// that each language writes its own separator.
const SYNTAX_CALLS: Record<DeepCoroSyntaxCall, string> = {
  negative: 'SYNTAX under 23 · estimated score {{units}}.{{tenths}}',
  intermediate_or_higher:
    'SYNTAX 23 or more (flagged by the model, to verify) · estimated score {{units}}.{{tenths}}',
  high: 'SYNTAX 33 or more (flagged by the model, to verify) · estimated score {{units}}.{{tenths}}',
};

function oneDecimal(score: number): { units: string; tenths: string } {
  const [units, tenths] = score.toFixed(1).split('.');
  return { units, tenths };
}

const SYNTAX_NOT_SHOWN: Record<DeepCoroSyntaxNotShownReason, string> = {
  version: 'SYNTAX · version not supported by this viewer',
  call: 'SYNTAX · screening call not given',
  unreadable: 'SYNTAX · result could not be read',
};

function summarizeSyntax(
  result: Record<string, unknown>,
  t: Translate,
  modelVersion: string | null
): string | null {
  const reading = readDeepCoroSyntaxCall(result, modelVersion);
  switch (reading?.kind) {
    case 'not-shown':
      return t(SYNTAX_NOT_SHOWN[reading.reason]);
    case 'earlier':
      return t(
        "SYNTAX ≥ 23 (flagged by the model, to verify; model's estimate {{units}}.{{tenths}})",
        oneDecimal(reading.estimate)
      );
    case 'scaled':
      return reading.score === 0
        ? t('SYNTAX under 23 · estimated score 0')
        : t(SYNTAX_CALLS[reading.call], oneDecimal(reading.score));
    default: {
      // Before 6.2.0, read and shown as stored.
      const { value, band } = predictions(result).syntax as { value: number; band: unknown };
      return typeof band === 'string'
        ? t('SYNTAX {{score}} ({{band}})', { score: round(value, 1), band })
        : t('SYNTAX {{score}}', { score: round(value, 1) });
    }
  }
}

function summarizeCto(result: Record<string, unknown>, t: Translate): string | null {
  const values = predictions(result);
  const score = isRecord(values.jctoScore) ? values.jctoScore : null;
  const integer = finite(score?.predictedInteger);
  if (integer === null) {
    return null;
  }
  const parts = [t('J-CTO {{score}}', { score: round(integer, 0) })];
  if (typeof score?.difficulty === 'string' && score.difficulty.trim()) {
    parts[0] = t('J-CTO {{score}} ({{difficulty}})', {
      score: round(integer, 0),
      difficulty: score.difficulty.trim(),
    });
  }
  if (typeof values.ctoArtery === 'string' && values.ctoArtery.trim()) {
    parts.push(values.ctoArtery.trim());
  }
  return parts.join(' · ');
}

function summarizeMace(result: Record<string, unknown>, t: Translate): string | null {
  const primary = predictions(result).primary;
  const composite =
    isRecord(primary) && isRecord(primary.compositeMace) ? primary.compositeMace : null;
  const probability = finite(composite?.probability);
  if (probability === null) {
    return null;
  }
  const score = round(probability, 2);
  if (composite?.aboveResearchThreshold === true) {
    return t('MACE research score {{score}} (above threshold)', { score });
  }
  if (composite?.aboveResearchThreshold === false) {
    return t('MACE research score {{score}} (below threshold)', { score });
  }
  return t('MACE research score {{score}}', { score });
}

function summarizeCathEf(result: Record<string, unknown>, t: Translate): string | null {
  const values = predictions(result);
  const lvef = finite(isRecord(values.LVEF) ? values.LVEF.value : null);
  if (lvef === null) {
    return null;
  }
  const call = isRecord(values.reducedEF) ? values.reducedEF.diagnosis : null;
  if (call === 'reduced') {
    return t('LVEF {{value}}% · reduced', { value: round(lvef, 0) });
  }
  if (call === 'preserved') {
    return t('LVEF {{value}}% · preserved', { value: round(lvef, 0) });
  }
  return t('LVEF {{value}}%', { value: round(lvef, 0) });
}

function summarizeDeepRv(result: Record<string, unknown>, t: Translate): string | null {
  const abnormal = predictions(result).abnormalRV;
  if (
    !isRecord(abnormal) ||
    (abnormal.diagnosis !== 'normal' && abnormal.diagnosis !== 'abnormal')
  ) {
    return null;
  }
  const probability = finite(abnormal.probability);
  const call =
    abnormal.diagnosis === 'abnormal' ? t('RV function abnormal') : t('RV function normal');
  return probability === null
    ? call
    : t('{{call}} (probability {{probability}})', { call, probability: round(probability, 2) });
}

const PANECHO_LVEF = 'Left ventricular (LV) ejection fraction';

function summarizePanEcho(result: Record<string, unknown>, t: Translate): string | null {
  // PanEcho serialises its readable diagnoses as JSON in the diagnosis string.
  const diagnoses =
    typeof result.diagnosis === 'string' ? parseEmbeddedJSON(result.diagnosis) : undefined;
  const readable = isRecord(diagnoses) ? diagnoses[PANECHO_LVEF] : undefined;
  if (typeof readable === 'string' && readable.trim()) {
    return t('LVEF {{value}}', { value: readable.trim() });
  }
  const value = finite(predictions(result)[PANECHO_LVEF]);
  return value === null ? null : t('LVEF {{value}}%', { value: round(value, 0) });
}

const SUMMARIZERS: Record<
  KeyResultModel,
  (
    result: Record<string, unknown>,
    t: Translate,
    modelVersion: string | null,
    language: string
  ) => string | null
> = {
  jepa: summarizeJepa,
  'clip-generic': summarizeClipGeneric,
  syntax: summarizeSyntax,
  cto: summarizeCto,
  mace: summarizeMace,
  'cathef-clip': summarizeCathEf,
  'deeprv-clip': summarizeDeepRv,
  panecho: summarizePanEcho,
};

/**
 * The key result, or null when the model is not summarised or the payload is unexpected. The version
 * is the one of the run: a DeepCORO-SYNTAX result cannot be read without it.
 */
export function summarizeKeyResult(
  modelName: string,
  result: unknown,
  t: Translate,
  modelVersion: string | null = null,
  language: string = viewerLocale()
): string | null {
  const model = keyResultModel(modelName);
  if (!model || !isRecord(result)) {
    return null;
  }
  try {
    const summary = SUMMARIZERS[model](result, t, modelVersion, language);
    return summary && summary.trim() ? summary.trim() : null;
  } catch (error: unknown) {
    return null;
  }
}

export interface StoredKeyResult {
  result: unknown;
  modelVersion: string | null;
}

/** What differs between two runs: the key result, or only the call that both versions make. */
export type KeyResultDifference = 'result' | 'screening-call';

/**
 * What to say of a run beside the previous one; null when there is nothing to say. The score of
 * DeepCORO-SYNTAX 6.2.x is on another scale than the ones before, so the same exam gives another
 * number: across that change only the model's flag is compared. The coronary models are compared by
 * the exact % of what they flag, since each version words the same % in its own way. A result that
 * is not shown is compared with nothing.
 */
export function compareKeyResults(
  modelName: string,
  latest: StoredKeyResult,
  previous: StoredKeyResult,
  t: Translate
): KeyResultDifference | null {
  if (keyResultModel(modelName) === 'syntax') {
    const flag = readDeepCoroSyntaxFlag(latest.result, latest.modelVersion);
    const previousFlag = readDeepCoroSyntaxFlag(previous.result, previous.modelVersion);
    if (flag === null || previousFlag === null) {
      return null;
    }
    const isScaled = ({ modelVersion }: StoredKeyResult) =>
      deepCoroSyntaxVersionKind(modelVersion) === 'scaled';
    if (isScaled(latest) !== isScaled(previous)) {
      return flag === previousFlag ? null : 'screening-call';
    }
  }
  const model = keyResultModel(modelName);
  const reading = coronaryReading(model, latest.result);
  const previousReading = coronaryReading(model, previous.result);
  if (reading || previousReading) {
    return reading &&
      previousReading &&
      coronaryFindings(reading) !== coronaryFindings(previousReading)
      ? 'result'
      : null;
  }
  const [text, previousText] = [latest, previous].map(({ result, modelVersion }) =>
    summarizeKeyResult(modelName, result, t, modelVersion)
  );
  return text !== null && previousText !== null && text !== previousText ? 'result' : null;
}
