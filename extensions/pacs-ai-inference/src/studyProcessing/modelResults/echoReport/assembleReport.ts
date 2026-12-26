// The report of what was read (`assemble` in echo_report.py): the same rows, highlights, notes,
// conclusion and sentence as the engine writes.
import {
  ECHO_REPORT_SCHEMA,
  MODEL_ECHOALIGN,
  MODEL_PANECHO,
  NOT_LISTED,
  aiFindings,
  aiRows,
  asScreening,
  buildConclusion,
  formatPercent,
  gradeValue,
  measuredRows,
  noAbnormalityText,
  roundPy,
  type AiFinding,
  type AiRow,
  type AiSkip,
  type AsScreening,
  type Bilingual,
  type ConclusionItem,
  type EchoReportConfig,
  type EchoStructuredReport,
  type HighlightFinding,
  type MeasuredFinding,
  type MeasuredRow,
  type ReportSection,
  type SectionNote,
} from './echoReport';
import {
  classOfNumber,
  namedValues,
  uncertainValues,
  type Family,
  type ImpossibleValue,
} from './readResult';

type Rec = Record<string, unknown>;

/** What was read of a result and of the measured values. The report is built from it only. */
export interface Reading {
  result: Rec;
  skip: AiSkip | null;
  aiUnread: string[];
  measured: Rec | null;
  measuredUnread: string[];
  impossible: ImpossibleValue[];
}

interface Highlight {
  row: Partial<AiRow>;
  isFlagged: boolean;
  finding: HighlightFinding | null;
}

const isNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

export const joined = (texts: Bilingual[]): Bilingual => ({
  en: texts.map(text => text.en).join('; '),
  fr: texts.map(text => text.fr).join(' ; '),
});
export const fill = (text: Bilingual, name: string, value: Bilingual): Bilingual => ({
  en: text.en.replace(name, () => value.en),
  fr: text.fr.replace(name, () => value.fr),
});

const VMAX_HEAD = 'transaortic_peak_velocity';

/** What the row of an output says more, and whether it is highlighted (`ai_highlights`). */
function highlightsOf(family: Family, result: Rec, cfg: EchoReportConfig): Map<string, Highlight> {
  const { rvPressureBand: band, doubtfulNormal, abnormalClass, notAnEstimate } = cfg.aiHighlights;
  const out = new Map<string, Highlight>();
  if (family === MODEL_ECHOALIGN) {
    const heads = (result.predictions as Rec | undefined)?.allHeads ?? {};
    for (const [key, text] of Object.entries<Bilingual>(notAnEstimate.outputs[family])) {
      if (key in (heads as Rec)) {
        const detail = { en: text.en, fr: text.fr };
        out.set(key, { row: { detail, band: null }, isFlagged: false, finding: null });
      }
    }
    return out;
  }
  const predictions = (result.predictions ?? {}) as Rec;
  const labels = (result.diagnosis ?? {}) as Rec;
  const shown = new Map<string, Rec>(cfg.aiDisplay[family].map((spec: Rec) => [spec.key, spec]));
  const rules = cfg.aiRules[family] as Rec[];
  for (const key of (band.outputs[family] ?? []) as string[]) {
    const value = predictions[key];
    const spec = shown.get(key) as Rec;
    if (!isNumber(value) || roundPy(value, band.digits) < band.min) {
      continue;
    }
    out.set(key, {
      row: { detail: { en: band.en, fr: band.fr } },
      isFlagged: true,
      finding: {
        key,
        kind: 'regression',
        concept: band.concept,
        structure: band.structure,
        value,
        unit: spec.unit as string,
        digits: band.digits,
        band: (spec.band as number) ?? null,
        noNoteWith: band.noNoteWith,
        text: { en: `${spec.en} ${band.en}`, fr: `${spec.fr} : ${band.fr}` },
      },
    });
  }
  const positive = aiFindings(family, result, null, cfg)
    .filter(finding => finding.positive)
    .map(finding => finding.key);
  for (const [key, words] of Object.entries<Parameters<typeof classOfNumber>[1]>(cfg.numberTexts)) {
    const value = predictions[key];
    if (!isNumber(value) || out.has(key) || positive.includes(key)) {
      continue;
    }
    const called = classOfNumber(value, words);
    if (!called || called.betweenClasses || abnormalClass.notAbnormal.includes(called.word)) {
      continue;
    }
    const spec = shown.get(key) as Rec;
    const rule = rules.find(item => item.kind === 'regression' && item.key === key);
    const word: Bilingual = { en: called.word, fr: abnormalClass.words[called.word] };
    const isFlagged = abnormalClass.highlighted.includes(key);
    const plain = abnormalClass.notIndexed;
    const text = (lang: 'en' | 'fr') =>
      abnormalClass[lang] + word[lang] + (plain.outputs.includes(key) ? ` (${plain[lang]})` : '');
    out.set(key, {
      row: { detail: { en: text('en'), fr: text('fr') } },
      isFlagged,
      finding:
        rule && isFlagged
          ? {
              key,
              kind: 'regression',
              concept: rule.concept as string,
              structure: rule.structure as string,
              value,
              unit: rule.unit as string,
              digits: 1,
              band: (spec.band as number) ?? null,
              text: {
                en: `${spec.en}, ${abnormalClass.en}${word.en}`,
                fr: `${spec.fr}, ${abnormalClass.fr}${word.fr}`,
              },
            }
          : null,
    });
  }
  for (const rule of rules) {
    const key = rule.key as string;
    const spec = doubtfulNormal.outputs[key];
    const chances = predictions[key];
    if (!spec || labels[key] !== spec.normal || !Array.isArray(chances)) {
      continue;
    }
    // The second probability is a part of the first, which decides as printed.
    const classes = rule.classes as string[];
    const abnormal = Math.min(
      1,
      chances.reduce((sum, p, index) => (classes[index] === spec.normal ? sum : sum + p), 0)
    );
    const severe = chances[classes.indexOf(spec.moderateOrSevere.class)] as number;
    const worse = roundPy(severe, 6) >= doubtfulNormal.minModerateOrSevere ? severe : null;
    const isFlagged = roundPy(roundPy(abnormal, 6) * 100, 0) >= doubtfulNormal.minAbnormalPercent;
    const parts: [Bilingual, number][] = [
      ...(isFlagged ? [[spec, abnormal] as [Bilingual, number]] : []),
      ...(worse !== null ? [[spec.moderateOrSevere, worse] as [Bilingual, number]] : []),
    ];
    if (!parts.length) {
      continue;
    }
    const display = shown.get(key) as Rec;
    out.set(key, {
      row: {
        detail: {
          en: parts.map(([text, p]) => `${text.en}: ${formatPercent(p)}`).join('; '),
          fr: parts.map(([text, p]) => `${text.fr} : ${formatPercent(p)}`).join(' ; '),
        },
        ...(spec.normalFr ? { displayFr: spec.normalFr } : {}),
      },
      isFlagged,
      finding: isFlagged
        ? {
            key,
            kind: rule.kind as string,
            concept: rule.concept as string,
            structure: rule.structure as string,
            probability: abnormal,
            text: { en: `${display.en}: ${spec.en}`, fr: `${display.fr} : ${spec.fr}` },
            ...(worse !== null
              ? {
                  also: {
                    probability: worse,
                    en: spec.moderateOrSevere.en,
                    fr: spec.moderateOrSevere.fr,
                  },
                }
              : {}),
          }
        : null,
    });
  }
  return out;
}

/** Whether the screening shows an abnormal score that has no line in the conclusion. */
export function isScreeningFlagged(
  family: string,
  screening: AsScreening,
  cfg: EchoReportConfig
): boolean {
  if (family === MODEL_ECHOALIGN) {
    // This grade is shown here only: the finding is the one of the classifier.
    return ['moderate', 'severe'].includes(screening.grade ?? '');
  }
  // Before 1.1.3 a high probability has no label.
  const rule = (cfg.aiRules.PanEcho as Rec[]).find(item => item.kind === 'asCalibrated') as Rec;
  const { calibratedLabel, pAny } = screening;
  return calibratedLabel === null && pAny !== null && pAny >= (rule.anyThreshold as number);
}

function screeningOf(family: Family, result: Rec, cfg: EchoReportConfig): AsScreening | null {
  const screening = asScreening(family, result, cfg);
  if (!screening) {
    return null;
  }
  const { notes } = cfg.asScreening;
  return {
    ...screening,
    note: family === MODEL_PANECHO ? (screening.note ?? null) : { ...notes[family] },
    ...(isScreeningFlagged(family, screening, cfg) ? { flagged: true } : {}),
  };
}

/** Whether a section shows a result that the report, or its stenosis screening, calls abnormal. */
export function isAbnormal(section: ReportSection, cfg: EchoReportConfig): boolean {
  const { measuredGrade: grade, asScreening: screening } = section;
  const labels = (cfg.aiRules.PanEcho as Rec[]).find(rule => rule.kind === 'asCalibrated');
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

type Grade = [asRow: number, asLine: number];

/** What the conclusion was made of, to compare it with what the sections highlight. */
interface Concluded {
  conclusion: ConclusionItem[];
  notes: SectionNote[];
  graded: MeasuredFinding[];
  evaluated: AiFinding[];
  highlights: Map<string, Highlight>;
  screening: AsScreening | null;
}

/** The grade (1 to 3) of a highlighted number of PanEcho that is no finding. */
function numberGrade(key: string, value: number, cfg: EchoReportConfig): number {
  const rule = cfg.conclusionGrades.numbers[key];
  return 1 + (rule ? gradeValue(rule, value, null, rule.digits) : 0);
}

/**
 * Whether a highlighted row or a note of a section is not represented by a line of the conclusion (`not_listed`, with
 * `conclusionGrades`). A line, of the AI or measured, represents its own row and a row of the same abnormality whose
 * grade is not worse. A row is not represented when the measured value of its own quantity is normal, whatever another line says.
 */
function isNotListed(
  { conclusion, notes, graded, evaluated, highlights, screening }: Concluded,
  family: Family | null,
  result: Rec,
  cfg: EchoReportConfig
): boolean {
  if (notes.length) {
    return true;
  }
  if (!family) {
    return false;
  }
  const grades = cfg.conclusionGrades;
  const ruleOf = (id: unknown) => (cfg.measuredRules as Rec[]).find(rule => rule.id === id) as Rec;
  const ofMeasured = (id: string, level: number): Grade => {
    const grade = level ? grades.measured[id][level - 1] : 0;
    return [grade, grade];
  };
  const ofFinding = (finding: AiFinding): Grade => {
    if (finding.kind === 'regression') {
      const own = (cfg.aiRules[family] as Rec[]).find(rule => rule.key === finding.key) as Rec;
      const rule = ruleOf(own.rule);
      const { en, fr } = finding.text as Bilingual;
      const at = (rule.labels as Bilingual[]).findIndex(l => l.en === en && l.fr === fr);
      return ofMeasured(rule.id as string, at + 1);
    }
    return finding.also
      ? [2, 1]
      : (grades.ai[family][finding.key]?.[finding.called ?? ''] ?? [1, 1]);
  };
  // The worst grade that the line of an abnormality names.
  const lines: Record<string, number> = {};
  const own = new Set<string>(); // the outputs that have a line
  for (const { source, concept } of conclusion) {
    const isOwn = (f: { positive: boolean; concept: string }) =>
      f.positive && f.concept === concept;
    let [name, grade] = ['', 0];
    if (source === 'measured') {
      const top = graded.filter(isOwn).reduce((best, f) => (f.level > best.level ? f : best));
      [name, grade] = [top.ruleId, ofMeasured(top.ruleId, top.level)[1]];
    } else {
      const top = evaluated.find(isOwn) as AiFinding;
      [name, grade] = [top.key, ofFinding(top)[1]];
      own.add(name);
    }
    lines[grades.abnormality[name] ?? concept] = grade;
  }
  const normal = graded.filter(f => !f.positive).map(f => ruleOf(f.ruleId).metric);
  const quantities = cfg.plausibleRanges.ai[family] as Record<string, string>;
  const isListed = (key: string, abnormality: string, grade: number): boolean =>
    !normal.includes(quantities[key]) &&
    (own.has(key) || grade <= (lines[grades.abnormality[key] ?? abnormality] ?? 0));

  if (evaluated.some(f => f.positive && !isListed(f.key, f.concept, ofFinding(f)[0]))) {
    return true;
  }
  const predictions = (result.predictions ?? {}) as Rec;
  for (const [key, { isFlagged, finding }] of highlights) {
    if (!isFlagged) {
      continue;
    }
    let grade = finding?.also ? 2 : 1;
    if (key in cfg.numberTexts) {
      const value = predictions[key] as number;
      if (value > (grades.anotherAbove[key] ?? Infinity)) {
        return true;
      }
      grade = numberGrade(key, value, cfg);
    }
    if (!isListed(key, finding?.concept ?? '', grade)) {
      return true;
    }
  }
  if (screening?.flagged) {
    // The grade of EchoAlign, or a high probability of PanEcho without a label.
    const [grade] = grades.ai[family].aortic_stenosis_grade?.[screening.grade ?? ''] ?? [2, 2];
    return !isListed('', 'as', grade);
  }
  return false;
}

/** The last item of a conclusion that does not name every highlighted row. */
function notListedItem(cfg: EchoReportConfig): ConclusionItem {
  const text = cfg.strings.abnormalNotRetained as Bilingual;
  const place = (cfg.structures as (Bilingual & { id: string })[]).find(({ id }) => id === 'other');
  return {
    structure: 'other',
    concept: NOT_LISTED,
    source: 'ai',
    text: { ...text },
    probability: null,
    structureLabel: { en: place?.en ?? '', fr: place?.fr ?? '' },
    line: { ...text },
  };
}

export type AssembledReport = EchoStructuredReport & {
  impossibleValues?: ImpossibleValue[];
  uncertainValues?: ImpossibleValue[];
};

export interface AssembleOptions {
  /** With the item `NOT_LISTED` and `uncertainValues`, which a report before thresholds 2026-12-25.13 does not have. */
  points?: boolean;
  /** The measured rows, when they are not those of `reading.measured`. */
  rows?: Record<string, MeasuredRow[]>;
}

/** `family`: null for the measured values alone. `graded`: the findings of `reading.measured`. */
export function assemble(
  family: Family | null,
  reading: Reading,
  graded: MeasuredFinding[],
  sex: 'male' | 'female' | null,
  cfg: EchoReportConfig,
  { points = true, rows = measuredRows(reading.measured, cfg, true) }: AssembleOptions = {}
): AssembledReport {
  const { result, skip, impossible } = reading;
  const strings = cfg.strings as Record<string, Bilingual>;
  const evaluated = family ? aiFindings(family, result, sex, cfg) : [];
  const highlights = family ? highlightsOf(family, result, cfg) : new Map<string, Highlight>();
  const { items, notes } = buildConclusion(
    graded,
    evaluated,
    cfg,
    [...highlights.values()].flatMap(({ finding }) => finding ?? [])
  );
  const positive = evaluated.filter(finding => finding.positive).map(finding => finding.key);
  const outputs = family ? aiRows(family, result, cfg) : [];
  const screening = family ? screeningOf(family, result, cfg) : null;
  const vmax = highlights.get(VMAX_HEAD);
  if (screening && vmax) {
    // This output has its row in the screening.
    Object.assign(screening, { vmaxBand: null, vmaxDetail: vmax.row.detail });
  }
  const grading = (reading.measured?.asGrading ?? null) as Rec | null;
  const sections = (cfg.sections as Rec[]).flatMap((spec): ReportSection[] => {
    const id = spec.id as string;
    const section = {
      id,
      title: { en: spec.en, fr: spec.fr },
      group: spec.group ?? null,
      measured: rows[id] ?? [],
      ai: outputs
        .filter(row => row.section === id)
        .map(row => ({
          ...row,
          flagged: positive.includes(row.key) || !!highlights.get(row.key)?.isFlagged,
          ...(highlights.get(row.key)?.row ?? {}),
        })),
      notes: notes.filter(note => note.section === id).map(note => note.text),
      ...(id === 'av' && grading
        ? {
            measuredGrade: {
              en: grading.label,
              fr: grading.labelFr,
              grade: grading.grade,
              discordant: grading.discordant,
              basis: grading.basis,
              avaNote: grading.avaNote,
            },
          }
        : {}),
      ...(id === 'av' && screening ? { asScreening: screening } : {}),
    } as ReportSection;
    const isShown =
      section.measured.length ||
      section.ai.length ||
      section.notes.length ||
      section.measuredGrade ||
      section.asScreening;
    return isShown ? [section] : [];
  });
  const sources = { measured: graded.length > 0, ai: !skip && evaluated.length > 0 };
  const hasMeasured =
    graded.length > 0 || Object.keys(rows).length > 0 || sections.some(s => s.measuredGrade);
  const missing: Bilingual[] = [];
  if (reading.measuredUnread.length) {
    missing.push(strings[hasMeasured ? 'measuredPartlyNotRead' : 'measuredNotRead']);
  }
  if (reading.aiUnread.length || (family && !skip && !evaluated.length)) {
    missing.push(strings.aiNotRead);
  }
  if (impossible.length) {
    missing.push(namedValues('impossible', impossible, cfg));
  }
  const uncertain = points ? uncertainValues(rows, cfg) : [];
  if (uncertain.length) {
    missing.push(namedValues('uncertain', uncertain, cfg));
  }
  const concluded = { conclusion: items, notes, graded, evaluated, highlights, screening };
  const hasPointer = points && items.length > 0 && isNotListed(concluded, family, result, cfg);
  const conclusion = hasPointer ? [...items, notListedItem(cfg)] : items;
  const isShownAbnormal = sections.some(section => isAbnormal(section, cfg));
  const hasSource = sources.measured || sources.ai;
  const silentText = (): Bilingual => {
    if (missing.length && skip) {
      const text = fill(strings.aiNotRunMeasuredNotRead, '{reason}', skip.reason);
      return fill(text, '{missing}', joined(missing));
    }
    if (missing.length && hasSource) {
      return fill(strings.notAssessedReason, '{reason}', joined(missing));
    }
    return isShownAbnormal && !skip && hasSource
      ? strings.abnormalNotRetained
      : noAbnormalityText(skip, sources, hasMeasured, cfg);
  };
  return {
    schema: ECHO_REPORT_SCHEMA,
    thresholdsVersion: cfg.version,
    model: family,
    sex,
    sexUnknown: sex === null,
    hasMeasured,
    sections,
    conclusion,
    noAbnormality: !conclusion.length && !skip && hasSource && !missing.length && !isShownAbnormal,
    noAbnormalityText: conclusion.length ? null : silentText(),
    conclusionSources: sources,
    aiSkipped: skip,
    ...(missing.length
      ? { incompleteText: fill(strings.incomplete, '{reason}', joined(missing)) }
      : {}),
    ...(impossible.length ? { impossibleValues: impossible } : {}),
    ...(uncertain.length ? { uncertainValues: uncertain } : {}),
  };
}
