import React from 'react';
import { render } from '@testing-library/react';
import { EchoAlignResult } from '../EchoAlignResult';
import { UnsupportedModelResult } from '../UnsupportedModelResult';
import { PanEchoResult } from '../PanEchoResult';
import { parseEchoAlignResultPayload } from '../echoAlignContract';
import { echoAlignResultFixtures } from '../echoAlignFixtures';
import { parseEchoSrResultPayload } from '../echoSrContract';
import { echoSrResultFixtures } from '../echoSrFixtures';
import { parsePanEchoResultPayload } from '../panEchoContract';
import results from '../panEcho130Fixtures.json';
import parityCases from './__fixtures__/parityCases.json';
import pageWords from './__fixtures__/reportPageWords.json';
import storedReports from './__fixtures__/storedReports.json';
import { ECHO_REPORT_CONFIG } from './echoReport';

// The French the viewer ships; a key it lacks falls back to the English default, as in the app.
const mockDefaults = new Set<string>();
let mockLanguage = 'fr';
jest.mock('react-i18next', () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const french = require('@pacs-ai/extension-core/src/locales/fr/StudyList.json');
  return {
    useTranslation: () => ({
      t: (key: string, options: Record<string, unknown> = {}) => {
        if (mockLanguage !== 'fr') {
          return String(options.defaultValue ?? key);
        }
        if (!french[key]) {
          mockDefaults.add(key);
        }
        return String(french[key] ?? options.defaultValue ?? key).replace(
          /\{\{(\w+)\}\}/g,
          (_match, name) => String(options[name] ?? '')
        );
      },
      i18n: { language: mockLanguage },
    }),
  };
});

beforeEach(() => {
  mockDefaults.clear();
  mockLanguage = 'fr';
});

const srOf = (measured: unknown) => (measured ? parseEchoSrResultPayload(measured) : null);

function showPanEcho(result: unknown, measured: unknown = null) {
  return render(
    <PanEchoResult
      payload={parsePanEchoResultPayload(result)!}
      modelName="PanEcho"
      modelVersion="1.3.0"
      status="completed"
      measured={srOf(measured)}
    />
  ).container;
}

function showEchoAlign(result: unknown, measured: unknown = null) {
  return render(
    <EchoAlignResult
      payload={parseEchoAlignResultPayload(result)!}
      modelName="EchoAlign"
      modelVersion="0.1.8"
      status="completed"
      measured={srOf(measured)}
    />
  ).container;
}

/** Every text of the page, one per element. */
const textsOf = (container: HTMLElement): string[] => {
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
  const texts: string[] = [];
  while (walker.nextNode()) {
    texts.push(String(walker.currentNode.textContent).trim());
  }
  return texts.filter(Boolean);
};

/** Every { en, fr } of the shared configuration whose wordings differ. */
const englishOf = (value: unknown): string[] => {
  if (!value || typeof value !== 'object') {
    return [];
  }
  const { en, fr } = value as Record<string, unknown>;
  return [
    ...(typeof en === 'string' && en !== fr ? [en] : []),
    ...Object.values(value).flatMap(englishOf),
  ];
};

// Class names of the PanEcho heads (models/output_class_mapping.json) and of the EchoAlign
// grades (grades.yaml) shown as rows.
const SIZE = ['Mildly Increased', 'Moderately|Severely Increased', 'Normal'];
const REGURGITATION = ['Mild', 'Moderate|Severe', 'None|Trace'];
const PAN_ECHO_CLASSES: Record<string, string[]> = {
  'Pericardial effusion': ['mild_mod_severe', 'none_trace'],
  'LV size': SIZE,
  'Any level of LV hypertrophy (increased wall thickness)': ['Increased', 'Normal'],
  'Moderate or greater LV hypertrophy (increased wall thickness)': [
    'Moderately|severely increased',
    'Normal or mildly increased',
  ],
  'LV systolic function': [
    'Mildly Decreased',
    'Moderately|Severely Decreased',
    'Normal|Hyperdynamic',
  ],
  'LV wall motion abnormalities': ['None', 'Present'],
  'LV diastolic function': ['Mild|Indeterminate', 'Moderate|Severe', 'Normal'],
  'RV size': SIZE,
  'RV systolic function': ['Decreased', 'Normal'],
  'Left atrial (LA) size': ['Mildly Dilated', 'Moderately|Severely Dilated', 'Normal'],
  'Right atrial (RA) size': ['Dilated', 'Normal'],
  'Bicuspid aortic valve': ['Bicuspid', 'Normal'],
  'Aortic valve regurgitation': REGURGITATION,
  'Elevated LV outflow tract pressure': ['0.0', '1.0'],
  'Mitral valve stenosis': ['Mild|Moderate|Severe', 'None'],
  'Mitral valve regurgitation': REGURGITATION,
  'Tricuspid valve regurgitation': REGURGITATION,
  'Elevated RA pressure': ['0.0', '1.0'],
};
const VALVE_GRADES = ['normal', 'trace', 'mild', 'moderate', 'severe'];
const ECHO_ALIGN_GRADES: Record<string, string[]> = {
  aortic_regurgitation_grade: VALVE_GRADES,
  mitral_regurgitation_grade: VALVE_GRADES,
  tricuspid_regurgitation_grade: VALVE_GRADES,
  la_enlargement_grade: ['normal', 'mild', 'moderate', 'severe'],
  lv_diastolic_dysfunction_grade: ['normal', 'grade_i', 'grade_ii', 'grade_iii'],
  lv_enlargement_grade: [
    'normal',
    'mild_enlargement',
    'moderate_enlargement',
    'severe_enlargement',
  ],
  lv_systolic_dysfunction_grade: [
    'normal',
    'mildly_reduced',
    'moderately_reduced',
    'severely_reduced',
  ],
  lvh_grade: ['normal', 'borderline', 'mild', 'moderate', 'severe'],
  mitral_calcification_grade: ['no_mitral_calcification', 'mac_mild', 'mac_moderate', 'mac_severe'],
  pulmonary_hypertension_grade: ['normal', 'borderline', 'mild', 'moderate', 'severe'],
};
const pretty = (name: string) => name.replace(/\|/g, ' / ').replace(/_/g, ' ');

// Every English text the report knows. Short ones are compared whole ("normal" is in "normales").
const KNOWN_ENGLISH = Array.from(
  new Set([
    ...englishOf(ECHO_REPORT_CONFIG),
    ...Object.values({ ...PAN_ECHO_CLASSES, ...ECHO_ALIGN_GRADES })
      .flat()
      .map(pretty),
    'Model',
    'Processing status',
    'Completed',
    'Measured',
    'Flagged',
    'Not flagged',
  ])
);

function expectFrench(container: HTMLElement) {
  const texts = textsOf(container);
  expect(texts.length).toBeGreaterThan(5);
  for (const english of KNOWN_ENGLISH) {
    expect(texts).not.toContain(english);
    if (english.length > 12) {
      expect(container.textContent).not.toContain(english);
    }
  }
  // English words of the labels, the class names and the SR terms that are not French too.
  expect(texts.join('\n')).not.toMatch(
    /\b(the|and|with|of|or|size|ventricle|atrium|aortic|mitral valve|velocity|peak|mean|severely|moderately|mildly|increased|decreased|dilated|present|measured|threshold|likely|biplane|wave|flow|diastolic|systolic)\b/i
  );
  // A decimal comma; "2.1" may only be in the reference of a paper or a version.
  const numbers = texts.filter(text => !/arXiv|^\d+\.\d+\.\d+$/.test(text)).join('\n');
  expect(numbers).not.toMatch(/\d\.\d/);
  expect([...mockDefaults]).toEqual([]);
}

describe('structured echo report in French', () => {
  test('the PanEcho 1.3.0 result', () => {
    const container = showPanEcho(results.completed);
    expectFrench(container);
    const text = container.textContent;
    expect(text).toContain('État du traitement');
    expect(text).toContain('Terminé');
    expect(text).toContain('Taille du VDModérément / sévèrement augmentée');
    expect(text).toContain("Fraction d'éjection VG47,3 %± 9,7 %");
  });

  test.each(['skippedTee', 'skippedNoStandardViews', 'skippedNoClips', 'failed'] as const)(
    'the PanEcho 1.3.0 result %s, alone and with measured values',
    name => {
      expectFrench(showPanEcho(results[name]));
      expectFrench(showPanEcho(results[name], echoSrResultFixtures.severeGe));
    }
  );

  test('every class PanEcho can call', () => {
    for (const [key, classes] of Object.entries(PAN_ECHO_CLASSES)) {
      for (const called of classes) {
        expectFrench(
          showPanEcho({ diagnosis: JSON.stringify({ [key]: called }), predictions: {} })
        );
      }
    }
  });

  test('the class lists above are those of the report', () => {
    const rules = ECHO_REPORT_CONFIG.aiRules;
    for (const rule of rules.PanEcho.filter((r: { kind: string }) => r.kind === 'multiclass')) {
      expect(PAN_ECHO_CLASSES[rule.key]).toEqual(rule.classes);
    }
    for (const rule of rules.PanEcho.filter((r: { kind: string }) => r.kind === 'binary')) {
      expect(PAN_ECHO_CLASSES[rule.key]).toContain(rule.positiveLabel);
    }
    for (const rule of rules.EchoAlign.filter((r: { kind: string }) => r.kind === 'ordinal')) {
      expect(ECHO_ALIGN_GRADES[rule.key]).toEqual(
        expect.arrayContaining(Object.keys(rule.positive))
      );
    }
  });

  test('every grade EchoAlign can call', () => {
    const rules = ECHO_REPORT_CONFIG.aiRules.EchoAlign;
    for (const [key, grades] of Object.entries(ECHO_ALIGN_GRADES)) {
      const probabilities = Object.fromEntries(grades.map(grade => [grade, 1 / grades.length]));
      const percentages = rules.find((r: { key: string }) => r.key === key)?.percentages ?? {};
      for (const grade of grades) {
        const head = { type: 'ordinal', grade, probabilities };
        const container = showEchoAlign({ predictions: { allHeads: { [key]: head } } });
        expectFrench(container);
        const conclusion = container.querySelector('[data-testid="echo-report-conclusion"]');
        if (percentages[grade]) {
          expect(conclusion?.textContent).toContain(`(estimation IA, P(${percentages[grade].fr}) `);
        } else {
          expect(conclusion?.textContent).not.toContain('P(');
        }
      }
    }
  });

  test('an EchoAlign result with measured values', () => {
    expectFrench(showEchoAlign(echoAlignResultFixtures.severeAs, echoSrResultFixtures.severeGe));
  });

  test('measured values, their methods and the basis of the AS grade', () => {
    for (const { measured } of parityCases as { measured: unknown }[]) {
      if (srOf(measured)) {
        expectFrench(showPanEcho(results.completed, measured));
      }
    }
    const container = showPanEcho(results.completed, echoSrResultFixtures.discordant);
    expectFrench(container);
    expect(container.textContent).toContain('Gradient moyen aortique 39 mmHg');
    expect(container.textContent).toContain('SVA 0,70 cm² < 1,0 cm²');
    expect(showPanEcho(results.completed, echoSrResultFixtures.severeGe).textContent).toContain(
      'Valve aortique : vitesse maximale (flux antérograde, Doppler continu)4,31 m/s'
    );
  });

  test('a measurement unknown here keeps the name the echo machine gave it', () => {
    const container = showPanEcho(results.completed, {
      ...echoSrResultFixtures.severeGe,
      measurements: [
        {
          site: 'Aortic Valve',
          measurement: 'Vendor Index',
          mode: 'Doppler Pulsed',
          value: 1.5,
          unit: '',
        },
      ],
    });
    expect(container.textContent).toContain('Vendor Index (Doppler pulsé)1,5');
  });
});

/** The row of an AI output, its label then its value. */
const rowOf = (container: HTMLElement, label: string) =>
  Array.from(container.querySelectorAll('[data-testid="echo-report-ai-row"]')).find(
    row => row.querySelector('dt')?.textContent === label
  )?.textContent;

const panEchoCalls = (key: string, called: string, binaryProbabilities = {}) =>
  showPanEcho({
    diagnosis: JSON.stringify({ [key]: called }),
    predictions: {},
    binaryProbabilities,
  });

// What the models' own report pages say for each class: `_words` of html_parser.py (pacs-ai-backend
// 0e3df0f1) for each class of the lists above.
type PageWords = Record<string, Record<string, { en: string; fr: string }>>;
const PAGE_WORDS: Record<'PanEcho' | 'EchoAlign', PageWords> = pageWords;

// "none trace", "grade_i", "1.0": a class as the model writes it, not a word for the reader.
const isRawToken = (text: string) =>
  /^\p{Ll}/u.test(text) || /_/.test(text) || /^[\d.]+$/.test(text);

describe.each(['en', 'fr'] as const)('every class is shown in words (%s)', lang => {
  beforeEach(() => {
    mockLanguage = lang;
  });

  /** The value of the only row of the report, without its probability. */
  const shownValue = (container: HTMLElement) => {
    const rows = container.querySelectorAll('[data-testid="echo-report-ai-row"]');
    expect(rows).toHaveLength(1);
    return rows[0].querySelector('dd')!.firstChild!.textContent!;
  };
  const showHead = (key: string, head: Record<string, unknown>) =>
    showEchoAlign({ predictions: { allHeads: { [key]: head } } });
  /** The outputs shown as a class: the others have a unit, be it empty. */
  const classOutputs = (model: 'PanEcho' | 'EchoAlign'): string[] =>
    ECHO_REPORT_CONFIG.aiDisplay[model]
      .filter((spec: { unit?: string }) => spec.unit === undefined)
      .map((spec: { key: string }) => spec.key);

  test('PanEcho, as on its report page', () => {
    expect(Object.keys(PAGE_WORDS.PanEcho).sort()).toEqual(classOutputs('PanEcho').sort());
    for (const [key, classes] of Object.entries(PAN_ECHO_CLASSES)) {
      expect(Object.keys(PAGE_WORDS.PanEcho[key])).toEqual(classes);
      for (const called of classes) {
        const shown = shownValue(panEchoCalls(key, called));
        expect([key, called, shown]).toEqual([key, called, PAGE_WORDS.PanEcho[key][called][lang]]);
        expect([key, shown, isRawToken(shown)]).toEqual([key, shown, false]);
      }
    }
  });

  test('EchoAlign, as on its report page', () => {
    expect(Object.keys(PAGE_WORDS.EchoAlign).sort()).toEqual(Object.keys(ECHO_ALIGN_GRADES).sort());
    for (const key of classOutputs('EchoAlign')) {
      const grades = ECHO_ALIGN_GRADES[key];
      if (!grades) {
        // A yes/no output.
        const words = { true: ['Flagged', 'Signalé'], false: ['Not flagged', 'Non signalé'] };
        for (const called of [true, false]) {
          const head = { type: 'classification', called, probability: 0.5, threshold: 0.5 };
          expect([key, shownValue(showHead(key, head))]).toEqual([
            key,
            words[`${called}`][lang === 'en' ? 0 : 1],
          ]);
        }
        continue;
      }
      expect(Object.keys(PAGE_WORDS.EchoAlign[key])).toEqual(grades);
      for (const grade of grades) {
        const shown = shownValue(showHead(key, { type: 'ordinal', grade }));
        expect([key, grade, shown]).toEqual([key, grade, PAGE_WORDS.EchoAlign[key][grade][lang]]);
        expect([key, shown, isRawToken(shown)]).toEqual([key, shown, false]);
      }
    }
  });

  test.each([
    ['moderate', 'Moderate', 'Modérée'],
    ['severe', 'Severe', 'Sévère'],
  ])('the highlighted grade of the stenosis screening (%s)', (grade, en, fr) => {
    const container = showHead('aortic_stenosis_grade', {
      type: 'ordinal',
      grade,
      probabilities: { normal: 0.1, mild: 0.1, moderate: 0.4, severe: 0.4 },
    });
    expect(container.querySelector('[data-testid="echo-report-as-ai-grade"] dd')?.textContent).toBe(
      lang === 'en' ? en : fr
    );
  });
});

test('the classes of the reports that the engine stored are all in the lists above', () => {
  const known = new Map<string, string[]>(
    Object.entries({ ...PAN_ECHO_CLASSES, ...ECHO_ALIGN_GRADES }).map(([key, classes]) => [
      key,
      classes.map(pretty),
    ])
  );
  type Row = { key: string; display: string; value?: number | null };
  const rowsIn = (value: unknown): Row[] => {
    if (!value || typeof value !== 'object') {
      return [];
    }
    const { ai } = value as { ai?: unknown };
    return [...(Array.isArray(ai) ? (ai as Row[]) : []), ...Object.values(value).flatMap(rowsIn)];
  };
  const rows = rowsIn(storedReports).filter(row => typeof row.value !== 'number');
  expect(rows.length).toBeGreaterThan(100);
  const unknown = rows.filter(
    ({ key, display }) => !(known.get(key) ?? ['called', 'not called']).includes(display)
  );
  expect(unknown.map(({ key, display }) => `${key}: ${display}`)).toEqual([]);
});

describe('the wording keeps the meaning', () => {
  test('a valve that is not bicuspid is not called a normal bicuspid valve', () => {
    const key = 'Bicuspid aortic valve';
    const french = 'Valve aortique bicuspide';
    expect(rowOf(panEchoCalls(key, 'Normal'), french)).toBe(`${french}Non détectée`);
    expect(rowOf(panEchoCalls(key, 'Bicuspid'), french)).toBe(`${french}Bicuspide`);
    mockLanguage = 'en';
    expect(rowOf(panEchoCalls(key, 'Normal'), key)).toBe(`${key}Not detected`);
  });

  test('a bicuspid valve over the MHI cut-off is flagged, though PanEcho names it Normal', () => {
    // P(bicuspid) 7 %, cut-off 2.2 %: the conclusion lists it.
    const french = rowOf(showPanEcho(results.completed), 'Valve aortique bicuspide');
    expect(french).toMatch(/^Valve aortique bicuspideSignalé/);
    mockLanguage = 'en';
    expect(rowOf(showPanEcho(results.completed), 'Bicuspid aortic valve')).toMatch(
      /^Bicuspid aortic valveFlagged/
    );
  });

  test.each([
    ['aortic_regurgitation_grade', 'Insuffisance aortique', 'Aortic valve regurgitation'],
    ['mitral_regurgitation_grade', 'Insuffisance mitrale', 'Mitral valve regurgitation'],
    ['tricuspid_regurgitation_grade', 'Insuffisance tricuspide', 'Tricuspid valve regurgitation'],
    ['pulmonary_hypertension_grade', 'Hypertension pulmonaire', 'Pulmonary hypertension'],
    ['lvh_grade', 'Hypertrophie VG', 'LV hypertrophy'],
  ])('%s normal says there is none', (key, french, english) => {
    const result = { predictions: { allHeads: { [key]: { type: 'ordinal', grade: 'normal' } } } };
    expect(rowOf(showEchoAlign(result), french)).toBe(`${french}Aucune`);
    mockLanguage = 'en';
    expect(rowOf(showEchoAlign(result), english)).toBe(`${english}None`);
  });

  test('no hypertrophy: the wall thickness is what is normal', () => {
    const key = 'Any level of LV hypertrophy (increased wall thickness)';
    expect(rowOf(panEchoCalls(key, 'Normal'), 'Hypertrophie VG')).toBe(
      'Hypertrophie VGÉpaisseur normale'
    );
    mockLanguage = 'en';
    expect(rowOf(panEchoCalls(key, 'Normal'), 'LV hypertrophy')).toBe(
      'LV hypertrophyNormal wall thickness'
    );
  });

  test('an indeterminate diastolic function is not called a dysfunction', () => {
    expect(
      rowOf(panEchoCalls('LV diastolic function', 'Mild|Indeterminate'), 'Fonction diastolique VG')
    ).toBe('Fonction diastolique VGDysfonction légère ou fonction indéterminée');
  });

  test.each([
    [40, 'modérée'],
    [70, 'sévère'],
  ])(
    'a pulmonic gradient of %d mmHg is in the range of a stenosis, not a stenosis',
    (value, grade) => {
      const container = showPanEcho(results.completed, {
        ...echoSrResultFixtures.severeGe,
        measurements: [
          {
            site: 'Pulmonic Valve',
            measurement: 'Peak Gradient',
            mode: 'Doppler Continuous Wave',
            value,
            unit: 'mmHg',
          },
        ],
      });
      expect(container.textContent).toContain(`(valeurs de sténose ${grade})`);
    }
  );

  test('the right ventricular basal diameter, with the suffix some machines add', () => {
    const container = showPanEcho(results.completed, {
      ...echoSrResultFixtures.severeGe,
      measurements: [
        {
          site: 'Right Ventricle',
          measurement: 'Right Ventricular Base Minor Axis Diameter',
          mode: '2D mode',
          value: 4.3,
          unit: 'cm',
        },
      ],
    });
    expect(container.textContent).toContain('Diamètre basal VD (mode 2D)4,30 cm');
  });

  test('an aortic stenosis score under 1 % is not shown as 0 %', () => {
    const container = showEchoAlign({
      predictions: {
        allHeads: {
          transaortic_peak_velocity: { type: 'regression', value: 1.2, unit: 'm/s' },
          aortic_stenosis_classification: {
            type: 'classification',
            probability: 0.004,
            threshold: 0.003,
            called: true,
          },
        },
      },
    });
    expect(
      container.querySelector('[data-testid="echo-report-as-moderate-or-severe"] dd')?.textContent
    ).toBe('<1 % (Signalé, seuil <1 %)');
  });

  test.each(['version', 'payload'] as const)('a result without a template (%s)', reason => {
    render(
      <UnsupportedModelResult
        modelName="PanEcho"
        modelVersion="1.0.3"
        payload={{ a: 1 }}
        reason={reason}
      />
    );
    expect([...mockDefaults].filter(key => key.startsWith('ProcessingEcho'))).toEqual([]);
  });
});
