// Results of PanEcho 1.3.3 / EchoAlign 0.1.13 and later. Their stored report is shown as the model wrote it: the
// viewer does not grade the outputs again, it checks that the report says one thing only (the same rules as
// `contradiction` in echo_report.py, and the model outputs stored beside it). A report that is damaged, contradicts
// itself or has an unknown thresholds version reads "Not assessed", never "no abnormality".
//
// The viewer adds only the SR values of the study, when the report has none. The sex of the open study is for their
// cut-offs: no AI finding depends on it.
//
// Earlier results go through storedReport.ts.
import {
  ECHO_REPORT_CONFIG,
  ECHO_REPORT_SCHEMA,
  MODEL_ECHOALIGN,
  aiFindings,
  aiRows,
  aiSkip,
  asScreening,
  buildConclusion,
  buildReport,
  formatNumber,
  measuredMetrics,
  measuredNotRead,
  noAbnormalityText,
  normalizeSex,
  readMeasured,
  type AiRow,
  type AsScreening,
  type Bilingual,
  type ConclusionItem,
  type EchoReportConfig,
  type EchoStructuredReport,
  type Lang,
  type MeasuredRow,
  type ReportSection,
} from './echoReport';

type Rec = Record<string, unknown>;
type Family = 'PanEcho' | 'EchoAlign';

/** The thresholds files whose reports this reader knows. */
export const READABLE_THRESHOLDS = ['2026-12-25.11'];
const LAST_EARLIER_THRESHOLDS = '2026-12-25.1';
const FIRST_VERSION: Record<Family, number[]> = { PanEcho: [1, 3, 3], EchoAlign: [0, 1, 13] };

// The colon of the French texts is the one of the reports of these versions.
const CONFIG: EchoReportConfig = {
  ...ECHO_REPORT_CONFIG,
  valueColon: ECHO_REPORT_CONFIG.strings.valueColon,
};
const STRINGS = CONFIG.strings as Record<string, Bilingual>;
const LANGS: Lang[] = ['en', 'fr'];

const NOT_RUN: Bilingual = {
  en: 'Not assessed: the AI model did not run ({reason})',
  fr: "Non évalué : le modèle IA n'a pas été exécuté ({reason})",
};

const isRecord = (value: unknown): value is Rec =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isText = (value: unknown): value is string => typeof value === 'string' && !!value.trim();
const isBilingual = (value: unknown): value is Bilingual =>
  isRecord(value) && isText(value.en) && isText(value.fr);
const isNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);
const isChance = (value: unknown): value is number => isNumber(value) && value >= 0 && value <= 1;
const isAbsent = (value: unknown): value is null | undefined =>
  value === null || value === undefined;

/** -1, 0 or 1; null when one of them is not a thresholds version. */
function compareThresholds(a: string, b: string): number | null {
  const [x, y] = [a, b].map(text => /^(\d{4}-\d{2}-\d{2})\.(\d+)$/.exec(text));
  if (!x || !y) {
    return null;
  }
  return x[1] === y[1] ? Math.sign(Number(x[2]) - Number(y[2])) : x[1] < y[1] ? -1 : 1;
}

function isSinceVersion(version: string | null | undefined, first: number[]): boolean {
  const parts = /^(\d+)\.(\d+)\.(\d+)/.exec((version ?? '').trim());
  if (!parts) {
    return false;
  }
  const at = first.findIndex((number, index) => Number(parts[index + 1]) !== number);
  return at < 0 || Number(parts[at + 1]) > first[at];
}

/** Whether this reader decides what the drawer says, and not the one of the earlier results. */
export function isCurrentResult(
  family: Family,
  result: Rec,
  modelVersion: string | null | undefined
): boolean {
  if (isSinceVersion(modelVersion, FIRST_VERSION[family])) {
    return true;
  }
  const stored = result.structuredReport;
  const version = isRecord(stored) ? (stored.thresholdsVersion ?? null) : null;
  return (
    version !== null && !((compareThresholds(String(version), LAST_EARLIER_THRESHOLDS) ?? 1) <= 0)
  );
}

/** Whether a text, or a text in an object, says in any wording that there is no abnormality. */
export function reassures(value: unknown): boolean {
  if (typeof value === 'string') {
    const text = value.toLowerCase().replace(/’/g, "'").split(/\s+/).join(' ');
    return (STRINGS.reassuring as unknown as string[]).some(words => text.includes(words));
  }
  return typeof value === 'object' && value !== null && Object.values(value).some(reassures);
}

// ---------------------------------------------------------------------------------------------
// Reading the stored report
// ---------------------------------------------------------------------------------------------

class Unreadable extends Error {}

function need(condition: unknown, what: string): asserts condition {
  if (!condition) {
    throw new Unreadable(what);
  }
}

/** Whether a printed number ("61.0 %", "61,0 %") is this value, rounded to the decimals that it has. */
export function isPrinted(text: string, value: number): boolean {
  const number = /^-?\d+(?:[.,](\d+))?/.exec(text.trim());
  return (
    !!number &&
    Math.abs(Number(number[0].replace(',', '.')) - value) <=
      0.5 * 10 ** -(number[1]?.length ?? 0) * (1 + 1e-6) + 1e-9
  );
}

/** Whether a text has this probability among its percentages. */
const hasPercent = (text: string, probability: number): boolean =>
  (text.match(/<1 %|\d+(?= %)/g) ?? []).some(found =>
    found === '<1 %'
      ? probability > 0 && probability < 0.01
      : Math.abs(Number(found) - probability * 100) <= 0.5 + 1e-6
  );

const isClose = (a: unknown, b: unknown): boolean =>
  isAbsent(a) || isAbsent(b) ? isAbsent(a) && isAbsent(b) : Math.abs(Number(a) - Number(b)) < 1e-3;

function readMeasuredRow(row: unknown): MeasuredRow {
  need(isRecord(row) && isText(row.label) && isNumber(row.value), 'a measured row');
  need(typeof row.unit === 'string' && isText(row.display), 'a measured row');
  need(isPrinted(row.display, row.value), 'the text of a measured row');
  return row as unknown as MeasuredRow;
}

function readAiRow(row: unknown, section: string, family: Family, own: AiRow[]): AiRow {
  need(isRecord(row) && isText(row.display) && typeof row.flagged === 'boolean', 'an AI row');
  const spec = (CONFIG.aiDisplay[family] as Rec[]).find(item => item.key === row.key);
  need(spec && spec.section === section && isBilingual(row.label), 'an AI row');
  const { value, band, probability, threshold, detail, displayFr } = row;
  need(
    isAbsent(value) || (isNumber(value) && isPrinted(row.display, value)),
    'the value of an AI row'
  );
  need(isAbsent(band) || (isNumber(band) && band > 0), 'the band of an AI row');
  need(isAbsent(probability) || isChance(probability), 'the probability of an AI row');
  need(isAbsent(threshold) || isChance(threshold), 'the threshold of an AI row');
  need(isAbsent(detail) || isBilingual(detail), 'the detail of an AI row');
  need(isAbsent(displayFr) || isText(displayFr), 'the French text of an AI row');
  if (CONFIG.aiHighlights.notAnEstimate.outputs[family]?.[row.key as string]) {
    need(detail && isAbsent(band) && !row.flagged, 'an output that is no measurement');
  }
  const output = own.find(item => item.key === row.key);
  need(output, 'an AI row without its output');
  need(isAbsent(value) === isAbsent(output.value), 'an AI row and its output');
  need(
    isAbsent(value) ? output.display === row.display : isClose(value, output.value),
    'an AI row and its output'
  );
  return { ...(row as unknown as AiRow), section };
}

function readScreening(value: unknown, family: Family, result: Rec): AsScreening {
  need(isRecord(value), 'the stenosis screening');
  for (const key of ['pSevere', 'pAny', 'pModerateOrSevere', 'threshold']) {
    need(isAbsent(value[key]) || isChance(value[key]), 'a probability of the stenosis screening');
  }
  for (const key of ['vmax', 'vmaxUncorrected', 'vmaxBand']) {
    need(
      isAbsent(value[key]) || (isNumber(value[key]) && Number(value[key]) >= 0),
      'the peak velocity'
    );
  }
  need(
    isAbsent(value.vmaxDetail) || isBilingual(value.vmaxDetail),
    'the detail of the peak velocity'
  );
  need(isAbsent(value.flagged) || typeof value.flagged === 'boolean', 'the stenosis screening');
  need(isAbsent(value.note) || isBilingual(value.note), 'the note of the stenosis screening');
  need(isAbsent(value.grade) || isText(value.grade), 'the stenosis grade');
  need(isAbsent(value.calibratedLabel) || isText(value.calibratedLabel), 'the stenosis label');
  if (family === MODEL_ECHOALIGN && !isAbsent(value.vmax)) {
    need(value.vmaxDetail && isAbsent(value.vmaxBand), 'a velocity that is no measurement');
  }
  const own = asScreening(family, result, CONFIG);
  need(own, 'the stenosis screening without its output');
  for (const key of ['pSevere', 'pAny', 'vmax'] as const) {
    need(
      isAbsent(value[key]) || isClose(value[key], own[key]),
      'the stenosis screening and its output'
    );
  }
  need(
    (value.calibratedLabel ?? null) === (own.calibratedLabel ?? null),
    'the stenosis label and its output'
  );
  return {
    ...(value as unknown as AsScreening),
    pSevere: (value.pSevere as number) ?? null,
    pAny: (value.pAny as number) ?? null,
    vmax: (value.vmax as number) ?? null,
    vmaxBand: (value.vmaxBand as number) ?? null,
    vmaxUncorrected: (value.vmaxUncorrected as number) ?? null,
    calibratedLabel: (value.calibratedLabel as string) ?? null,
  };
}

const AS_GRADES = ['severe', 'moderate', 'mild', 'none', 'none_or_mild'];

function readGrade(value: unknown): NonNullable<ReportSection['measuredGrade']> {
  need(isRecord(value) && isText(value.en) && isText(value.fr), 'the measured stenosis grade');
  need(AS_GRADES.includes(value.grade as string), 'the measured stenosis grade');
  need(typeof value.discordant === 'boolean', 'the measured stenosis grade');
  need(Array.isArray(value.basis) && value.basis.every(isText), 'the measured stenosis grade');
  need(isAbsent(value.avaNote) || isText(value.avaNote), 'the measured stenosis grade');
  return value as unknown as NonNullable<ReportSection['measuredGrade']>;
}

function readSections(value: unknown, family: Family, result: Rec): ReportSection[] {
  need(Array.isArray(value) && value.every(isRecord), 'the sections');
  const known = CONFIG.sections as { id: string; en: string; fr: string; group?: string }[];
  const order = value.map(section => known.findIndex(item => item.id === section.id));
  need(
    order.every((at, index) => at >= 0 && (index === 0 || at > order[index - 1])),
    'the sections'
  );
  const own = aiRows(family, result, CONFIG);
  return value.map((section, index) => {
    const { id, en, fr, group } = known[order[index]];
    const { measured, ai, notes } = section;
    need(Array.isArray(measured) && Array.isArray(ai) && Array.isArray(notes), 'a section');
    need(notes.every(isBilingual), 'the notes of a section');
    need(new Set(ai.map(row => row?.key)).size === ai.length, 'an AI row that is there twice');
    need(
      id === 'av' || (isAbsent(section.asScreening) && isAbsent(section.measuredGrade)),
      'a section'
    );
    return {
      id,
      title: { en, fr },
      group: group ?? null,
      measured: measured.map(readMeasuredRow),
      ai: ai.map(row => readAiRow(row, id, family, own)),
      notes,
      ...(isAbsent(section.measuredGrade)
        ? {}
        : { measuredGrade: readGrade(section.measuredGrade) }),
      ...(isAbsent(section.asScreening)
        ? {}
        : { asScreening: readScreening(section.asScreening, family, result) }),
    };
  });
}

function readItem(item: unknown): ConclusionItem {
  need(isRecord(item) && (item.source === 'measured' || item.source === 'ai'), 'a finding');
  need(isText(item.concept) && isBilingual(item.text) && isBilingual(item.line), 'a finding');
  const structure = (CONFIG.structures as Rec[]).find(({ id }) => id === item.structure);
  const {
    structureLabel: label,
    text,
    line,
    probability,
    moderateOrSevereProbability: worse,
  } = item;
  need(structure && isBilingual(label), 'the structure of a finding');
  need(
    LANGS.every(lang => line[lang] === `${label[lang]} — ${text[lang]}`),
    'the line of a finding'
  );
  need(isAbsent(probability) || isChance(probability), 'the probability of a finding');
  if (item.source === 'ai' && isChance(probability)) {
    need(
      LANGS.every(lang => hasPercent(text[lang], probability)),
      'the percentage of a finding'
    );
  }
  if (!isAbsent(worse)) {
    need(
      isChance(worse) && isChance(probability) && worse <= probability + 1e-6,
      'a second probability'
    );
    need(
      LANGS.every(lang => hasPercent(text[lang], worse)),
      'the second percentage of a finding'
    );
  }
  return item as unknown as ConclusionItem;
}

/** Whether a section shows a result that the report calls abnormal (`_abnormal` in echo_report.py). */
function isAbnormal(section: ReportSection): boolean {
  const { measuredGrade: grade, asScreening: screening } = section;
  const labels = (CONFIG.aiRules.PanEcho as Rec[]).find(rule => rule.kind === 'asCalibrated');
  return (
    section.notes.length > 0 ||
    section.ai.some(row => row.flagged) ||
    ['mild', 'moderate', 'severe'].includes(grade?.grade ?? '') ||
    !!grade?.discordant ||
    ((labels?.positiveLabels ?? []) as string[]).includes(screening?.calibratedLabel ?? '') ||
    !!screening?.moderateOrSevereCalled ||
    ['moderate', 'severe'].includes(screening?.grade ?? '') ||
    !!screening?.flagged
  );
}

/** What the report says of the absence of an abnormality has to follow from the rest of it. */
function checkConclusion(report: EchoStructuredReport): void {
  const {
    conclusion,
    noAbnormalityText: text,
    aiSkipped: skip,
    conclusionSources: sources,
  } = report;
  if (conclusion.length) {
    need(!report.noAbnormality && text === null, 'no abnormality beside a finding');
    return;
  }
  need(text, 'no sentence');
  if (!reassures(text)) {
    need(!report.noAbnormality, 'the sentence and noAbnormality');
    return;
  }
  const expected = noAbnormalityText(skip, sources, report.hasMeasured, CONFIG);
  need(
    LANGS.every(lang => text[lang] === expected[lang]),
    'a source that did not contribute'
  );
  need(report.noAbnormality === !skip, 'the sentence and noAbnormality');
  need(!report.incompleteText, 'no abnormality in an incomplete report');
  need(!report.sections.some(isAbnormal), 'no abnormality beside an abnormal result');
}

/** The findings of the outputs stored beside the report have to be those of the report. */
function checkFindings(report: EchoStructuredReport, family: Family, result: Rec): void {
  const lost: string[] = [];
  const own = aiFindings(family, result, report.sex, CONFIG, lost).filter(
    finding => finding.positive
  );
  if (!report.incompleteText) {
    need(!lost.length, 'an AI result that cannot be read');
    const noted = report.sections.some(section => section.notes.length > 0);
    need(
      own.every(f => noted || report.conclusion.some(item => item.concept === f.concept)),
      'a finding of the model that is not in the report'
    );
    const rows = report.sections.flatMap(section => section.ai);
    need(
      rows.every(row => row.flagged || !own.some(finding => finding.key === row.key)),
      'a finding of the model that is not highlighted'
    );
  }
  for (const item of report.conclusion.filter(entry => entry.source === 'ai')) {
    const finding = own.find(entry => entry.concept === item.concept);
    need(finding, 'a finding that the model does not have');
    need(
      isAbsent(finding.probability) || isClose(finding.probability, item.probability),
      'the probability of a finding'
    );
    need(
      isClose(finding.also?.probability, item.moderateOrSevereProbability),
      'a second probability'
    );
  }
}

function readStoredReport(family: Family, result: Rec): EchoStructuredReport {
  const stored = result.structuredReport;
  need(isRecord(stored) && isAbsent(result.reportNotAssessed), 'the report');
  need(stored.schema === ECHO_REPORT_SCHEMA && stored.model === family, 'the report');
  need(READABLE_THRESHOLDS.includes(stored.thresholdsVersion as string), 'the thresholds version');
  need(!reassures({ ...stored, noAbnormalityText: null }), 'words of a normal exam elsewhere');
  const {
    conclusionSources: sources,
    impossibleValues: impossible,
    incompleteText,
    aiSkipped,
  } = stored;
  need(isRecord(sources), 'the sources');
  for (const flag of [stored.noAbnormality, stored.hasMeasured, sources.measured, sources.ai]) {
    need(typeof flag === 'boolean', 'a yes/no field');
  }
  need(isAbsent(stored.sex) || stored.sex === 'male' || stored.sex === 'female', 'the sex');
  need(isAbsent(incompleteText) || isBilingual(incompleteText), 'the text of what is missing');
  if (!isAbsent(impossible)) {
    need(
      Array.isArray(impossible) && impossible.length > 0 && incompleteText,
      'the impossible values'
    );
    need(
      impossible.every(v => isRecord(v) && isBilingual(v.name) && isNumber(v.value)),
      'the impossible values'
    );
  }
  need(isAbsent(stored.noAbnormalityText) || isBilingual(stored.noAbnormalityText), 'the sentence');
  const skip = aiSkip(result, CONFIG);
  need(
    isAbsent(aiSkipped) || (isRecord(aiSkipped) && isBilingual(aiSkipped.reason)),
    'why it did not run'
  );
  need(
    (skip?.code ?? null) === (isRecord(aiSkipped) ? aiSkipped.code : null),
    'whether the model ran'
  );
  need(Array.isArray(stored.conclusion), 'the conclusion');
  const sex = (stored.sex as 'male' | 'female') ?? null;
  const report: EchoStructuredReport = {
    schema: ECHO_REPORT_SCHEMA,
    thresholdsVersion: stored.thresholdsVersion as string,
    model: family,
    sex,
    sexUnknown: sex === null,
    hasMeasured: stored.hasMeasured as boolean,
    sections: readSections(stored.sections, family, result),
    conclusion: stored.conclusion.map(readItem),
    noAbnormality: stored.noAbnormality as boolean,
    noAbnormalityText: (stored.noAbnormalityText as Bilingual) ?? null,
    conclusionSources: { measured: sources.measured as boolean, ai: sources.ai as boolean },
    aiSkipped: isRecord(aiSkipped)
      ? { code: String(aiSkipped.code), reason: aiSkipped.reason as Bilingual }
      : null,
    ...(incompleteText ? { incompleteText: incompleteText as Bilingual } : {}),
  };
  need(
    !skip || (!sources.ai && !report.sections.some(s => s.ai.length || s.asScreening)),
    'a skipped study'
  );
  checkConclusion(report);
  if (!skip) {
    checkFindings(report, family, result);
  }
  return report;
}

// ---------------------------------------------------------------------------------------------
// What takes the place of a report
// ---------------------------------------------------------------------------------------------

const emptyReport = (family: Family): EchoStructuredReport => ({
  schema: ECHO_REPORT_SCHEMA,
  thresholdsVersion: CONFIG.version,
  model: family,
  sex: null,
  sexUnknown: true,
  hasMeasured: false,
  sections: [],
  conclusion: [],
  noAbnormality: false,
  noAbnormalityText: null,
  conclusionSources: { measured: false, ai: false },
  aiSkipped: null,
});

const fill = (text: Bilingual, name: string, value: Bilingual): Bilingual => ({
  en: text.en.replace(name, value.en),
  fr: text.fr.replace(name, value.fr),
});

/** "Not assessed", with what the AI flagged: as the model listed it, else read from its outputs. */
function notAssessed(family: Family, result: Rec): EchoStructuredReport {
  const failed = isRecord(result.reportNotAssessed) ? result.reportNotAssessed : null;
  const listed = Array.isArray(failed?.aiFlagged) ? failed.aiFlagged : null;
  const aiFlagged = listed
    ? listed.filter(isBilingual)
    : buildConclusion([], aiFindings(family, result, null, CONFIG), CONFIG).items.map(
        item => item.line
      );
  const text = failed?.text;
  const isKept = isRecord(text) && LANGS.every(lang => text[lang] === STRINGS.notAssessed[lang]);
  return {
    ...emptyReport(family),
    notAssessed: {
      text: isKept ? (text as Bilingual) : STRINGS.notAssessed,
      aiFlagged: aiFlagged.filter(line => !reassures(line)),
      complete: failed?.complete === true && !!listed && listed.every(isBilingual),
    },
  };
}

function readResult(family: Family, result: Rec, cfg: EchoReportConfig): EchoStructuredReport {
  // PanEcho has no report for a study without a standard view, nor when it failed.
  const skip = aiSkip(result, cfg);
  if (skip && isAbsent(result.structuredReport) && isAbsent(result.reportNotAssessed)) {
    return {
      ...emptyReport(family),
      aiSkipped: skip,
      noAbnormalityText: fill(NOT_RUN, '{reason}', skip.reason),
    };
  }
  if (isAbsent(result.structuredReport)) {
    return notAssessed(family, result);
  }
  try {
    return readStoredReport(family, result);
  } catch (error) {
    if (!(error instanceof Unreadable)) {
      console.warn('Echo report not read', (error as Error).name);
    }
    return notAssessed(family, { ...result, reportNotAssessed: null });
  }
}

// ---------------------------------------------------------------------------------------------
// The SR values and the sex that the drawer has
// ---------------------------------------------------------------------------------------------

/** The SR values without those that no patient can have, and the text that names these. */
function withoutImpossible(measured: Rec): { measured: Rec; impossible: Bilingual | null } {
  const summary = isRecord(measured.summary) ? { ...measured.summary } : {};
  const metrics = measuredMetrics(measured, CONFIG);
  const ranges = CONFIG.plausibleRanges.quantities as Record<
    string,
    Bilingual & { min: number; max: number; unit: string; abs?: boolean }
  >;
  let measurements = Array.isArray(measured.measurements) ? measured.measurements : [];
  let { asGrading } = measured;
  const named: Bilingual[] = [];
  for (const [quantity, range] of Object.entries(ranges)) {
    const item = summary[(CONFIG.metrics[quantity]?.summary as string) ?? quantity];
    const value = metrics[quantity]?.value ?? (isRecord(item) ? item.value : null);
    if (!isNumber(value) || (value >= range.min && value <= range.max)) {
      continue;
    }
    if (range.abs && Math.abs(value) >= range.min && Math.abs(value) <= range.max) {
      continue;
    }
    const text = (lang: Lang) =>
      `${range[lang]} ${formatNumber(value, 2, lang)
        .replace(/([.,]\d*?)0+$/, '$1')
        .replace(/[.,]$/, '')} ${range.unit}`.trim();
    named.push({ en: text('en'), fr: text('fr') });
    delete summary[(CONFIG.metrics[quantity]?.summary as string) ?? quantity];
    measurements = measurements.filter(
      entry =>
        !(isRecord(item) && isRecord(entry) && entry.value === item.value) &&
        !measuredMetrics({ measurements: [entry] }, CONFIG)[quantity]
    );
    if (['avVmax', 'avMeanGradient', 'ava'].includes(quantity)) {
      asGrading = null;
    }
  }
  const values = (lang: Lang) => named.map(name => name[lang]).join(', ');
  return {
    measured: { ...measured, summary, measurements, asGrading },
    impossible: named.length
      ? fill(STRINGS.impossible, '{values}', { en: values('en'), fr: values('fr') })
      : null,
  };
}

const joined = (texts: (Bilingual | null | undefined)[]): Bilingual | null => {
  const some = texts.filter(isBilingual);
  return some.length
    ? { en: some.map(t => t.en).join('; '), fr: some.map(t => t.fr).join(' ; ') }
    : null;
};

/** The findings of the highlighted rows: a measured value that says the same is not discordant. */
function highlightedConcepts(report: EchoStructuredReport, family: Family): string[] {
  const { rvPressureBand } = CONFIG.aiHighlights;
  return report.sections
    .flatMap(section => section.ai)
    .filter(row => row.flagged)
    .map(row =>
      (rvPressureBand.outputs[family] ?? []).includes(row.key)
        ? rvPressureBand.concept
        : (CONFIG.aiRules[family] as Rec[]).find(rule => rule.key === row.key)?.concept
    );
}

/** The stored report with the SR values of the drawer, when the model had none. */
function withDrawerValues(
  report: EchoStructuredReport,
  family: Family,
  result: Rec,
  drawerValues: unknown,
  sex: 'male' | 'female' | null
): EchoStructuredReport {
  const used =
    isRecord(drawerValues) && !report.hasMeasured ? withoutImpossible(drawerValues) : null;
  const drawer = buildReport(null, null, used?.measured ?? null, sex, CONFIG);
  const graded = used ? readMeasured(used.measured, sex, CONFIG).findings : [];

  const outputs =
    report.notAssessed || report.aiSkipped ? [] : aiFindings(family, result, report.sex, CONFIG);
  const highlighted = highlightedConcepts(report, family);
  const evaluated = outputs.filter(finding =>
    finding.positive
      ? report.conclusion.some(item => item.concept === finding.concept)
      : !report.incompleteText && !highlighted.includes(finding.concept)
  );
  const merged = buildConclusion(graded, evaluated, CONFIG);
  const conclusion = report.hasMeasured
    ? report.conclusion
    : merged.items.map(
        item =>
          (item.source === 'ai' &&
            report.conclusion.find(stored => stored.concept === item.concept)) ||
          item
      );
  const notes = report.hasMeasured ? [] : merged.notes;

  const shells = (CONFIG.sections as { id: string }[]).flatMap(({ id }) => {
    const [own, extra] = [report, drawer].map(source => source.sections.find(s => s.id === id));
    const section = own ?? extra;
    return section ? [{ section, own, extra }] : [];
  });
  const sections = shells.map(({ section, own, extra }) => ({
    ...section,
    measured: own?.measured.length ? own.measured : (extra?.measured ?? []),
    notes: [...(own?.notes ?? []), ...notes.filter(n => n.section === section.id).map(n => n.text)],
    ...(extra?.measuredGrade ? { measuredGrade: extra.measuredGrade } : {}),
  }));

  const notRead = joined([
    used && measuredNotRead(drawerValues, drawer.hasMeasured, CONFIG),
    used?.impossible,
  ]);
  const incompleteText =
    report.incompleteText && notRead
      ? joined([report.incompleteText, notRead])
      : (report.incompleteText ?? (notRead ? fill(STRINGS.incomplete, '{reason}', notRead) : null));
  const hasMeasured = report.hasMeasured || drawer.hasMeasured;
  const isChanged = notes.length > 0 || report.conclusion.length > 0;

  /** The sentence of a conclusion without a finding. "No abnormality" only when the model said it. */
  const silentText = (): Bilingual | null => {
    if (report.aiSkipped && (notRead || drawer.hasMeasured)) {
      const text = fill(
        notRead ? STRINGS.aiNotRunMeasuredNotRead : NOT_RUN,
        '{reason}',
        report.aiSkipped.reason
      );
      return notRead ? fill(text, '{missing}', notRead) : text;
    }
    if (notRead && report.noAbnormality) {
      return fill(STRINGS.notAssessedReason, '{reason}', notRead);
    }
    if (isChanged) {
      return STRINGS.abnormalNotRetained;
    }
    if (report.noAbnormality && drawer.sexNeeded) {
      return null;
    }
    return report.noAbnormality && graded.length ? STRINGS.noAbnormality : report.noAbnormalityText;
  };
  const isSilent = !conclusion.length && !report.notAssessed;
  return {
    ...report,
    sex,
    sexUnknown: sex === null,
    hasMeasured,
    sections,
    conclusion,
    noAbnormality: report.noAbnormality && isSilent && !notRead && !isChanged && !drawer.sexNeeded,
    noAbnormalityText: isSilent ? silentText() : null,
    conclusionSources: {
      measured: report.conclusionSources.measured || graded.length > 0,
      ai: report.conclusionSources.ai,
    },
    ...(incompleteText ? { incompleteText } : {}),
    ...(drawer.sexNeeded ? { sexNeeded: drawer.sexNeeded } : {}),
  };
}

/**
 * The report that the drawer shows for a result of these versions. `cfg` words the reasons for which a study was not run
 * when the result has no report.
 */
export function buildCurrentReport(
  family: Family,
  result: Rec,
  measured: unknown = null,
  patientSex: unknown = null,
  cfg: EchoReportConfig = CONFIG
): EchoStructuredReport {
  const report = readResult(family, result, cfg);
  return withDrawerValues(report, family, result, measured, normalizeSex(patientSex) ?? report.sex);
}
