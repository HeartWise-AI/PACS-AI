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
  measuredFindings,
  noAbnormalityText,
  type Bilingual,
  type ConclusionItem,
  type ConclusionSources,
  type EchoReportConfig,
  type EchoStructuredReport,
  type NotAssessed,
} from './echoReport';

type Rec = Record<string, unknown>;

const isRecord = (value: unknown): value is Rec =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const records = (value: unknown): Rec[] => (Array.isArray(value) ? value.filter(isRecord) : []);
const isBilingual = (value: unknown): value is Bilingual =>
  isRecord(value) && typeof value.en === 'string' && typeof value.fr === 'string';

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
  const { config } = window as unknown as {
    config?: { echoReport?: { rewordEarlierResults?: boolean | string } };
  };
  return parseBooleanFeatureFlag(config?.echoReport?.rewordEarlierResults, false);
}

/** Whether the conclusion names only its sources. The new releases always store `reportNotAssessed`. */
export function namesItsSources(result: Rec): boolean {
  return saysWhatWasAssessed(result) || 'reportNotAssessed' in result || rewordsEarlierResults();
}

// Values the graded rules read from the SR summary, by the row they have in a stored report.
const GRADED_ROWS =
  /^(left ventricular ejection fraction|e velocity to (average )?annulus e velocity|tricuspid annular plane systolic excursion)/i;

/** Whether an earlier report had a measured value that is compared with a cut-off. */
function hasGradedValue(sections: Rec[], cfg: EchoReportConfig): boolean {
  const rows = sections
    .flatMap(section => records(section.measured))
    .filter(row => Number.isFinite(row.value));
  const grade = sections.map(section => section.measuredGrade).find(isRecord);
  return (
    measuredFindings({ measurements: rows, asGrading: grade }, null, cfg).length > 0 ||
    rows.some(
      row =>
        // Indexed volumes are computed only to be graded.
        row.derived === true ||
        GRADED_ROWS.test(String(row.measurement ?? '')) ||
        (/^tricuspid valve$/i.test(String(row.site ?? '')) &&
          /^peak gradient$/i.test(String(row.measurement ?? '')))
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
const findingOf = (line: Bilingual) => line.en.split(' (')[0];

function readNotAssessed(
  value: Rec,
  conclusion: ConclusionItem[],
  cfg: EchoReportConfig
): NotAssessed {
  const listed = conclusion.filter(item => item.source === 'ai').map(item => findingOf(item.line));
  return {
    text: isBilingual(value.text) ? value.text : cfg.strings.notAssessed,
    aiFlagged: (Array.isArray(value.aiFlagged) ? value.aiFlagged : [])
      .filter(isBilingual)
      .filter(line => !listed.includes(findingOf(line))),
    complete: value.complete !== false,
  };
}

// Whether a section note says that a normal measured value outranks this AI finding.
const isOutranked = (item: Rec, report: EchoStructuredReport): boolean => {
  const finding = isBilingual(item.text) ? item.text.en.split(' (')[0] : null;
  return (
    finding !== null &&
    report.sections.some(section => section.notes.some(note => note.en.includes(finding)))
  );
};

/** Whether the conclusion has to keep a stored finding that the viewer did not build itself. */
function keepsFinding(item: Rec, report: EchoStructuredReport): boolean {
  if (item.source === 'measured') {
    // The drawer may lack the SR value, or the sex its cut-off depends on.
    return !report.conclusion.some(
      own => own.source === 'measured' && own.concept === item.concept
    );
  }
  return (
    item.source === 'ai' &&
    (!report.conclusionSources.ai || (report.conclusion.length === 0 && !isOutranked(item, report)))
  );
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
export function withStoredReport(
  report: EchoStructuredReport,
  result: Rec,
  measured: unknown,
  cfg: EchoReportConfig = ECHO_REPORT_CONFIG
): EchoStructuredReport {
  const stored = isRecord(result.structuredReport) ? result.structuredReport : {};
  const own = report.conclusionSources;
  const known = storedSources(stored, measured, cfg);

  const kept = records(stored.conclusion).filter(item => keepsFinding(item, report));
  const readable = kept.filter(isItem) as unknown as ConclusionItem[];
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
  const failed = isRecord(result.reportNotAssessed)
    ? result.reportNotAssessed
    : readable.length < kept.length
      ? { complete: false }
      : null;
  const silent = !failed && conclusion.length === 0;
  return {
    ...report,
    conclusion,
    conclusionSources: sources,
    hasMeasured,
    noAbnormality: silent && !report.aiSkipped && (!reworded || sources.measured || sources.ai),
    noAbnormalityText: !silent
      ? null
      : reworded
        ? noAbnormalityText(report.aiSkipped, sources, hasMeasured, cfg)
        : earlierText(report, hasMeasured, cfg),
    ...(failed ? { notAssessed: readNotAssessed(failed, conclusion, cfg) } : {}),
  };
}

/** Whether there is something to draw: a section, or a conclusion of what the model stored. */
export function hasReportContent(report: EchoStructuredReport, result: Rec): boolean {
  return (
    report.sections.length > 0 ||
    report.conclusion.length > 0 ||
    !!report.notAssessed ||
    (report.noAbnormality && namesItsSources(result))
  );
}
