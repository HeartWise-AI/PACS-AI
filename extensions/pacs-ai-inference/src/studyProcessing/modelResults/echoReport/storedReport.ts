// What a stored result of PanEcho 1.3.2 / EchoAlign 0.1.12 or earlier says about its own report (later results:
// currentReport.ts). The viewer builds the report again from the model outputs and the SR values it
// has (echoReport.ts); this adds what only the stored result knows, so that the conclusion names the
// sources it rests on, no finding is lost, and what could not be read is not called normal.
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
  buildReport,
  gradeValue,
  measuredFindings,
  measuredMetrics,
  measuredNotRead,
  measuredRows,
  noAbnormalityText,
  normalizeSex,
  readMeasured,
  sexFindingText,
  sexNeededValues,
  silentConclusion,
  type Bilingual,
  type ConclusionItem,
  type ConclusionSources,
  type EchoReportConfig,
  type EchoStructuredReport,
  type MeasuredFinding,
  type NotAssessed,
  type ReportSection,
} from './echoReport';
import { isAbnormal, isScreeningFlagged, joined } from './assembleReport';
import {
  entriesOf,
  isFindingLine,
  isImpossible,
  isRightUnit,
  isShownImpossible,
  isUncertain,
  namedValues,
  readAi,
  readMeasurements,
  readSkip,
  reassures,
  summaryCandidates,
  uncertainValues,
  type Family,
} from './readResult';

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

/** The code of a study that the stored report says was not run. */
export function storedSkipCode(result: Rec): string | null {
  const stored = isRecord(result.structuredReport) ? result.structuredReport : {};
  const code = isRecord(stored.aiSkipped) ? stored.aiSkipped.code : null;
  return isText(code) ? code.trim() : null;
}

/** The rules of these results: a mild line names the worse class only since PanEcho 1.3.3. */
export const withEarlierRules = (cfg: EchoReportConfig): EchoReportConfig => ({
  ...cfg,
  aiRules: {
    ...cfg.aiRules,
    PanEcho: cfg.aiRules.PanEcho.map((rule: Rec) => ({ ...rule, alsoNamed: undefined })),
  },
});
const EARLIER_CONFIG = withEarlierRules(ECHO_REPORT_CONFIG);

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
  const isRead = (line: unknown): line is Bilingual =>
    isBilingual(line) && isFindingLine(line, cfg);
  return {
    text: cfg.strings.notAssessed,
    aiFlagged: flagged.filter(isRead).filter(line => !listed.includes(findingOf(line))),
    complete: value.complete === true && Array.isArray(value.aiFlagged) && flagged.every(isRead),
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

/** Whether a computed row is one that a report has, with a value that a patient can have. */
function isComputedRow({ label, value, unit }: Rec, cfg: EchoReportConfig): boolean {
  const spec = [cfg.derivedMetrics.lavi, cfg.derivedMetrics.lvedvi].find(item =>
    String(label).startsWith(`${item.label.en} (`)
  );
  const { en, fr } = cfg.plausibleRanges.quantities.laviReported;
  const quantity = 'laviReported';
  return (
    !!spec &&
    Number.isFinite(value) &&
    unit === spec.unit &&
    !isImpossible({ quantity, name: { en, fr }, value, unit }, cfg)
  );
}

/** Whether a graded value is in another unit than its own, or cannot be true. */
function hasWrongGraded(entries: Rec[], cfg: EchoReportConfig): boolean {
  return Object.entries<Rec>(cfg.plausibleRanges.quantities)
    .filter(([quantity]) => cfg.summarySources[quantity] || cfg.metrics[quantity])
    .some(([quantity, { en, fr }]) =>
      entriesOf(quantity, entries, cfg).some(
        ({ value, unit }) =>
          !isRightUnit(quantity, unit, cfg) ||
          isImpossible({ quantity, name: { en, fr }, value, unit }, cfg)
      )
    );
}

/** The measured rows of a stored report with how each was measured: the label is all that says it. */
const labelledRows = (sections: Rec[]): Rec[] =>
  storedRows(sections).map(row => {
    const qualifiers = qualifiersOf(row);
    return { ...row, method: qualifiers, mode: qualifiers };
  });

/**
 * Whether a report up to 0.1.12 has a measured value that no patient can have, that nothing explains, or that cannot be
 * read. Only the site, the name, the value and the unit of a row are looked at. What its label says can only add a graded
 * value that is wrong: it never clears one. The version that the report gives is not looked at.
 */
function hasUnexplainedRow(stored: Rec, cfg: EchoReportConfig): boolean {
  if (!Array.isArray(stored.sections)) {
    return true; // every release stored its sections
  }
  return stored.sections.some(section => {
    if (!isRecord(section) || !Array.isArray(section.measured)) {
      return true;
    }
    const { measured } = section;
    if (!measured.every(isRecord)) {
      return true;
    }
    const plain = measured.filter(row => !row.derived);
    if (!plain.every(row => Number.isFinite(row.value) && isText(row.measurement))) {
      return true;
    }
    const bare = plain.map(({ site, measurement, value, unit }) => ({
      site,
      measurement,
      value,
      unit,
      sourceNotStored: true,
    }));
    // A word of a regurgitation, wherever it is in the label, can be the direction of the flow: the value then has to be
    // in the range of the jet too.
    const labelled = labelledRows([{ measured: plain }]);
    const jets = labelled
      .filter(row => /regurg/i.test(row.mode as string))
      .map(row => ({ ...row, flowDirection: 'Regurgitant Flow' }));
    return (
      bare.some(row => isShownImpossible(row, cfg) || isUncertain(row, cfg)) ||
      !measured.every(row => !row.derived || isComputedRow(row, cfg)) ||
      hasWrongGraded([...bare, ...labelled, ...jets], cfg)
    );
  });
}

/** The findings that the measured rows of a stored report give for sure. */
function storedConcepts(stored: Rec, cfg: EchoReportConfig): string[] {
  const sections = records(stored.sections);
  const sex = normalizeSex(stored.sex);
  const rows = labelledRows(sections);
  const plain = rows.filter(row => !row.derived);
  const metrics = measuredMetrics({ measurements: plain }, cfg);
  const concepts = (cfg.measuredRules as Rec[]).filter(rule => {
    const metric = rule.metric as string;
    const spec = cfg.metrics[metric] ?? cfg.derivedMetrics[metric];
    if (!spec) {
      return sections.some(({ measuredGrade: grade }) =>
        isRecord(grade)
          ? ['mild', 'moderate', 'severe'].includes(grade.grade as string) || grade.discordant
          : false
      );
    }
    let values = metrics[metric] ? [metrics[metric].value] : [];
    if (cfg.metrics[metric]?.summary) {
      // The rows of the preferred method. Which one of them was graded is not stored: all have to be abnormal.
      const { found } = summaryCandidates(cfg.summarySources[spec.summary], plain);
      values = found.map(row => row.value as number);
    } else if (!values.length) {
      values = rows
        .filter(row => row.derived && String(row.label).startsWith(`${spec.label.en} (`))
        .map(row => row.value as number);
    }
    return values.length > 0 && values.every(v => gradeValue(rule, v, sex, spec.digits) > 0);
  });
  return concepts.map(rule => rule.concept as string);
}

/**
 * Whether a section has a highlighted row without its note: in the same section, or in the one of its finding (a pulmonary
 * pressure is shown with the right ventricle, its note is with the tricuspid valve).
 */
function hasFlagWithoutNote(sections: Rec[], cfg: EchoReportConfig): boolean {
  const noted = sections
    .filter(({ notes }) => Array.isArray(notes) && notes.length > 0)
    .map(({ id }) => id);
  const rules = [cfg.aiRules.PanEcho, cfg.aiRules.EchoAlign].flat() as Rec[];
  const sectionsOf = (key: unknown) =>
    rules
      .filter(rule => rule.key === key)
      .map(rule => cfg.structures.find((item: Rec) => item.id === rule.structure)?.section);
  return sections.some(({ id, ai }) =>
    records(ai).some(
      row =>
        row.flagged === true &&
        ![id, ...sectionsOf(row.key)].some(section => noted.includes(section))
    )
  );
}

/** Whether a stored report without a finding has something else than a normal exam in it. */
function hidesFinding(stored: Rec, report: EchoStructuredReport, cfg: EchoReportConfig): boolean {
  const { noAbnormality, noAbnormalityText: text, conclusionSources: sources } = stored;
  if (
    ('sections' in stored && !Array.isArray(stored.sections)) ||
    !['boolean', 'undefined'].includes(typeof noAbnormality)
  ) {
    return true;
  }
  if (!Array.isArray(stored.conclusion) || stored.conclusion.length) {
    return false;
  }
  const isAssessed = !isRecord(sources) || sources.measured === true || sources.ai === true;
  if (noAbnormality === false && isAssessed && !report.aiSkipped) {
    return true;
  }
  const isNormalText = isBilingual(text) && reassures(text.en, cfg) && reassures(text.fr, cfg);
  if (noAbnormality === true && (text ?? null) !== null && !isNormalText) {
    return true;
  }
  const sections = records(stored.sections);
  return (
    hasFlagWithoutNote(sections, cfg) ||
    storedConcepts(stored, cfg).length > 0 ||
    hasUnexplainedRow(stored, cfg)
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
  return (
    hidesFinding(stored, report, cfg) ||
    !Array.isArray(stored.conclusion) ||
    stored.conclusion.some(item => isLost(item, report)) ||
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

/** The report the viewer built, with what only the stored result knows. */
function withStoredReport(
  report: EchoStructuredReport,
  result: Rec,
  measured: unknown,
  cfg: EchoReportConfig
): EchoStructuredReport {
  const stored = isRecord(result.structuredReport) ? result.structuredReport : {};
  const own = report.conclusionSources;
  const known = storedSources(stored, measured, cfg);

  // An AI finding is outranked when every graded value of the same finding is normal.
  const graded = readMeasured(measured, report.sex, cfg).findings;
  const measuredNormal = graded
    .map(finding => finding.concept)
    .filter(concept => !graded.some(f => f.concept === concept && f.positive));
  const entries = records(stored.conclusion).filter(isReadable);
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
  const usedSex = normalizeSex(stored.sex);
  const storedNeeded =
    hasSrContent(measured) || report.sex === 'male' || usedSex === 'female'
      ? []
      : storedSexNeeded(records(stored.sections), cfg).filter(
          value => !measuredConcepts.includes(value.concept)
        );
  // The model used the male cut-offs, and this patient is a woman.
  const sexFinding = report.sex && storedNeeded.length ? sexFindingText(storedNeeded) : undefined;
  const needed = hasSrContent(measured) ? report.sexNeeded : sexFinding ? undefined : storedNeeded;
  const sexNeeded = needed?.filter(value => !measuredConcepts.includes(value.concept));
  // Values that the drawer itself could not read.
  const notRead = measuredNotRead(measured, report.hasMeasured, cfg);
  // What the model says is missing. These releases never said so.
  const { incompleteText } = stored;
  const isIncomplete = (incompleteText ?? null) !== null;
  const doubtful =
    unreadable.ai || damaged || !!notRead || !!sexNeeded?.length || !!sexFinding || isIncomplete;

  const failed = isRecord(result.reportNotAssessed) ? result.reportNotAssessed : null;
  const silent = !failed && conclusion.length === 0;
  const assessed = !reworded || sources.measured || sources.ai;
  const noFinding =
    reworded || doubtful
      ? silentConclusion(report.aiSkipped, sources, hasMeasured, doubtful, cfg, notRead)
      : earlierText(report, hasMeasured, cfg);
  let sections = withOutrankedNotes(report, outranked, graded, result, cfg);
  if (silent && !report.aiSkipped) {
    // A stenosis score that has no line in the conclusion is highlighted.
    sections = sections.map(section =>
      section.asScreening && isScreeningFlagged(report.model ?? '', section.asScreening, cfg)
        ? { ...section, asScreening: { ...section.asScreening, flagged: true } }
        : section
    );
  }
  // As the engine does since thresholds 2026-12-25.3: an abnormal result in a section, also one that the measured
  // values overrule, takes the place of "no abnormality".
  const isHighlighted =
    silent && !report.aiSkipped && sections.some(section => isAbnormal(section, cfg));
  return {
    ...report,
    sections,
    conclusion,
    conclusionSources: sources,
    hasMeasured,
    noAbnormality: silent && !doubtful && !report.aiSkipped && assessed && !isHighlighted,
    noAbnormalityText: !silent
      ? null
      : isHighlighted && !doubtful && assessed
        ? cfg.strings.abnormalNotRetained
        : noFinding,
    ...(!report.incompleteText && isBilingual(incompleteText) && !reassures(incompleteText, cfg)
      ? { incompleteText }
      : {}),
    unreadable:
      unreadable.ai || damaged || (isIncomplete && !isBilingual(incompleteText))
        ? { ...unreadable, stored: damaged || (isIncomplete && !isBilingual(incompleteText)) }
        : undefined,
    sexNeeded: needed?.length ? sexNeeded : undefined,
    ...(sexFinding ? { sexFinding } : {}),
    ...(failed ? { notAssessed: readNotAssessed(failed, conclusion, cfg) } : {}),
  };
}

/** The SR values of the drawer as they are, or without those that contradict themselves or cannot be true. */
function readableValues(measured: unknown, cfg: EchoReportConfig): unknown {
  const { measured: read, unread, impossible } = readMeasurements(measured, cfg, 'earlier');
  // Shown, but nothing says whether a patient can have them: the exam is not normal.
  const uncertain = uncertainValues(measuredRows(read, cfg, true), cfg);
  if (!unread.length && !impossible.length && !uncertain.length) {
    return measured;
  }
  const texts = [
    ...(impossible.length ? [namedValues('impossible', impossible, cfg)] : []),
    ...(uncertain.length ? [namedValues('uncertain', uncertain, cfg)] : []),
  ];
  return {
    ...(read ?? { notRead: true }),
    damaged: unread.length > 0,
    ...(texts.length ? { impossibleText: joined(texts) } : {}),
  };
}

/** The result without what says that the model did not run. */
function withoutSkip(result: Rec): Rec {
  const without = (value: unknown) =>
    isRecord(value) ? { ...value, skipReason: undefined, skipMessage: undefined } : value;
  return {
    ...result,
    skipReason: undefined,
    predictions: without(result.predictions),
    viewSelection: without(result.viewSelection),
  };
}

/**
 * The result without its AI part, when it has an output of another model: nobody knows of which model the others are.
 * What the stored report says of the measured values stays.
 */
function withoutForeign(result: Rec): Rec {
  const { structuredReport: stored, reportNotAssessed: failed } = result;
  const sources = isRecord(stored) ? stored.conclusionSources : null;
  const report = isRecord(stored) && {
    ...stored,
    aiSkipped: null,
    ...(Array.isArray(stored.conclusion)
      ? { conclusion: stored.conclusion.filter(item => !isRecord(item) || item.source !== 'ai') }
      : {}),
    ...(isRecord(sources) ? { conclusionSources: { ...sources, ai: false } } : {}),
  };
  return {
    ...withoutSkip(result),
    predictions: {},
    diagnosis: null,
    ...(report ? { structuredReport: report } : {}),
    ...(isRecord(failed)
      ? { reportNotAssessed: { ...failed, aiFlagged: [], complete: false } }
      : {}),
  };
}

/** The report that the drawer shows for a result of these versions. */
export function buildEarlierReport(
  family: Family,
  storedResult: Rec,
  measured: unknown = null,
  patientSex: string | null = null,
  cfg: EchoReportConfig = EARLIER_CONFIG
): EchoStructuredReport {
  const isForeign = readAi(family, storedResult, cfg, false).unread.includes('foreign');
  const result = isForeign ? withoutForeign(storedResult) : storedResult;
  // Up to 0.1.10 the report does not say what it rests on, and its measured rows are not drawn without the SR.
  const stored = result.structuredReport;
  const isHidden =
    (measured ?? null) === null &&
    isRecord(stored) &&
    !('reportNotAssessed' in result) &&
    !saysWhatWasAssessed(result) &&
    hasUnexplainedRow(stored, cfg);
  const values = isHidden ? { notRead: true } : readableValues(measured, cfg);
  const sex = reportSex(patientSex, result);
  const report = buildReport(family, result, values, sex, cfg);
  if (report.aiSkipped) {
    // "Not run", with outputs that the current rules flag: a contradiction. The findings are shown.
    const outputs = withoutSkip(result);
    const shown = buildReport(family, outputs, values, sex, cfg);
    const hidden =
      aiFindings(family, outputs, sex, cfg).some(finding => finding.positive) ||
      shown.sections.some(
        ({ asScreening }) => asScreening && isScreeningFlagged(family, asScreening, cfg)
      );
    if (hidden && !readSkip(family, result, cfg).skip) {
      const unreadable = { ai: true, stored: false };
      return withStoredReport({ ...shown, unreadable }, outputs, values, cfg);
    }
  }
  // An output that contradicts its probabilities or cannot be true stays in its row, but is not a normal one.
  const isUnread =
    isForeign || (!report.aiSkipped && readAi(family, result, cfg, false).unread.length > 0);
  return withStoredReport(
    isUnread ? { ...report, unreadable: { ai: true, stored: false } } : report,
    result,
    values,
    cfg
  );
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
    (!!report.noAbnormalityText && !report.aiSkipped && namesItsSources(result))
  );
}
