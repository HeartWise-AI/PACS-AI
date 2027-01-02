// One-line key result of a completed model run, computed from the result
// payload the viewer already loads for the result drawer. The gateway does not
// store a summary; the rules follow the chat agent's findings digest
// (cardio-agent `findings_digest.py`): the model's own calls and flags are
// reported, never re-thresholded. Only the main models are summarised;
// anything else (or an unexpected payload) has no key result.

import { otherRunPhaseOfResult } from '@pacs-ai/extension-core/src/procedurePhases/resultRunPhase';
import { parseEmbeddedJSON } from '@pacs-ai/extension-inference/src/studyProcessing/readableResult';
import {
  type DeepCoroSyntaxCall,
  type DeepCoroSyntaxNotShownReason,
  deepCoroSyntaxVersionKind,
  readDeepCoroSyntaxCall,
  readDeepCoroSyntaxFlag,
} from '@pacs-ai/extension-inference/src/studyProcessing/modelResults/deepCoroSyntaxContract';
import {
  DEEP_CORO_CTO_ARTERIES,
  DEEP_CORO_CTO_DIFFICULTIES,
} from '@pacs-ai/extension-inference/src/studyProcessing/modelResults/deepCoroCtoContract';
import {
  type CoronaryReading,
  type CoronaryResult,
  type CoronaryWords,
  NO_DISEASE,
  NO_STENOSIS_FLAGGED,
  NOT_IMAGED,
  readClipGeneric,
  readJepa,
} from '@pacs-ai/extension-inference/src/studyProcessing/modelResults/coronaryReading';
import {
  type DeepCoroMaceRiskGroup,
  formatDeepCoroMaceRisk,
  readDeepCoroMaceRisk,
} from '@pacs-ai/extension-inference/src/studyProcessing/modelResults/deepCoroMaceRisk';
import { withoutModelFlag } from '@pacs-ai/extension-core/src/utils/modelFlag';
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
  // The name it is deployed under (deepCoroClipContract.ts).
  deepcoroclip: 'clip-generic',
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

function readCoronaries(model: KeyResultModel | null, result: unknown): CoronaryResult | null {
  return model === 'jepa'
    ? readJepa(result)
    : model === 'clip-generic'
      ? readClipGeneric(result)
      : null;
}

/**
 * Everything the model's report page does not call normal, in its own words: the left main first,
 * then the red lines, the abnormal predicted FFR/iFR, the calls that no line says, and the other
 * lines from the highest %. Nothing is cut: a reader must not take what is shown for the whole.
 */
function summarizeCoronaries(
  { lines, physiology, calls }: CoronaryReading,
  t: Translate,
  language: string
): string {
  const key: keyof CoronaryWords = language.toLowerCase().startsWith('fr') ? 'fr' : 'en';
  const said = (labels: CoronaryWords[], text: CoronaryWords) =>
    `${labels.map(label => label[key]).join(', ')}${key === 'fr' ? ' :' : ':'} ${text[key]}`;

  // Vessels that read the same are named together.
  const groups: { labels: CoronaryWords[]; line: CoronaryReading['lines'][number] }[] = [];
  const abnormal = lines
    .filter(({ text }) => ![NO_DISEASE, NO_STENOSIS_FLAGGED, NOT_IMAGED].includes(text.en))
    .sort(
      (a, b) =>
        Number(b.vessel === 'left_main') - Number(a.vessel === 'left_main') ||
        Number(b.band === 'red') - Number(a.band === 'red') ||
        b.highest - a.highest
    );
  for (const line of abnormal) {
    const same = groups.find(group => group.line.text.en === line.text.en);
    if (same) {
      same.labels.push(line.label);
    } else {
      groups.push({ labels: [line.label], line });
    }
  }
  const isFirst = ({ line }: (typeof groups)[number]) =>
    line.band === 'red' || line.vessel === 'left_main';
  const written = (items: typeof groups) =>
    items.map(({ labels, line }) => said(labels, line.text));

  const parts = written(groups.filter(isFirst));
  if (physiology) {
    parts.push(said([physiology.label], physiology.text));
  }
  if (calls) {
    parts.push(calls[key].charAt(0).toUpperCase() + calls[key].slice(1));
  }
  parts.push(...written(groups.filter(group => !isFirst(group))));
  if (!parts.length) {
    const noneFlagged = lines.some(({ text }) => text.en === NO_STENOSIS_FLAGGED);
    parts.push(t(noneFlagged ? 'No stenosis flagged' : 'No significant stenosis'));
  }
  const notImaged = lines.filter(({ text }) => text.en === NOT_IMAGED);
  if (notImaged.length) {
    const vessels = notImaged.map(({ label }) => label[key]).join(', ');
    parts.push(t('Not imaged {{vessels}}', { vessels }));
  }
  return parts.join(' · ');
}

function summarizeCoronaryResult(result: CoronaryResult, t: Translate, language: string): string {
  switch (result.kind) {
    case 'reading':
      return summarizeCoronaries(result.reading, t, language);
    case 'see-report':
      return t('Not assessed, see the report');
    default:
      return t('Not assessed');
  }
}

// The class DeepCORO-SYNTAX 6.2.0 screened for, then its score. The number is cut at its decimal so
// that each language writes its own separator.
const SYNTAX_CALLS: Record<DeepCoroSyntaxCall, string> = {
  negative: 'SYNTAX under 23 · estimated score {{units}}.{{tenths}}',
  intermediate_or_higher: 'SYNTAX 23 or more · estimated score {{units}}.{{tenths}}',
  high: 'SYNTAX 33 or more · estimated score {{units}}.{{tenths}}',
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
      return t("SYNTAX ≥ 23 (model's estimate {{units}}.{{tenths}})", oneDecimal(reading.estimate));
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

// The words of the models that the page translates; any other is shown as stored.
const MODEL_WORDS: readonly string[] = [
  ...DEEP_CORO_CTO_DIFFICULTIES,
  ...DEEP_CORO_CTO_ARTERIES,
  // The class PanEcho gives its LVEF.
  'Normal',
  'Mildly Abnormal',
  'Moderately Abnormal',
  'Severely Abnormal',
  'Abnormal',
  'Unknown',
];

function modelWord(word: string, t: Translate): string {
  return MODEL_WORDS.includes(word) ? t(word) : word;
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
      difficulty: modelWord(score.difficulty.trim(), t),
    });
  }
  if (typeof values.ctoArtery === 'string' && values.ctoArtery.trim()) {
    parts.push(modelWord(values.ctoArtery.trim(), t));
  }
  return parts.join(' · ');
}

const MACE_RISKS: Record<DeepCoroMaceRiskGroup, string> = {
  low: 'Low risk at 1 year (combined score {{score}})',
  intermediate: 'Intermediate risk at 1 year (combined score {{score}})',
  high: 'High risk at 1 year (combined score {{score}})',
};

/** The risk group of the combined score, which a 1.0.x result does not store. */
function summarizeMace(
  result: Record<string, unknown>,
  t: Translate,
  _modelVersion: unknown,
  language: string
): string | null {
  const risk = readDeepCoroMaceRisk(predictions(result));
  return risk && t(MACE_RISKS[risk.group], { score: formatDeepCoroMaceRisk(risk.value, language) });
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

function summarizePanEcho(
  result: Record<string, unknown>,
  t: Translate,
  _modelVersion: string | null,
  language: string
): string | null {
  // PanEcho serialises its readable diagnoses as JSON in the diagnosis string.
  const diagnoses =
    typeof result.diagnosis === 'string' ? parseEmbeddedJSON(result.diagnosis) : undefined;
  const readable = isRecord(diagnoses) ? diagnoses[PANECHO_LVEF] : undefined;
  if (typeof readable === 'string' && readable.trim()) {
    // "58.4 % (Normal)"
    const value = readable
      .trim()
      .replace(/(\d)\.(\d)/, language.toLowerCase().startsWith('fr') ? '$1,$2' : '$&')
      .replace(/\(([^()]+)\)$/, (_match, word: string) => `(${modelWord(word, t)})`);
    return t('LVEF {{value}}', { value });
  }
  const value = finite(predictions(result)[PANECHO_LVEF]);
  return value === null ? null : t('LVEF {{value}}%', { value: round(value, 0) });
}

const SUMMARIZERS: Record<
  Exclude<KeyResultModel, 'jepa' | 'clip-generic'>,
  (
    result: Record<string, unknown>,
    t: Translate,
    modelVersion: string | null,
    language: string
  ) => string | null
> = {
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
  const summary = summarizeDiagnosticKeyResult(modelName, result, t, modelVersion, language);
  // A result of another procedure phase (after PCI) is never given as the model's reading of
  // the exam: the cell and the export say which phase it is, and that it is less reliable.
  return summary && otherRunPhaseOfResult(result)
    ? `${t('Post-PCI, less reliable')} · ${summary}`
    : summary;
}

function summarizeDiagnosticKeyResult(
  modelName: string,
  result: unknown,
  t: Translate,
  modelVersion: string | null,
  language: string
): string | null {
  const model = keyResultModel(modelName);
  if (model === 'jepa' || model === 'clip-generic') {
    // Always says something: an empty cell would not tell a damaged result from a normal one.
    return summarizeCoronaryResult(readCoronaries(model, result)!, t, language);
  }
  if (!model || !isRecord(result)) {
    return null;
  }
  try {
    const summary = SUMMARIZERS[model](result, t, modelVersion, language);
    return withoutModelFlag(summary ?? '').trim() || null;
  } catch (error: unknown) {
    return null;
  }
}

export interface StoredKeyResult {
  result: unknown;
  modelVersion: string | null;
}

/**
 * What differs between two runs: the key result, or only the call that both versions make.
 * 'not-compared': one of them has no reading, so nothing can be said of a change.
 */
export type KeyResultDifference = 'result' | 'screening-call' | 'not-compared';

/**
 * What to say of a run beside the previous one; null when there is nothing to say. The score of
 * DeepCORO-SYNTAX 6.2.x is on another scale than the ones before, so the same exam gives another
 * number: across that change only the model's flag is compared. The coronary models are compared by
 * their states, exact %, lesion calls and predicted physiology, since each version words the same
 * finding in its own way. A SYNTAX result that is not shown is compared with nothing.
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
  const reading = readCoronaries(model, latest.result);
  const previousReading = readCoronaries(model, previous.result);
  if (reading && previousReading) {
    if (reading.kind !== 'reading' || previousReading.kind !== 'reading') {
      return 'not-compared';
    }
    return reading.reading.findings === previousReading.reading.findings ? null : 'result';
  }
  const [text, previousText] = [latest, previous].map(({ result, modelVersion }) =>
    summarizeKeyResult(modelName, result, t, modelVersion)
  );
  return text !== null && previousText !== null && text !== previousText ? 'result' : null;
}
