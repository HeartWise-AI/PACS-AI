import { buildConclusion, buildReport, conclusionLines, gradeValue, routeSrMeasurement, ECHO_REPORT_CONFIG } from './echoReport';
import type { AiFinding, MeasuredFinding } from './echoReport';

describe('SR routing by Finding Site', () => {
  test.each([
    [{ site: 'Tricuspid Valve', measurement: 'Tricuspid Annular Plane Systolic Excursion (TAPSE)' }, 'rv'],
    [{ site: 'Tricuspid Valve', measurement: 'Peak Gradient' }, 'tv'],
    [{ site: 'Mitral Valve', measurement: 'Mitral Valve E-Wave Peak Velocity' }, 'lv'],
    [{ site: 'Mitral Valve', measurement: 'Mitral Valve A-Wave Peak Velocity' }, 'lv'],
    [{ site: 'Mitral Valve', measurement: 'Mitral Valve E to A Ratio' }, 'lv'],
    [{ site: 'Mitral Valve', measurement: 'E Velocity to Average Annulus E Velocity' }, 'lv'],
    [{ site: 'Mitral Valve', measurement: 'Mean Gradient' }, 'mv'],
    [{ site: 'Medial Mitral Annulus', measurement: 'Peak Tissue Velocity' }, 'lv'],
    [{ site: 'Left Ventricle Outflow Tract', measurement: 'Peak Velocity' }, 'lv'],
    [{ site: 'left ventricle basal anterior segment', measurement: 'Peak Systolic Strain' }, 'lv'],
    [{ site: 'Right Ventricle', measurement: 'Peak Tissue Velocity' }, 'rv'],
    [{ site: 'Left Atrium', measurement: 'Left Atrium Systolic Volume' }, 'atria'],
    [{ site: 'Vena Cava', measurement: 'Inferior Vena Cava Diameter' }, 'atria'],
    [{ site: 'Aortic Valve', measurement: 'Peak Velocity' }, 'av'],
    [{ site: 'Pulmonic Valve', measurement: 'Peak Gradient' }, 'pv'],
    [{ site: 'Aorta', measurement: 'Ascending Aortic Diameter' }, 'aorta'],
    [{ site: 'Descending Aorta', measurement: 'Peak Velocity' }, 'aorta'],
    [{ site: 'Unspecified', measurement: 'LV Wall Motion Score Index' }, 'lv'],
    [{ site: 'Vena Contracta', measurement: 'Diameter' }, 'other'],
    [{ site: 'Patient', measurement: 'Body Surface Area' }, null],
    [{ site: 'Unspecified', measurement: 'Subject Age' }, null],
  ])('%j -> %s', (entry, section) => {
    expect(routeSrMeasurement(entry)).toBe(section);
  });
});

describe('grading', () => {
  const lvh = ECHO_REPORT_CONFIG.measuredRules.find((r: { id: string }) => r.id === 'lvh');
  test('sex-specific cut-offs, male when unknown, compared as displayed', () => {
    expect(gradeValue(lvh, 0.96, 'female', 1)).toBe(1); // 1.0 > 0.9
    expect(gradeValue(lvh, 0.96, 'male', 1)).toBe(0);
    expect(gradeValue(lvh, 0.96, null, 1)).toBe(0);
    expect(gradeValue(lvh, 1.04, 'male', 1)).toBe(0); // shown 1.0
    expect(gradeValue(lvh, 1.45, 'male', 1)).toBe(2);
  });
});

function measured(partial: Partial<MeasuredFinding>): MeasuredFinding {
  return {
    ruleId: 'x', concept: 'lvSystolic', structure: 'lv', positive: false, level: 0, label: null,
    values: { en: 'LVEF 60 %', fr: 'FEVG 60 %' }, ...partial,
  };
}
function ai(partial: Partial<AiFinding>): AiFinding {
  return { key: 'k', kind: 'multiclass', concept: 'lvSystolic', structure: 'lv', positive: false, text: null, ...partial };
}

describe('conclusion', () => {
  test('only positives, grouped by structure in echo order, measured before AI', () => {
    const { items } = buildConclusion(
      [
        measured({ concept: 'as', structure: 'av', positive: true, level: 3, label: { en: 'Severe aortic stenosis', fr: 'SA sévère' }, values: { en: 'Vmax 4.81 m/s', fr: 'Vmax 4,81 m/s' } }),
        measured({ concept: 'lvSystolic', structure: 'lv', positive: false }),
        measured({ concept: 'lvh', structure: 'lv', positive: true, level: 1, label: { en: 'Mild LV hypertrophy (wall thickness)', fr: 'HVG légère' }, values: { en: 'IVSd 1.2 cm', fr: 'SIVd 1,2 cm' } }),
      ],
      [
        ai({ concept: 'mr', structure: 'mv', positive: true, text: { en: 'Moderate or severe mitral regurgitation', fr: 'IM' }, probability: 0.55 }),
        ai({ concept: 'wma', structure: 'lv', positive: true, text: { en: 'Regional wall motion abnormality', fr: 'ACS' }, probability: 0.6 }),
        ai({ concept: 'tr', structure: 'tv', positive: false }),
      ]
    );
    expect(items.map(i => i.line.en)).toEqual([
      'Left ventricle — Mild LV hypertrophy (wall thickness) (measured: IVSd 1.2 cm)',
      'Left ventricle — Regional wall motion abnormality (AI estimate, 60 %)',
      'Aortic valve — Severe aortic stenosis (measured: Vmax 4.81 m/s)',
      'Mitral valve — Moderate or severe mitral regurgitation (AI estimate, 55 %)',
    ]);
  });

  test('measured wins over AI: AI-negative is noted as discordant; measured-normal AI-positive becomes a section note', () => {
    const { items, notes } = buildConclusion(
      [
        measured({ concept: 'lvSystolic', structure: 'lv', positive: true, level: 2, label: { en: 'Moderately reduced LVEF', fr: 'FEVG modérément réduite' }, values: { en: 'LVEF 35 %', fr: 'FEVG 35 %' } }),
        measured({ concept: 'laSize', structure: 'la', positive: false, values: { en: 'LAVI 25 mL/m²', fr: 'VOGi 25 mL/m²' } }),
      ],
      [
        ai({ concept: 'lvSystolic', positive: false }),
        ai({ concept: 'laSize', structure: 'la', positive: true, text: { en: 'Moderate or severe LA enlargement', fr: 'OG' }, probability: 0.9 }),
      ]
    );
    expect(items).toHaveLength(1);
    expect(items[0].line.en).toBe(
      'Left ventricle — Moderately reduced LVEF (measured: LVEF 35 %) (discordant: not flagged by the AI estimate)'
    );
    expect(items[0].discordant).toBe(true);
    expect(notes).toHaveLength(1);
    expect(notes[0].section).toBe('atria');
    expect(notes[0].text.en).toContain('measured values are normal (LAVI 25 mL/m²)');
  });

  test('no positive finding gives the no-abnormality line', () => {
    const report = buildReport('PanEcho', { diagnosis: JSON.stringify({ 'LV size': 'Normal' }), predictions: { 'LV size': [0.01, 0.01, 0.98] } });
    expect(report.noAbnormality).toBe(true);
    expect(conclusionLines(report, 'en')).toEqual(['No significant abnormality detected (AI only)']);
    expect(conclusionLines(report, 'fr')).toEqual(['Aucune anomalie significative détectée (IA seule)']);
  });
});

describe('the percentage of a conclusion line', () => {
  type Rule = {
    key: string;
    kind: string;
    classes: string[];
    positive: Record<string, { en: string }>;
    positiveIndex: number;
    positiveLabel: string;
    text: { en: string };
    alsoNamed?: Record<string, { class: string; en: string }>;
    percentages: Record<string, { sumOf: string[]; en: string; fr: string }>;
  };
  const rules = ECHO_REPORT_CONFIG.aiRules as Record<'PanEcho' | 'EchoAlign', Rule[]>;
  const probabilities = [0.21, 0.34, 0.45];
  const lineOf = (model: string, result: unknown) => conclusionLines(buildReport(model, result))[0];

  test.each(
    rules.PanEcho.filter(rule => rule.kind === 'multiclass').flatMap(rule =>
      Object.entries(rule.positive).map(([called, text]) => [text.en, rule, called] as const)
    )
  )('PanEcho: %s', (text, rule, called) => {
    const line = lineOf('PanEcho', {
      diagnosis: JSON.stringify({ [rule.key]: called }),
      predictions: { [rule.key]: probabilities },
    });
    const percentOf = (name: string) =>
      Math.round(probabilities[rule.classes.indexOf(name)] * 100);
    const also = rule.alsoNamed?.[called];
    const worse = also ? `; ${also.en}: ${percentOf(also.class)} %` : '';
    expect(line).toContain(`${text} (AI estimate, ${percentOf(called)} %${worse})`);
  });

  test.each(
    rules.PanEcho.filter(rule => rule.kind === 'binary').map(rule => [rule.text.en, rule] as const)
  )('PanEcho: %s', (text, rule) => {
    const line = lineOf('PanEcho', {
      diagnosis: JSON.stringify({ [rule.key]: rule.positiveLabel }),
      predictions: {},
      // Always of the class at index 1.
      binaryProbabilities: { [rule.key]: rule.positiveIndex === 1 ? 0.62 : 0.38 },
    });
    expect(line).toContain(`${text} (AI estimate, 62 %`);
  });

  // EchoAlign: 20 % mild (or grade I), 10 % moderate, 40 % severe. The line names what it sums.
  const NAMED: Record<string, [string, string, number]> = {
    mild: ['mild, moderate or severe', 'légère, modérée ou sévère', 70],
    moderate: ['moderate or severe', 'modérée ou sévère', 50],
    severe: ['moderate or severe', 'modérée ou sévère', 50],
    mildly_reduced: [
      'mildly, moderately or severely reduced',
      'légèrement, modérément ou sévèrement réduite',
      70,
    ],
    moderately_reduced: [
      'moderately or severely reduced',
      'modérément ou sévèrement réduite',
      50,
    ],
    severely_reduced: ['moderately or severely reduced', 'modérément ou sévèrement réduite', 50],
    grade_ii: ['grade II or III', 'grade II ou III', 50],
    grade_iii: ['grade II or III', 'grade II ou III', 50],
  };
  const ordinal = rules.EchoAlign.filter(rule => rule.kind === 'ordinal');
  const graded = (key: string, grade: string, probabilities: Record<string, number | null>) =>
    buildReport('EchoAlign', {
      predictions: { allHeads: { [key]: { type: 'ordinal', grade, probabilities } } },
    }).conclusion[0];

  test.each(
    ordinal.flatMap(rule =>
      Object.entries(rule.positive).map(([grade, text]) => [text.en, rule, grade] as const)
    )
  )('EchoAlign: %s', (text, rule, grade) => {
    const grades = Object.keys(rule.positive);
    const probabilities = Object.fromEntries(
      grades.map((g, i) => [g, [0.2, 0.1, 0.4][i + 3 - grades.length]])
    );
    const item = graded(rule.key, grade, { normal: 0.3, ...probabilities });
    const [en, fr, percent] = NAMED[grade.replace('_enlargement', '')];
    expect(item.text.en).toBe(`${text} (AI estimate, P(${en}) ${percent} %)`);
    expect(item.text.fr).toContain(` (estimation IA, P(${fr}) ${percent} %)`);
    expect(item.probability).toBeCloseTo(percent / 100);
    expect(rule.percentages[grade].sumOf).toContain(grade);
  });

  test.each([[{}], [{ moderate: 0.1 }], [{ moderate: 0.1, severe: null }]])(
    'EchoAlign: a sum that misses a grade is not shown: %j',
    probabilities => {
      expect(graded('la_enlargement_grade', 'moderate', probabilities).text.en).toBe(
        'Moderate LA enlargement (AI estimate)'
      );
    }
  );

  /** The moderate LA line with other `percentages` in the thresholds file (undefined: none). */
  const moderateLa = (percentages: unknown) => {
    const cfg = JSON.parse(JSON.stringify(ECHO_REPORT_CONFIG));
    cfg.aiRules.EchoAlign.find((r: Rule) => r.key === 'la_enlargement_grade').percentages =
      percentages;
    const probabilities = { normal: 0.3, mild: 0.2, moderate: 0.1, severe: 0.4 };
    const heads = { la_enlargement_grade: { type: 'ordinal', grade: 'moderate', probabilities } };
    const result = { predictions: { allHeads: heads } };
    return buildReport('EchoAlign', result, null, null, cfg).conclusion[0].text;
  };
  const label = { en: 'moderate or severe', fr: 'modérée ou sévère' };

  test.each([
    ['a thresholds file without sums', undefined],
    ['no sum for the grade', {}],
    ['an empty sum', { moderate: { ...label, sumOf: [] } }],
    ['a label without its sum', { moderate: label }],
    ['a sum without its label', { moderate: { sumOf: ['moderate', 'severe'] } }],
  ])('EchoAlign: no percentage with %s', (_name, percentages) => {
    expect(moderateLa(percentages)).toEqual({
      en: 'Moderate LA enlargement (AI estimate)',
      fr: 'Dilatation OG modérée (estimation IA)',
    });
  });

  test('EchoAlign: the sum and its name are an edit of the thresholds file', () => {
    const sumOf = ['mild', 'moderate', 'severe'];
    expect(
      moderateLa({
        moderate: { sumOf, en: 'mild, moderate or severe', fr: 'légère, modérée ou sévère' },
      })
    ).toEqual({
      en: 'Moderate LA enlargement (AI estimate, P(mild, moderate or severe) 70 %)',
      fr: 'Dilatation OG modérée (estimation IA, P(légère, modérée ou sévère) 70 %)',
    });
  });
});

import roundingCases from './__fixtures__/roundingCases.json';
import { formatNumber } from './echoReport';

describe('Python rounding semantics', () => {
  test('formatNumber matches Python f"{v:.{d}f}" (exact ties to even, near-ties by the exact binary value)', () => {
    for (const [value, digits, expected] of roundingCases as [number, number, string][]) {
      expect([value, digits, formatNumber(value, digits)]).toEqual([value, digits, expected]);
    }
  });

  test('1.05 cm septum in a man is mild LVH, as in Python (round(1.05, 1) == 1.1)', () => {
    const lvh = ECHO_REPORT_CONFIG.measuredRules.find((r: { id: string }) => r.id === 'lvh');
    expect(gradeValue(lvh, 1.05, 'male', 1)).toBe(1);
  });
});
