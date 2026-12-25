// What a stored PanEcho or EchoAlign result says about its own report. The viewer builds the report
// again from the model outputs and the SR values it has (echoReport.ts); this adds what only the
// stored result knows, so that the conclusion names the sources it rests on and no finding is lost.
//
// PanEcho 1.3.1 / EchoAlign 0.1.11: `structuredReport.conclusionSources`, and `reportNotAssessed` in
// the place of a report that could not be built. Earlier releases have neither and their text always
// says "(measured + AI)". The viewer keeps that wording for them unless app-config.js turns
// `echoReport.rewordEarlierResults` on; their sources are then read from the values they contain.
import { parseBooleanFeatureFlag } from '@pacs-ai/extension-core/src/studyProcessing/featureFlags';
import {
  ECHO_REPORT_CONFIG,
  aiFindings,
  buildConclusion,
  formatPercent,
  measuredFindings,
  measuredMetrics,
  measuredNotRead,
  noAbnormalityText,
  normalizeSex,
  readMeasured,
  sexNeededValues,
  silentConclusion,
  type AiFinding,
  type Bilingual,
  type ConclusionItem,
  type ConclusionSources,
  type EchoReportConfig,
  type EchoStructuredReport,
  type MeasuredFinding,
  type NotAssessed,
  type ReportSection,
} from './echoReport';

type Rec = Record<string, unknown>;

const isRecord = (value: unknown): value is Rec =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const records = (value: unknown): Rec[] => (Array.isArray(value) ? value.filter(isRecord) : []);
const isText = (value: unknown): value is string => typeof value === 'string' && !!value.trim();
const isBilingual = (value: unknown): value is Bilingual =>
  isRecord(value) && isText(value.en) && isText(value.fr);

/** Whether the result comes from a release that says what its conclusion rests on. */
export function saysWhatWasAssessed(result: Rec): boolean {
  return (
    isRecord(result.reportNotAssessed) ||
    (isRecord(result.structuredReport) && isRecord(result.structuredReport.conclusionSources))
  );
}

/**
 * Whether earlier results get the sentences of the new ones. Off unless the deployed app-config.js
 * sets `echoReport: { rewordEarlierResults: true }`; read on each call, no rebuild needed.
 */
export function rewordsEarlierResults(): boolean {
  if (typeof window === 'undefined') {
    return false;
  }
  const { config } = window as unknown as {
    config?: { echoReport?: { rewordEarlierResults?: boolean | string } };
  };
  return parseBooleanFeatureFlag(config?.echoReport?.rewordEarlierResults, false);
}

/** Whether the conclusion names only its sources. The new releases always store `reportNotAssessed`. */
export function namesItsSources(result: Rec): boolean {
  return saysWhatWasAssessed(result) || 'reportNotAssessed' in result || rewordsEarlierResults();
}

// The thresholds of PanEcho 1.3.3 / EchoAlign 0.1.13, the first reports with `alsoNamed` lines and
// with a sentence for what was not read.
const NAMES_WHAT_IS_MISSING = '2026-12-25.2';

function isSince(version: unknown, first: string): boolean {
  const parts = /^(\d{4}-\d{2}-\d{2})\.(\d+)$/.exec(String(version));
  const [date, number] = first.split('.');
  return !!parts && (parts[1] > date || (parts[1] === date && Number(parts[2]) >= Number(number)));
}

/** Whether the stored report has the lines and sentences of PanEcho 1.3.3 / EchoAlign 0.1.13. */
export function saysWhatIsMissing(result: Rec): boolean {
  return (
    isRecord(result.structuredReport) &&
    isSince(result.structuredReport.thresholdsVersion, NAMES_WHAT_IS_MISSING)
  );
}

/** The code of a study that the stored report says was not run. */
export function storedSkipCode(result: Rec): string | null {
  const stored = isRecord(result.structuredReport) ? result.structuredReport : {};
  const code = isRecord(stored.aiSkipped) ? stored.aiSkipped.code : null;
  return isText(code) ? code.trim() : null;
}

/** The graded finding of the model's own output for a stored line. */
const mildFinding = (item: Rec, result: Rec, cfg: EchoReportConfig): AiFinding | undefined =>
  aiFindings('PanEcho', result, null, cfg).find(
    finding => finding.concept === item.concept && finding.positive && finding.kind === 'multiclass'
  );

/** Whether the second probability of a stored mild line agrees with the line and with the model's. */
function isWorseConsistent(item: Rec, result: Rec, cfg: EchoReportConfig): boolean {
  const { probability: mild, moderateOrSevereProbability: worse, line } = item;
  const own = mildFinding(item, result, cfg);
  const isSame = (a: number | null | undefined, b: number): boolean =>
    typeof a === 'number' && Math.abs(a - b) < 1e-3;
  return (
    item.source === 'ai' &&
    typeof mild === 'number' &&
    typeof worse === 'number' &&
    worse >= 0 &&
    mild <= 1 &&
    // The called class is the more probable one.
    worse <= mild + 1e-6 &&
    mild + worse <= 1 + 1e-6 &&
    // The percentage the line says is the one stored beside it.
    (line as Bilingual).en.includes(`: ${formatPercent(worse)}`) &&
    (line as Bilingual).fr.includes(` : ${formatPercent(worse)}`) &&
    // Without its probabilities the model's answer cannot be compared.
    (typeof own?.probability !== 'number' ||
      (isSame(own.probability, mild) && isSame(own.also?.probability, worse)))
  );
}

/** Whether a stored second probability is not usable, or a report that should have it does not. */
function isWorseDamaged(item: Rec, result: Rec): boolean {
  if (hasWorse(item)) {
    return !isWorseConsistent(item, result, ECHO_REPORT_CONFIG);
  }
  return (
    item.source === 'ai' &&
    saysWhatIsMissing(result) &&
    !!mildFinding(item, result, ECHO_REPORT_CONFIG)?.also
  );
}

const hasWorse = (item: Rec): boolean => (item.moderateOrSevereProbability ?? null) !== null;

/**
 * The rules for a stored result: a mild line names the worse class only when the stored report of the
 * model does. Earlier results keep the line they had.
 */
export function configFor(
  result: Rec,
  cfg: EchoReportConfig = ECHO_REPORT_CONFIG
): EchoReportConfig {
  const stored = isRecord(result.structuredReport) ? result.structuredReport : {};
  const failed = isRecord(result.reportNotAssessed) ? result.reportNotAssessed.aiFlagged : null;
  const flagged = Array.isArray(failed) ? failed.filter(isBilingual) : [];
  const isNamed = (rule: Rec): boolean => {
    const item = records(stored.conclusion).find(
      entry => entry.source === 'ai' && entry.concept === rule.concept
    );
    const texts = Object.values(rule.alsoNamed as Record<string, Bilingual>).map(also => also.en);
    return item
      ? hasWorse(item) && isReadable(item) && isWorseConsistent(item, result, cfg)
      : saysWhatIsMissing(result) ||
          flagged.some(line => texts.some(text => line.en.includes(`; ${text}: `)));
  };
  return {
    ...cfg,
    aiRules: {
      ...cfg.aiRules,
      PanEcho: cfg.aiRules.PanEcho.map((rule: Rec) =>
        rule.alsoNamed && !isNamed(rule) ? { ...rule, alsoNamed: undefined } : rule
      ),
    },
  };
}

/** The line of a stored mild finding without a second probability that cannot be trusted. */
function withoutWorse(item: ConclusionItem): ConclusionItem {
  const strip = (text: Bilingual): Bilingual => ({
    en: text.en.replace(/(\(AI estimate, [^;)]*);[^)]*\)/, '$1)'),
    fr: text.fr.replace(/(\(estimation IA, [^;)]*?) ?;[^)]*\)/, '$1)'),
  });
  const { moderateOrSevereProbability: _worse, ...rest } = item;
  return { ...rest, text: strip(item.text), line: strip(item.line) };
}

/** Whether both languages of a text begin as those of a sentence of the thresholds file. */
function beginsAs(text: unknown, sentence: Bilingual, until: string): text is Bilingual {
  return (
    isBilingual(text) &&
    text.en.startsWith(sentence.en.split(until)[0].trim()) &&
    text.fr.startsWith(sentence.fr.split(until)[0].trim())
  );
}

const isNotAssessed = (text: unknown, cfg: EchoReportConfig): text is Bilingual =>
  beginsAs(text, cfg.strings.notAssessed, ':');

/** The sex the cut-offs are for: of the open study, else the one the model read from it. */
export function reportSex(patientSex: string | null, result: Rec): 'male' | 'female' | null {
  const stored = isRecord(result.structuredReport) ? result.structuredReport.sex : null;
  return normalizeSex(patientSex) ?? normalizeSex(stored);
}

// Values the graded rules read from the SR summary, by the row they have in a stored report.
const GRADED_ROWS =
  /^(left ventricular ejection fraction|e velocity to (average )?annulus e velocity|tricuspid annular plane systolic excursion)/i;

/** The qualifiers of a stored row: they are only in its label, "Name (method, flow, phase, mode)". */
function qualifiersOf(row: Rec): string {
  const label = String(row.label ?? '');
  const name = String(row.measurement ?? '');
  const at = label.toLowerCase().lastIndexOf(name.toLowerCase());
  return (at < 0 ? label : label.slice(at + name.length)).replace(/^\s*\(|\)$/g, '');
}

/** The measured rows of a stored report, with the flow and the phase that the rules look at. */
function storedRows(sections: Rec[]): Rec[] {
  return sections
    .flatMap(section => records(section.measured))
    .filter(row => Number.isFinite(row.value))
    .map(row => {
      const qualifiers = qualifiersOf(row).split(', ');
      return {
        ...row,
        flowDirection: qualifiers.find(text => /\bflow$/i.test(text)),
        cardiacPhase: qualifiers.find(text => /(systole|diastole)$/i.test(text)),
      };
    });
}

/** The TR jet, as the SR summary picks it: regurgitant, or continuous wave without a direction. */
function isTrGradient(row: Rec): boolean {
  const qualifiers = qualifiersOf(row);
  return (
    /^tricuspid valve$/i.test(String(row.site ?? '')) &&
    /^peak gradient$/i.test(String(row.measurement ?? '')) &&
    !/proximal isovelocity/i.test(qualifiers) &&
    (row.flowDirection
      ? /regurg/i.test(String(row.flowDirection)) && !/pulsed/i.test(qualifiers)
      : /continuous/i.test(qualifiers))
  );
}

/** The values of a stored report that need the sex, when the drawer has no SR to read them from. */
function storedSexNeeded(sections: Rec[], cfg: EchoReportConfig) {
  const rows = storedRows(sections);
  const metrics = measuredMetrics({ measurements: rows }, cfg);
  const spec = cfg.derivedMetrics.lvedvi;
  const index = rows.find(
    row => row.derived === true && String(row.label).startsWith(`${spec.label.en} (`)
  );
  if (index) {
    metrics.lvedvi = { ...spec, value: index.value as number };
  }
  return sexNeededValues(metrics, cfg);
}

/** Whether an earlier report had a measured value that is compared with a cut-off. */
function hasGradedValue(sections: Rec[], cfg: EchoReportConfig): boolean {
  const rows = storedRows(sections);
  const grade = sections.map(section => section.measuredGrade).find(isRecord);
  return (
    measuredFindings({ measurements: rows, asGrading: grade }, null, cfg).length > 0 ||
    rows.some(
      row =>
        // Indexed volumes are computed only to be graded.
        row.derived === true || GRADED_ROWS.test(String(row.measurement ?? '')) || isTrGradient(row)
    )
  );
}

function storedSources(stored: Rec, measured: unknown, cfg: EchoReportConfig): ConclusionSources {
  if (isRecord(stored.conclusionSources)) {
    const { measured: fromSr, ai } = stored.conclusionSources;
    return { measured: fromSr === true, ai: ai === true };
  }
  // The SR values of the study, when the drawer has them, are graded by the report itself.
  return {
    measured: !isRecord(measured) && hasGradedValue(records(stored.sections), cfg),
    ai: false,
  };
}

const isItem = (item: Rec): boolean =>
  typeof item.structure === 'string' &&
  typeof item.concept === 'string' &&
  isBilingual(item.structureLabel) &&
  isBilingual(item.text) &&
  isBilingual(item.line);

function inEchoOrder(items: ConclusionItem[], cfg: EchoReportConfig): ConclusionItem[] {
  const order = (cfg.structures as { id: string }[]).map(structure => structure.id);
  const rank = (item: ConclusionItem) =>
    2 * ((order.indexOf(item.structure) + 1 || 99) - 1) + (item.source === 'measured' ? 0 : 1);
  return [...items].sort((a, b) => rank(a) - rank(b));
}

// "Left ventricle — Mild LV dilation" of "Left ventricle — Mild LV dilation (AI estimate, 80 %)".
const findingOf = (line: Bilingual) => line.en.split(' (AI estimate')[0];

function readNotAssessed(
  value: Rec,
  conclusion: ConclusionItem[],
  cfg: EchoReportConfig
): NotAssessed {
  const listed = conclusion.filter(item => item.source === 'ai').map(item => findingOf(item.line));
  const flagged = Array.isArray(value.aiFlagged) ? value.aiFlagged : [];
  return {
    text: isBilingual(value.text) ? value.text : cfg.strings.notAssessed,
    aiFlagged: flagged.filter(isBilingual).filter(line => !listed.includes(findingOf(line))),
    complete:
      value.complete === true && Array.isArray(value.aiFlagged) && flagged.every(isBilingual),
  };
}

const isReadable = (item: unknown): item is Rec =>
  isRecord(item) && (item.source === 'measured' || item.source === 'ai') && isItem(item);

/** Whether a damaged entry may be a finding that the viewer does not list itself. */
function isLost(item: unknown, report: EchoStructuredReport): boolean {
  return (
    !isReadable(item) &&
    !(
      isRecord(item) &&
      report.conclusion.some(
        own => own.concept === item.concept && (own.source === 'measured' || item.source === 'ai')
      )
    )
  );
}

/** Whether the stored report, or what is stored in its place, is damaged. */
function isDamaged(result: Rec, report: EchoStructuredReport, cfg: EchoReportConfig): boolean {
  const { structuredReport: stored, reportNotAssessed: failed } = result;
  if ((failed ?? null) !== null && !isRecord(failed)) {
    return true;
  }
  if (!isRecord(stored)) {
    // The releases that store `reportNotAssessed` always have one of the two.
    const missing = 'reportNotAssessed' in result && !isRecord(failed) && !report.aiSkipped;
    return (stored ?? null) !== null || missing;
  }
  const sources = stored.conclusionSources;
  const incomplete = stored.incompleteText ?? null;
  return (
    !Array.isArray(stored.conclusion) ||
    (incomplete !== null && !beginsAs(incomplete, cfg.strings.incomplete, '{reason}')) ||
    (saysWhatIsMissing(result) &&
      stored.conclusion.length === 0 &&
      !isBilingual(stored.noAbnormalityText)) ||
    stored.conclusion.some(item => isLost(item, report)) ||
    records(stored.conclusion).some(item => isReadable(item) && isWorseDamaged(item, result)) ||
    ('conclusionSources' in stored &&
      !(
        isRecord(sources) &&
        typeof sources.measured === 'boolean' &&
        typeof sources.ai === 'boolean'
      ))
  );
}

/** Whether the conclusion has to keep a stored finding that the viewer did not build itself. */
function keepsFinding(item: Rec, report: EchoStructuredReport, measuredNormal: string[]): boolean {
  if (item.source === 'measured') {
    // The drawer may lack the SR value, or the sex its cut-off depends on.
    return !report.conclusion.some(
      own => own.source === 'measured' && own.concept === item.concept
    );
  }
  return (
    isMissingAi(report) &&
    !measuredNormal.includes(item.concept as string) &&
    !report.conclusion.some(own => own.concept === item.concept)
  );
}

// The viewer did not read every AI output, or has nothing to show: a stored AI finding would be lost.
const isMissingAi = (report: EchoStructuredReport): boolean =>
  !report.conclusionSources.ai || !!report.unreadable?.ai || report.conclusion.length === 0;

/** The sections, with a note for each stored AI finding that a normal measured value outranks. */
function withOutrankedNotes(
  report: EchoStructuredReport,
  stored: ConclusionItem[],
  graded: MeasuredFinding[],
  result: Rec,
  cfg: EchoReportConfig
): ReportSection[] {
  const noted = buildConclusion(
    graded,
    aiFindings(report.model ?? '', result, report.sex, cfg),
    cfg
  ).notes.map(note => note.concept);
  const outranked = stored.filter(item => item.source === 'ai' && !noted.includes(item.concept));
  const noteOf = (item: ConclusionItem, lang: 'en' | 'fr'): string =>
    cfg.strings.discordantMeasuredNormal[lang].replace('{ai}', item.text[lang]).replace(
      '{measured}',
      graded
        .filter(finding => finding.concept === item.concept)
        .map(finding => finding.values[lang])
        .join('; ')
    );
  const sectionOf = (item: ConclusionItem) =>
    cfg.structures.find((structure: { id: string }) => structure.id === item.structure)?.section;
  return report.sections.map(section => ({
    ...section,
    notes: [
      ...section.notes,
      ...outranked
        .filter(item => sectionOf(item) === section.id)
        .map(item => ({ en: noteOf(item, 'en'), fr: noteOf(item, 'fr') })),
    ],
  }));
}

/** Whether the SR has anything in it, usable or not: "measured" for the earlier releases. */
const hasSrContent = (measured: unknown): boolean =>
  isRecord(measured) &&
  ((Array.isArray(measured.measurements) && measured.measurements.length > 0) ||
    (isRecord(measured.summary) && Object.keys(measured.summary).length > 0));

/** The sentence of the earlier releases: "(measured + AI)" whenever the model ran. */
function earlierText(
  report: EchoStructuredReport,
  hasMeasured: boolean,
  cfg: EchoReportConfig
): Bilingual {
  const sources = { measured: !report.aiSkipped || hasMeasured, ai: !report.aiSkipped };
  return noAbnormalityText(report.aiSkipped, sources, hasMeasured, cfg);
}

/**
 * The stored sentence of a conclusion without a finding, when the viewer has to repeat it. "Not
 * assessed" always holds when the model ran. For a study that was not run, the SR values of the
 * drawer may say more, unless the model says that it did not read them.
 */
function storedSentence(
  result: Rec,
  report: EchoStructuredReport,
  sources: ConclusionSources,
  doubtful: boolean,
  incomplete: boolean,
  hasSr: boolean,
  cfg: EchoReportConfig
): Bilingual | null {
  const text = isRecord(result.structuredReport) ? result.structuredReport.noAbnormalityText : null;
  if (!report.aiSkipped) {
    return isNotAssessed(text, cfg) ? text : null;
  }
  if (!saysWhatIsMissing(result) || (hasSr && !incomplete)) {
    return null;
  }
  if (isNotAssessed(text, cfg)) {
    return text;
  }
  const measuredOnly = beginsAs(text, cfg.strings.aiNotRunMeasured, '{reason}');
  return measuredOnly && sources.measured && !doubtful ? text : null;
}

/** The report the viewer built, with what only the stored result knows. */
export function withStoredReport(
  report: EchoStructuredReport,
  result: Rec,
  measured: unknown,
  cfg: EchoReportConfig = ECHO_REPORT_CONFIG
): EchoStructuredReport {
  const stored = isRecord(result.structuredReport) ? result.structuredReport : {};
  const own = report.conclusionSources;
  const known = storedSources(stored, measured, cfg);

  // An AI finding is outranked when every graded value of the same finding is normal.
  const graded = readMeasured(measured, report.sex, cfg).findings;
  const measuredNormal = graded
    .map(finding => finding.concept)
    .filter(concept => !graded.some(f => f.concept === concept && f.positive));
  const entries = records(stored.conclusion)
    .filter(isReadable)
    .map(item =>
      hasWorse(item) && !isWorseConsistent(item, result, ECHO_REPORT_CONFIG)
        ? (withoutWorse(item as unknown as ConclusionItem) as unknown as Rec)
        : item
    );
  const readable = entries.filter(item =>
    keepsFinding(item, report, measuredNormal)
  ) as unknown as ConclusionItem[];
  const outranked = (isMissingAi(report) ? entries : []).filter(item =>
    measuredNormal.includes(item.concept as string)
  ) as unknown as ConclusionItem[];
  const measuredConcepts = readable.filter(i => i.source === 'measured').map(i => i.concept);
  const conclusion = inEchoOrder(
    [...report.conclusion.filter(item => !measuredConcepts.includes(item.concept)), ...readable],
    cfg
  );

  const sources = {
    measured: own.measured || known.measured || measuredConcepts.length > 0,
    ai: own.ai || known.ai,
  };
  const reworded = namesItsSources(result);
  const hasMeasured = reworded
    ? report.hasMeasured || sources.measured
    : hasSrContent(measured) || measuredConcepts.length > 0;
  // A finding that cannot be read is not the absence of one.
  const damaged = isDamaged(result, report, cfg);
  const unreadable = { ai: !!report.unreadable?.ai, stored: damaged };
  // The model knew the sex when it stored a measured finding: its limits were applied.
  const needed = hasSrContent(measured)
    ? report.sexNeeded
    : report.sex
      ? undefined
      : storedSexNeeded(records(stored.sections), cfg);
  const sexNeeded = needed?.filter(value => !measuredConcepts.includes(value.concept));
  const incomplete = beginsAs(stored.incompleteText, cfg.strings.incomplete, '{reason}')
    ? stored.incompleteText
    : null;
  // Values that the drawer itself could not read.
  const notRead = measuredNotRead(measured, report.hasMeasured, cfg);
  const doubtful = unreadable.ai || damaged || !!incomplete || !!notRead || !!sexNeeded?.length;

  const failed = isRecord(result.reportNotAssessed) ? result.reportNotAssessed : null;
  const silent = !failed && conclusion.length === 0;
  const assessed = !reworded || sources.measured || sources.ai;
  const said = silent
    ? storedSentence(result, report, sources, doubtful, !!incomplete, hasSrContent(measured), cfg)
    : null;
  const noFinding =
    said ??
    (reworded || doubtful
      ? silentConclusion(
          report.aiSkipped,
          sources,
          hasMeasured,
          doubtful,
          cfg,
          incomplete ? null : notRead
        )
      : earlierText(report, hasMeasured, cfg));
  const { measuredNotRead: none, measuredPartlyNotRead: some } = cfg.strings;
  const saysMeasured = [none, some].some(text => incomplete?.en.includes(text.en));
  const incompleteText =
    incomplete && notRead && !saysMeasured
      ? { en: `${incomplete.en}; ${notRead.en}`, fr: `${incomplete.fr} ; ${notRead.fr}` }
      : (incomplete ?? report.incompleteText);
  // The model says it already.
  if ((said ?? incompleteText)?.en.includes(cfg.strings.aiNotRead.en)) {
    unreadable.ai = false;
  }
  return {
    ...report,
    sections: withOutrankedNotes(report, outranked, graded, result, cfg),
    conclusion,
    conclusionSources: sources,
    hasMeasured,
    noAbnormality: silent && !said && !doubtful && !report.aiSkipped && assessed,
    noAbnormalityText: silent ? noFinding : null,
    incompleteText: incompleteText ?? undefined,
    unreadable: unreadable.ai || damaged ? unreadable : undefined,
    sexNeeded: needed?.length ? sexNeeded : undefined,
    ...(failed ? { notAssessed: readNotAssessed(failed, conclusion, cfg) } : {}),
  };
}

/** Whether there is something to draw: a section, or a conclusion of what the model stored. */
export function hasReportContent(report: EchoStructuredReport, result: Rec): boolean {
  return (
    report.sections.length > 0 ||
    report.conclusion.length > 0 ||
    !!report.notAssessed ||
    !!report.unreadable ||
    !!report.incompleteText ||
    !!report.sexNeeded?.length ||
    (!!report.noAbnormalityText &&
      (saysWhatIsMissing(result) || (!report.aiSkipped && namesItsSources(result))))
  );
}
