// The conclusion of the PanEcho and EchoAlign drawers names only the sources it rests on, for the
// results of every release. __fixtures__/storedReports.json holds what PanEcho 1.3.0 / 1.3.1 and
// EchoAlign 0.1.10 / 0.1.11 store, for invented outputs and
// invented measurements (no patient). Its PanEcho 1.3.3 / EchoAlign 0.1.13 results: currentReport.test.tsx.
import React from 'react';
import { render } from '@testing-library/react';
import { EchoAlignResult } from '../EchoAlignResult';
import { buildPanEchoReport, PanEchoResult } from '../PanEchoResult';
import {
  ECHO_SR_NOT_READ,
  parseEchoSrResultPayload,
  type EchoSrResultPayload,
} from '../echoSrContract';
import { parsePanEchoResultPayload } from '../panEchoContract';
import { resolveModelResultRenderer } from '../modelResultRendererRegistry';
import { CONCLUSION_NOTICES, conclusionLines } from './echoReport';
import fixtures from './__fixtures__/storedReports.json';

let mockLanguage = 'en-US';
jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options: Record<string, unknown> = {}) =>
      String(
        (mockLanguage === 'fr'
          ? jest.requireActual('@pacs-ai/extension-core/src/locales/fr/StudyList.json')[key]
          : null) ??
          options.defaultValue ??
          ''
      ).replace(/\{\{(\w+)\}\}/g, (_m, name) => String(options[name] ?? '')),
    i18n: { language: mockLanguage },
  }),
}));

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- stored JSON
type Json = Record<string, any>;
const deployed = window as unknown as { config?: Json };
const { config } = deployed;
beforeEach(() => {
  deployed.config = {};
});
afterAll(() => {
  deployed.config = config;
});
const stored = fixtures as unknown as Record<string, Json>;

const BOTH = [
  'No significant abnormality detected (measured + AI)',
  'Aucune anomalie significative détectée (mesures + IA)',
];
const MEASURED_ONLY = [
  'No significant abnormality detected (measured)',
  'Aucune anomalie significative détectée (mesures)',
];
const AI_ONLY = [
  'No significant abnormality detected (AI only)',
  'Aucune anomalie significative détectée (IA seule)',
];
const NOT_ASSESSED = [
  'Not assessed: this report could not interpret any result',
  "Non évalué : ce rapport n'a pu interpréter aucun résultat",
];
const SEE_THE_SECTIONS = [
  'Abnormal AI estimate(s) shown in the sections but not listed here: see the highlighted lines and any section notes',
  'Estimation(s) IA anormale(s) présentée(s) dans les sections mais non reprise(s) ici : voir les lignes surlignées et les éventuelles notes des sections',
];
const WALL_MOTION = [
  'Left ventricle — Regional wall motion abnormality (AI estimate)',
  'Ventricule gauche — Anomalie de la cinétique segmentaire (estimation IA)',
];
const RV_DYSFUNCTION = [
  'Right ventricle — RV systolic dysfunction (AI estimate, 90 %, threshold 10 %)',
  'Ventricule droit — Dysfonction systolique VD (estimation IA, 90 %, seuil 10 %)',
];

const sr = (summary: Json, measurements: Json[]) =>
  ({
    schema: 'echo-sr-measurements/1',
    summary,
    measurements,
    asGrading: null,
  }) as unknown as EchoSrResultPayload;
const tapse = (value: number) =>
  sr({ tapse: { value, unit: 'cm' } }, [
    {
      site: 'Tricuspid Valve',
      measurement: 'Tricuspid Annular Plane Systolic Excursion (TAPSE)',
      value,
      unit: 'cm',
    },
  ]);
const EMPTY_SR = sr({}, []);
// Shown in its section; no cut-off, so it says nothing about an abnormality.
const LVOT_DIAMETER = sr({}, [
  {
    site: 'Left Ventricle Outflow Tract',
    measurement: 'Cardiovascular Orifice Diameter',
    value: 2.1,
    unit: 'cm',
  },
]);

function show(name: string, result: Json, measured: EchoSrResultPayload | null, language: string) {
  mockLanguage = language;
  const [modelName, modelVersion] = name.split(':')[0].split(' ');
  const resolved = resolveModelResultRenderer({ modelName, modelVersion, result });
  const shared = { modelName, modelVersion, status: 'completed', measured } as const;
  if (resolved.kind !== 'panecho' && resolved.kind !== 'echoalign') {
    throw new Error(`rendered as ${resolved.kind}`);
  }
  return render(
    resolved.kind === 'panecho' ? (
      <PanEchoResult
        payload={resolved.payload}
        {...shared}
      />
    ) : (
      <EchoAlignResult
        payload={resolved.payload}
        {...shared}
      />
    )
  ).container;
}

const conclusion = (container: HTMLElement) =>
  Array.from(
    container.querySelectorAll(
      '[data-testid="echo-report-no-abnormality"], [data-testid="echo-report-not-assessed"], [data-testid="echo-report-sex-finding"], [data-testid="echo-report-conclusion-item"], [data-testid="echo-report-ai-flagged-item"], [data-testid="echo-report-incomplete"]'
    )
  ).map(element => element.textContent);

/** The conclusion lines in English and in French. */
function lines(name: string, measured: EchoSrResultPayload | null = null, result = stored[name]) {
  return ['en-US', 'fr'].map(language => conclusion(show(name, result, measured, language)));
}
const oneLine = ([en, fr]: string[]) => [[en], [fr]];

const AI_UNREADABLE = [
  'Some AI results could not be read: this conclusion may be incomplete.',
  "Certains résultats de l'IA n'ont pas pu être lus : cette conclusion peut être incomplète.",
];
const STORED_UNREADABLE = [
  'Some stored findings could not be read: this conclusion may be incomplete.',
  "Certains résultats enregistrés n'ont pas pu être lus : cette conclusion peut être incomplète.",
];
const FLAGGED_INCOMPLETE = [
  'Some AI results could not be read: what the AI flagged may be incomplete here.',
  "Des résultats de l'IA n'ont pas pu être lus : la liste de ce que l'IA a signalé peut être incomplète.",
];
const REASSURING = /No significant abnormality|Aucune anomalie significative/;
const WALL_MOTION_ITEM = stored['PanEcho 1.3.1: AI finding, no measurement'].structuredReport
  .conclusion[0] as Json;

/** Why the conclusion may be incomplete, in English and in French. */
function notices(name: string, result: Json, measured: EchoSrResultPayload | null = null) {
  return ['en-US', 'fr'].map(language =>
    Array.from(
      show(name, result, measured, language).querySelectorAll(
        '[data-testid="echo-report-ai-flagged-incomplete"], [data-testid="echo-report-ai-unreadable"], [data-testid="echo-report-stored-unreadable"], [data-testid="echo-report-sex-needed"]'
      )
    ).map(element => element.textContent)
  );
}

describe('results stored by PanEcho 1.3.1 and EchoAlign 0.1.11', () => {
  test.each([
    ['PanEcho 1.3.1: normal, no measurement', AI_ONLY],
    ['PanEcho 1.3.1: normal, measured values', BOTH],
    ['PanEcho 1.3.1: measured values only', MEASURED_ONLY],
    ['PanEcho 1.3.1: AI finding, no measurement', WALL_MOTION],
    ['PanEcho 1.3.1: nothing assessed', NOT_ASSESSED],
    ['PanEcho 1.3.1: report failed, nothing flagged', NOT_ASSESSED],
    ['EchoAlign 0.1.11: normal, no measurement', AI_ONLY],
  ])('%s', (name, expected) => {
    expect(lines(name)).toEqual(oneLine(expected));
  });

  test.each([
    ['PanEcho 1.3.1: report failed, AI finding', WALL_MOTION],
    ['EchoAlign 0.1.11: report failed, AI finding', RV_DYSFUNCTION],
  ])('%s: not assessed, and the finding', (name, finding) => {
    const expected = NOT_ASSESSED.map((text, i) => [text, finding[i]]);
    expect(lines(name)).toEqual(expected);
    // Normal measured values do not take the place of a report that failed.
    expect(lines(name, tapse(2.2))).toEqual(expected);
  });

  test('a flagged finding that the viewer cannot build itself is listed as the model stored it', () => {
    const name = 'PanEcho 1.3.1: report failed, nothing flagged';
    const LINE = {
      en: 'Right ventricle — rv dysfunction',
      fr: 'Ventricule droit — dysfonction VD',
    };
    const result = {
      ...stored[name],
      reportNotAssessed: {
        ...stored[name].reportNotAssessed,
        aiFlagged: [LINE, { en: 1 }, null],
        complete: false,
      },
    };
    expect(lines(name, null, result)).toEqual([
      [NOT_ASSESSED[0], LINE.en],
      [NOT_ASSESSED[1], LINE.fr],
    ]);
    const incomplete = '[data-testid="echo-report-ai-flagged-incomplete"]';
    expect(show(name, result, null, 'en-US').querySelector(incomplete)?.textContent).toBe(
      'Some AI results could not be read: what the AI flagged may be incomplete here.'
    );
    expect(show(name, result, null, 'fr').querySelector(incomplete)?.textContent).toBe(
      "Des résultats de l'IA n'ont pas pu être lus : la liste de ce que l'IA a signalé peut être incomplète."
    );
  });

  test('a measured finding of a report that failed is listed with it', () => {
    const [en, fr] = lines('PanEcho 1.3.1: report failed, nothing flagged', tapse(1.2));
    expect(en).toHaveLength(2);
    expect(en[0]).toBe(NOT_ASSESSED[0]);
    expect(en[1]).toContain('RV systolic dysfunction');
    expect(fr[0]).toBe(NOT_ASSESSED[1]);
  });

  test('a stored measured finding is kept while the drawer has no SR values', () => {
    const [en, fr] = lines('PanEcho 1.3.1: measured finding');
    expect(en).toEqual([expect.stringContaining('Moderately reduced LVEF (measured: LVEF 33 %')]);
    expect(fr).toEqual([expect.stringContaining('FEVG modérément réduite (mesuré: FEVG 33 %')]);
  });

  test('measured values that the drawer grades itself are named', () => {
    const name = 'PanEcho 1.3.1: normal, no measurement';
    expect(lines(name, tapse(2.2))).toEqual(oneLine(BOTH));
    expect(lines(name, EMPTY_SR)).toEqual(oneLine(AI_ONLY));
    expect(lines(name, LVOT_DIAMETER)).toEqual(oneLine(AI_ONLY));
  });

  test('a damaged stored report never reads as "no abnormality"', () => {
    const name = 'PanEcho 1.3.1: normal, no measurement';
    const sources = { measured: false, ai: true };
    for (const structuredReport of [
      'x',
      null,
      { conclusionSources: sources },
      { conclusionSources: null, conclusion: [] },
      { conclusionSources: { measured: 'yes', ai: 1 }, conclusion: [] },
      { conclusionSources: sources, conclusion: [null, 'x'], sections: 'x' },
      { conclusionSources: sources, conclusion: ['Aortic valve — Severe AS'] },
      // Without a source, with an unknown one, with an empty text.
      { conclusionSources: sources, conclusion: [{ ...WALL_MOTION_ITEM, source: undefined }] },
      { conclusionSources: sources, conclusion: [{ ...WALL_MOTION_ITEM, source: 'other' }] },
      {
        conclusionSources: sources,
        conclusion: [{ ...WALL_MOTION_ITEM, text: { en: ' ', fr: '' } }],
      },
    ]) {
      const result = { ...stored[name], structuredReport };
      expect(lines(name, null, result)).toEqual([[], []]);
      expect(notices(name, result)).toEqual(oneLine(STORED_UNREADABLE));
    }
    for (const reportNotAssessed of [{}, { text: 'x', aiFlagged: 'x' }]) {
      const result = { ...stored[name], structuredReport: null, reportNotAssessed };
      expect(lines(name, null, result)).toEqual(oneLine(NOT_ASSESSED));
      expect(notices(name, result)).toEqual(oneLine(FLAGGED_INCOMPLETE));
    }
    // A stored finding that cannot be read is not the absence of one.
    const structuredReport = {
      conclusionSources: { measured: true, ai: true },
      conclusion: [{ source: 'measured' }],
    };
    // It is a stored finding that is lost, not an AI result.
    const result = { ...stored[name], structuredReport };
    expect(lines(name, null, result)).toEqual([[], []]);
    expect(notices(name, result)).toEqual(oneLine(STORED_UNREADABLE));
  });

  test('flagged findings that cannot be read make the list incomplete, whatever "complete" says', () => {
    const name = 'PanEcho 1.3.1: report failed, nothing flagged';
    const failed = stored[name].reportNotAssessed;
    for (const aiFlagged of [[{ en: 'Severe AS' }], [null], 'Severe AS', undefined]) {
      const result = {
        ...stored[name],
        reportNotAssessed: { ...failed, aiFlagged, complete: true },
      };
      expect(lines(name, null, result)).toEqual(oneLine(NOT_ASSESSED));
      expect(notices(name, result)).toEqual(oneLine(FLAGGED_INCOMPLETE));
    }
    const blank = { ...failed, text: { en: '', fr: ' ' } };
    expect(lines(name, null, { ...stored[name], reportNotAssessed: blank })).toEqual(
      oneLine(NOT_ASSESSED)
    );
    expect(notices(name, stored[name])).toEqual([[], []]);
  });

  test('fields the viewer does not know do not make a report unreadable', () => {
    const name = 'PanEcho 1.3.1: AI finding, no measurement';
    const { structuredReport } = stored[name];
    const newer = {
      ...stored[name],
      structuredReport: {
        ...structuredReport,
        couldNotBeAssessed: [{ concept: 'as' }],
        conclusion: [{ ...WALL_MOTION_ITEM, secondProbability: 0.3, extra: { a: null } }],
      },
    };
    expect(lines(name, null, newer)).toEqual(oneLine(WALL_MOTION));
    expect(notices(name, newer)).toEqual([[], []]);
    newer.structuredReport.conclusion = [{ concept: 'as', secondProbability: 0.3 } as never];
    expect(notices(name, newer)).toEqual(oneLine(STORED_UNREADABLE));
  });

  test('nothing assessed and no reportNotAssessed: "Not assessed", not an empty result', () => {
    const structuredReport = {
      conclusionSources: { measured: false, ai: false },
      sections: [],
      conclusion: [],
      noAbnormality: false,
    };
    const result = { predictions: {}, diagnosis: '{}', structuredReport, reportNotAssessed: null };
    expect(lines('PanEcho 1.3.1: x', null, result)).toEqual(oneLine(NOT_ASSESSED));
    const heads = { ...result, predictions: { allHeads: {} } };
    expect(lines('EchoAlign 0.1.11: x', null, heads)).toEqual(oneLine(NOT_ASSESSED));
  });

  test('EchoAlign without heads: the stored reportNotAssessed is shown', () => {
    const { reportNotAssessed } = stored['EchoAlign 0.1.11: report failed, AI finding'];
    const result = { predictions: {}, structuredReport: null, reportNotAssessed };
    expect(lines('EchoAlign 0.1.11: x', null, result)).toEqual(
      NOT_ASSESSED.map((text, i) => [text, RV_DYSFUNCTION[i]])
    );
  });
});

describe.each([false, true])('AI outputs that cannot be read, rewordEarlierResults: %s', reword => {
  beforeEach(() => {
    deployed.config = { echoReport: { rewordEarlierResults: reword } };
  });

  const RV = 'rv_systolic_dysfunction';
  const LV = 'lv_enlargement_grade';
  const damagedHeads: [string, Json][] = [
    ['no call', { [RV]: { type: 'classification' } }],
    ['a call that is not a boolean', { [RV]: { type: 'classification', called: 'true' } }],
    ['no type', { [RV]: { called: false } }],
    ['another type', { [RV]: { type: 'ordinal', grade: 'normal' } }],
    ['not an object', { [RV]: 'x' }],
    ['no grade', { [LV]: { type: 'ordinal' } }],
    ['a null grade', { [LV]: { type: 'ordinal', grade: null } }],
    ['an unknown grade', { [LV]: { type: 'ordinal', grade: 'Error' } }],
    ['no value', { ejection_fraction: { type: 'regression', value: null } }],
  ];
  const damagedOutputs: [string, Json][] = [
    ['an unknown class', { diagnosis: '{"LV size":"Error"}', predictions: {} }],
    ['an empty class', { diagnosis: '{"LV size":" "}', predictions: { 'LV size': [0, 0, 1] } }],
    ['an unknown yes/no', { diagnosis: '{"RV systolic function":"?"}', predictions: {} }],
    [
      'an unknown calibrated AS label',
      {
        diagnosis: '{"Aortic valve stenosis":"x (MHI-calibrated screening)"}',
        predictions: { 'Aortic valve stenosis': [0, 1, 0] },
        asScreening: { calibrated: { label: 'x' } },
      },
    ],
  ];

  test.each(damagedHeads)('EchoAlign, %s: alone, then in a normal result', (_what, allHeads) => {
    for (const [name, normal] of [
      ['EchoAlign 0.1.11: x', 'EchoAlign 0.1.11: normal, no measurement'],
      ['EchoAlign 0.1.10: x', 'EchoAlign 0.1.10: normal, no measurement'],
    ]) {
      const alone: Json = { ...stored[normal], predictions: { allHeads } };
      const container = show(name, alone, null, 'en-US');
      expect(container.textContent).not.toMatch(/No significant|Not flagged/);
      expect(notices(name, alone)).toEqual(oneLine(AI_UNREADABLE));
      // Nothing at all is known without the stored report.
      const { structuredReport: _report, reportNotAssessed: _failed, ...outputs } = alone;
      expect(lines(name, null, outputs)).toEqual(oneLine(NOT_ASSESSED));

      const { predictions } = stored[normal];
      const among = {
        ...stored[normal],
        predictions: { ...predictions, allHeads: { ...predictions.allHeads, ...allHeads } },
      };
      expect(lines(name, null, among)).toEqual([[], []]);
      expect(notices(name, among)).toEqual(oneLine(AI_UNREADABLE));
      expect(lines(name, tapse(2.2), among)).toEqual([[], []]);
      expect(lines(name, tapse(1.2), among)[0]).toHaveLength(1);
    }
  });

  test.each(damagedOutputs)('PanEcho, %s', (_what, result) => {
    for (const name of ['PanEcho 1.3.1: x', 'PanEcho 1.3.0: x']) {
      expect(lines(name, null, result)).toEqual(oneLine(NOT_ASSESSED));
      expect(notices(name, result)).toEqual(oneLine(AI_UNREADABLE));
    }
  });

  test.each(['{}', '{"LV size":"Nor', null])('PanEcho, classes without names: %j', diagnosis => {
    const predictions = { 'LV size': [0, 1, 0], 'Left ventricular (LV) ejection fraction': 61 };
    for (const name of ['PanEcho 1.3.1: x', 'PanEcho 1.3.0: x']) {
      expect(lines(name, null, { diagnosis, predictions })).toEqual([[], []]);
      expect(notices(name, { diagnosis, predictions })).toEqual(oneLine(AI_UNREADABLE));
    }
  });

  test('the stored finding of an output that cannot be read stays beside the others', () => {
    const name = 'EchoAlign 0.1.10: AI finding, no measurement';
    const { predictions } = stored[name];
    const allHeads = {
      ...predictions.allHeads,
      [RV]: { type: 'classification' },
      rwma: { type: 'classification', called: true, probability: 0.9, threshold: 0.1 },
    };
    const [en] = lines(name, null, { ...stored[name], predictions: { ...predictions, allHeads } });
    expect(en).toEqual([
      expect.stringContaining('Regional wall motion abnormality'),
      RV_DYSFUNCTION[0],
    ]);
  });

  test.each(Object.keys(stored))('%s: every output is readable', name => {
    expect(notices(name, stored[name])).toEqual([[], []]);
  });
});

describe('earlier results by default: the sentence they always had', () => {
  const earlier = Object.keys(stored).filter(name => / (1\.3\.0|0\.1\.10): normal/.test(name));

  test.each(earlier)('%s', name => {
    for (const measured of [null, EMPTY_SR, LVOT_DIAMETER, tapse(2.2)]) {
      expect(lines(name, measured)).toEqual(oneLine(BOTH));
    }
  });

  test.each([undefined, {}, { rewordEarlierResults: false }, { rewordEarlierResults: 'maybe' }])(
    'echoReport: %j in app-config.js',
    echoReport => {
      deployed.config = { echoReport };
      expect(lines(earlier[0])).toEqual(oneLine(BOTH));
      // New results do not depend on the switch.
      expect(lines('PanEcho 1.3.1: normal, no measurement')).toEqual(oneLine(AI_ONLY));
    }
  );

  test('a study that was not run, with measured values that have no cut-off', () => {
    const result = {
      diagnosis: null,
      predictions: {},
      viewSelection: { skipReason: 'NO_VIDEO_CLIPS' },
    };
    const name = 'PanEcho 1.3.0: not run';
    expect(lines(name, LVOT_DIAMETER, result)[0]).toEqual([
      'No significant abnormality in the measured values; the AI model did not run (no usable video clips)',
    ]);
    // The new results name no source that was not assessed.
    for (const [given, flags] of [
      [{ ...result, reportNotAssessed: null }, {}],
      [result, { echoReport: { rewordEarlierResults: true } }],
    ]) {
      deployed.config = flags;
      expect(lines(name, LVOT_DIAMETER, given)[0]).toEqual([
        'Not assessed: the AI model did not run (no usable video clips) and no measured value was graded in this report',
      ]);
    }
  });
});

describe.each([false, true])('stored findings, with rewordEarlierResults: %s', reword => {
  beforeEach(() => {
    deployed.config = { echoReport: { rewordEarlierResults: reword } };
  });
  const measuredFinding = stored['PanEcho 1.3.1: measured finding'];
  const { conclusionSources: _new, ...earlierReport } = measuredFinding.structuredReport;
  const { reportNotAssessed: _none, ...outputs } = measuredFinding;
  const LV_DILATION = {
    ...earlierReport.conclusion[0],
    concept: 'lvSize',
    text: {
      en: 'Mild LV dilation (measured: LVIDd 5.5 cm)',
      fr: 'Dilatation VG légère (mesuré: DTDVG 5,5 cm)',
    },
    line: {
      en: 'Left ventricle — Mild LV dilation (measured: LVIDd 5.5 cm)',
      fr: 'Ventricule gauche — Dilatation VG légère (mesuré: DTDVG 5,5 cm)',
    },
  };
  // Mild for a woman, normal at the male cut-offs used when the drawer does not know the sex.
  const LVIDD = sr({}, [
    {
      site: 'Left Ventricle',
      measurement: 'Left Ventricle Internal End Diastolic Dimension',
      value: 5.5,
      unit: 'cm',
    },
  ]);

  describe.each([
    ['new result', measuredFinding],
    ['earlier result', { ...outputs, structuredReport: earlierReport }],
  ])('%s', (_when, result: Json) => {
    const name = result === measuredFinding ? 'PanEcho 1.3.1: x' : 'PanEcho 1.3.0: x';
    const withDilation = {
      ...result,
      structuredReport: { ...result.structuredReport, conclusion: [LV_DILATION] },
    };

    test('a woman with an LVIDd of 5.5 cm, in a drawer without the sex', () => {
      const line = [LV_DILATION.line.en, LV_DILATION.line.fr];
      expect(lines(name, LVIDD, withDilation)).toEqual(oneLine(line));
      expect(lines(name, null, withDilation)).toEqual(oneLine(line));
    });

    test('an LVEF of 33 %, in a drawer whose SR has only a TAPSE', () => {
      const lvef = expect.stringContaining('Moderately reduced LVEF (measured: LVEF 33 %');
      expect(lines(name, tapse(2.2), result)[0]).toEqual([lvef]);
      const [en] = lines(name, tapse(1.2), result);
      expect(en).toEqual([lvef, expect.stringContaining('RV systolic dysfunction')]);
      expect(lines(name, null, result)[0]).toEqual([lvef]);
    });

    test('a finding that the drawer reads itself is listed once', () => {
      const lvef = sr({ lvef: { value: 33, unit: '%' } }, []);
      expect(lines(name, lvef, result)[0]).toHaveLength(1);
    });
  });

  test('an AI finding that the current rules do not flag', () => {
    const finding = stored['PanEcho 1.3.0: AI finding, no measurement'].structuredReport;
    const name = 'PanEcho 1.3.0: normal, no measurement';
    const result = { ...stored[name], structuredReport: finding };
    expect(lines(name, null, result)).toEqual(oneLine(WALL_MOTION));
    expect(lines(name, tapse(2.2), result)).toEqual(oneLine(WALL_MOTION));
  });

  test('a normal measured value still outranks the AI finding, which stays in a note', () => {
    const name = 'EchoAlign 0.1.10: AI finding, no measurement';
    // As the engine does since thresholds 2026-12-25.3: the exam has an abnormal result, so it is not "normal".
    expect(lines(name, tapse(2.2))).toEqual(oneLine(SEE_THE_SECTIONS));
    const notes = show(name, stored[name], tapse(2.2), 'en-US').querySelectorAll(
      '[data-testid="echo-report-discordance"]'
    );
    expect(notes).toHaveLength(1);
  });
});

test('a new EchoAlign result that was not run shows a measured finding of the study', () => {
  const skipped = {
    predictions: { skipReason: 'TEE_NOT_SUPPORTED', allHeads: {} },
    structuredReport: { conclusionSources: { measured: false, ai: false }, conclusion: [] },
  };
  const name = 'EchoAlign 0.1.11: not run';
  expect(lines(name, tapse(1.2), skipped)[0]).toEqual([
    expect.stringContaining('RV systolic dysfunction'),
  ]);
  expect(lines(name, tapse(2.2), skipped)[0]).toEqual([]);
  // Unchanged for an earlier result until the switch is on.
  const { structuredReport: _new, ...earlier } = skipped;
  expect(lines(name, tapse(1.2), earlier)[0]).toEqual([]);

  // What the result says of its own report is never hidden.
  const { reportNotAssessed } = stored['EchoAlign 0.1.11: report failed, AI finding'];
  const failed = { ...earlier, structuredReport: null, reportNotAssessed };
  expect(lines(name, null, failed)[0]).toEqual([NOT_ASSESSED[0], RV_DYSFUNCTION[0]]);
  const damaged = { ...skipped, structuredReport: { conclusion: [{ source: 'measured' }] } };
  expect(notices(name, damaged)).toEqual(oneLine(STORED_UNREADABLE));
});

describe('a normal measured value and a stored AI finding that the current rules do not flag', () => {
  const name = 'EchoAlign 0.1.10: normal, no measurement';
  const item = stored['EchoAlign 0.1.10: AI finding, no measurement'].structuredReport
    .conclusion[0] as Json;
  const withItem = (conclusionItem: Json) => ({
    ...stored[name],
    structuredReport: { ...stored[name].structuredReport, conclusion: [conclusionItem] },
  });

  test('the measured value outranks the finding, which goes to a note', () => {
    expect(lines(name, null, withItem(item))).toEqual(oneLine(RV_DYSFUNCTION));
    expect(lines(name, tapse(2.2), withItem(item))).toEqual(oneLine(SEE_THE_SECTIONS));
    const note = '[data-testid="echo-report-discordance"]';
    const found = show(name, withItem(item), tapse(2.2), 'fr').querySelectorAll(note);
    expect(Array.from(found).map(element => element.textContent)).toEqual([
      "l'estimation IA le signale (Dysfonction systolique VD (estimation IA, 90 %, seuil 10 %)) mais les valeurs mesurées sont normales (TAPSE 2,2 cm) : discordant, les mesures prévalent",
    ]);
  });

  test('a finding of another concept stays, though a note has the same words', () => {
    const other = { ...item, concept: 'rvSize' };
    expect(lines(name, tapse(2.2), withItem(other))).toEqual(oneLine(RV_DYSFUNCTION));
  });
});

describe('the sex of the patient, unknown to the drawer', () => {
  const LVIDD = (value: number) =>
    sr({}, [
      {
        site: 'Left Ventricle',
        measurement: 'Left Ventricle Internal End Diastolic Dimension',
        value,
        unit: 'cm',
      },
    ]);
  const SEX_NEEDED = [
    'Sex not available: sex-specific limits not applied (LVIDd 5.5 cm).',
    'Sexe non disponible : limites selon le sexe non appliquées (DTDVG 5,5 cm).',
  ];
  const name = 'EchoAlign 0.1.11: normal, no measurement';
  const flagged = {
    ...stored[name],
    predictions: {
      ...stored[name].predictions,
      allHeads: {
        ...stored[name].predictions.allHeads,
        lv_enlargement_grade: {
          type: 'ordinal',
          grade: 'mild_enlargement',
          probabilities: { mild_enlargement: 0.8, moderate_enlargement: 0, severe_enlargement: 0 },
        },
      },
    },
  };
  const ofWoman = (result: Json) => ({
    ...result,
    structuredReport: { ...result.structuredReport, sex: 'female' },
  });
  const MALE_NOTE = 'male cut-offs used';

  test('the sex the model stored is used', () => {
    for (const result of [ofWoman(stored[name]), ofWoman(flagged)]) {
      const container = show(name, result, LVIDD(5.5), 'en-US');
      expect(conclusion(container)).toEqual([
        expect.stringContaining('Mild LV dilation (measured: LVIDd 5.5 cm)'),
      ]);
      expect(container.textContent).not.toMatch(/male cut-offs|measured values are normal/);
      expect(notices(name, result, LVIDD(5.5))).toEqual([[], []]);
    }
  });

  test('without it, a value that only one sex makes abnormal is not called normal', () => {
    expect(lines(name, LVIDD(5.5))).toEqual([[], []]);
    expect(notices(name, stored[name], LVIDD(5.5))).toEqual(oneLine(SEX_NEEDED));
    const container = show(name, flagged, LVIDD(5.5), 'en-US');
    expect(conclusion(container)).toEqual([
      expect.stringContaining('Mild LV dilation (AI estimate'),
    ]);
    expect(container.textContent).not.toMatch(/male cut-offs|measured values are normal/);
  });

  test('a value that is the same for both keeps its sentence', () => {
    expect(lines(name, LVIDD(4.6))).toEqual(oneLine(BOTH));
    expect(show(name, stored[name], LVIDD(4.6), 'en-US').textContent).toContain(MALE_NOTE);
    expect(lines(name, LVIDD(7))[0]).toEqual([expect.stringContaining('Severe LV dilation')]);
  });

  test('the rows of the stored report count when the drawer has no SR values', () => {
    const { structuredReport } = stored[name];
    for (const row of [
      {
        label: 'Left Ventricle Internal End Diastolic Dimension (2D)',
        site: 'Left Ventricle',
        measurement: 'Left Ventricle Internal End Diastolic Dimension',
        value: 5.5,
        unit: 'cm',
      },
      {
        label: 'LVEDV index (computed from the SR volume and BSA)',
        value: 65,
        unit: 'mL/m²',
        derived: true,
      },
    ]) {
      const result = {
        ...stored[name],
        structuredReport: { ...structuredReport, sections: [{ id: 'lv', measured: [row] }] },
      };
      expect(lines(name, null, result)).toEqual([[], []]);
      expect(notices(name, result)[0]).toEqual([
        expect.stringMatching(/^Sex not available: .*(LVIDd 5\.5 cm|LVEDV index 65 mL\/m²)/),
      ]);
      // With this sex the model would have made it a finding.
      expect(lines(name, null, ofWoman(result)).flat().join()).not.toMatch(REASSURING);
      expect(notices(name, ofWoman(result))).toEqual(oneLine(STORED_UNREADABLE));
    }
  });
});

describe('earlier results with echoReport.rewordEarlierResults on', () => {
  beforeEach(() => {
    deployed.config = { echoReport: { rewordEarlierResults: true } };
  });

  test.each([
    ['PanEcho 1.3.0: normal, no measurement', AI_ONLY],
    ['PanEcho 1.3.0: normal, a measured value without a cut-off', AI_ONLY],
    ['PanEcho 1.3.0: normal, measured values that have a cut-off', BOTH],
    ['PanEcho 1.3.0: AI finding, no measurement', WALL_MOTION],
    ['EchoAlign 0.1.10: normal, no measurement', AI_ONLY],
    ['EchoAlign 0.1.10: normal, stored before the structured report', AI_ONLY],
    ['EchoAlign 0.1.10: normal, SR without a value', AI_ONLY],
    ['EchoAlign 0.1.10: normal, a measured value without a cut-off', AI_ONLY],
    ['EchoAlign 0.1.10: normal, measured values that have a cut-off', BOTH],
    ['EchoAlign 0.1.10: AI finding, no measurement', RV_DYSFUNCTION],
  ])('%s', (name, expected) => {
    expect(lines(name)).toEqual(oneLine(expected));
  });

  test('the SR values of the study decide when the drawer has them', () => {
    const name = 'PanEcho 1.3.0: normal, no measurement';
    expect(lines(name, tapse(2.2))).toEqual(oneLine(BOTH));
    expect(lines(name, EMPTY_SR)).toEqual(oneLine(AI_ONLY));
    expect(lines(name, LVOT_DIAMETER)).toEqual(oneLine(AI_ONLY));
    expect(lines(name, tapse(1.2))[0]).toEqual([
      expect.stringContaining('RV systolic dysfunction'),
    ]);
  });

  const TV = { site: 'Tricuspid Valve', measurement: 'Peak Gradient', unit: 'mmHg' };
  const RV = { site: 'Right Ventricle', measurement: 'Peak Tissue Velocity', unit: 'cm/s' };
  const LVOT = { site: 'Left Ventricle Outflow Tract', measurement: 'Peak Gradient', unit: 'mmHg' };
  test.each([
    [RV, 'Right Ventricle peak Tissue Velocity (Early Diastole)', AI_ONLY],
    [RV, 'Right Ventricle peak Tissue Velocity (Atrial Systole)', AI_ONLY],
    [RV, 'Right Ventricle peak Tissue Velocity (Systole)', BOTH],
    [RV, 'Right Ventricle peak Tissue Velocity', BOTH],
    [TV, 'Tricuspid Valve peak Gradient (Antegrade Flow, Doppler Pulsed)', AI_ONLY],
    [TV, 'Tricuspid Valve peak Gradient (Regurgitant Flow, Doppler Continuous Wave)', BOTH],
    [TV, 'Tricuspid Valve peak Gradient (Doppler Continuous Wave)', BOTH],
    [LVOT, 'Left Ventricle Outflow Tract peak Gradient (Regurgitant Flow)', AI_ONLY],
    [LVOT, 'Left Ventricle Outflow Tract peak Gradient (Antegrade Flow)', BOTH],
  ])('a stored row counts as measured when it has a cut-off: %j %s', (row, label, expected) => {
    const name = 'PanEcho 1.3.0: normal, no measurement';
    const sections = [{ id: 'x', measured: [{ ...row, label, value: 11 }] }];
    const structuredReport = { ...stored[name].structuredReport, sections };
    expect(lines(name, null, { ...stored[name], structuredReport })).toEqual(oneLine(expected));
  });

  test('a measured finding they stored never becomes "no abnormality"', () => {
    const report = stored['PanEcho 1.3.1: measured finding'].structuredReport;
    const { conclusionSources, ...earlier } = report;
    expect(conclusionSources.measured).toBe(true);
    const name = 'PanEcho 1.3.0: normal, no measurement';
    const [en] = lines(name, null, { ...stored[name], structuredReport: earlier });
    expect(en).toEqual([expect.stringContaining('Moderately reduced LVEF (measured: LVEF 33 %')]);
  });
});

describe.each([false, true])('with rewordEarlierResults: %s', reword => {
  test.each(Object.keys(stored))('%s: a finding is never beside "no abnormality"', name => {
    deployed.config = { echoReport: { rewordEarlierResults: reword } };
    const flagged =
      stored[name].structuredReport?.conclusion?.length || stored[name].reportNotAssessed;
    const reassuring = /No significant|Aucune anomalie/;
    for (const measured of [null, tapse(2.2), tapse(1.2)]) {
      for (const texts of lines(name, measured)) {
        expect(texts.length).toBeGreaterThan(0);
        const outranked =
          measured && stored[name].structuredReport?.conclusion?.[0]?.source === 'ai';
        if (texts.length > 1 || (flagged && !outranked)) {
          expect(texts.join()).not.toMatch(reassuring);
        }
      }
    }
  });
});

describe('results of any earlier release with a part that cannot be read', () => {
  const changed = (name: string, change: (result: Json) => void): Json => {
    const copy = JSON.parse(JSON.stringify(stored[name]));
    change(copy);
    return copy;
  };
  const PARTLY = [
    'some measured values could not be read',
    "des valeurs mesurées n'ont pas pu être lues",
  ];
  // A result of any release, beside an SR result of which the drawer cannot read a value.
  const damagedSr = (value: number) =>
    parseEchoSrResultPayload({
      ...tapse(value),
      measurements: [
        ...tapse(value).measurements,
        { site: 'Left Ventricle', measurement: 'LVEF', value: '?', unit: '%' },
      ],
    });
  test.each([
    'PanEcho 1.3.0: normal, no measurement',
    'PanEcho 1.3.1: normal, no measurement',
    'EchoAlign 0.1.10: normal, no measurement',
  ])('%s: SR values that the drawer cannot read', name => {
    expect(lines(name, damagedSr(2.2))).toEqual(
      oneLine([`Not assessed: ${PARTLY[0]}`, `Non évalué : ${PARTLY[1]}`])
    );
    const [en, fr] = lines(name, damagedSr(1.2));
    expect(en).toEqual([
      expect.stringContaining('RV systolic dysfunction (TAPSE'),
      `Incomplete report: ${PARTLY[0]}`,
    ]);
    expect(fr[1]).toBe(`Rapport incomplet : ${PARTLY[1]}`);
  });

  const NORMAL = {
    PanEcho: 'PanEcho 1.3.2: normal',
    EchoAlign: 'EchoAlign 0.1.12: normal',
  };
  const sources: Record<string, string> = {
    [NORMAL.PanEcho]: 'PanEcho 1.3.1: normal, no measurement',
    [NORMAL.EchoAlign]: 'EchoAlign 0.1.11: normal, no measurement',
  };
  const earlier = (name: string, change: (result: Json) => void) =>
    changed(sources[name] ?? name, r => {
      r.structuredReport.thresholdsVersion = '2026-12-25.1';
      change(r);
    });
  const head = (key: string, values: Json) => (r: Json) => (r.predictions.allHeads[key] = values);

  test.each([
    ['no abnormality false', NORMAL.PanEcho, r => (r.structuredReport.noAbnormality = false)],
    [
      'an incomplete report',
      NORMAL.PanEcho,
      r =>
        Object.assign(r.structuredReport, {
          incompleteText: {
            en: 'Incomplete report: the measured values of the study were not read',
            fr: "Rapport incomplet : les valeurs mesurées de l'étude n'ont pas été lues",
          },
        }),
    ],
    ['sections that are none', NORMAL.PanEcho, r => (r.structuredReport.sections = 'corrupt')],
    [
      'other normal words',
      NORMAL.PanEcho,
      r => (r.structuredReport.noAbnormalityText = { en: 'Normal exam', fr: 'Examen normal' }),
    ],
    [
      'a class without numbers',
      NORMAL.PanEcho,
      r => (r.predictions['LV systolic function'] = 'corrupt'),
    ],
    [
      'a class that its numbers contradict',
      NORMAL.PanEcho,
      r => (r.predictions['LV systolic function'] = [0.05, 0.9, 0.05]),
    ],
    [
      'a probability that is a text',
      NORMAL.PanEcho,
      r => (r.binaryProbabilities['Pericardial effusion'] = 'corrupt'),
    ],
    [
      'a probability of another class',
      NORMAL.PanEcho,
      r => (r.binaryProbabilities['Pericardial effusion'] = 0.01),
    ],
    [
      'an impossible LVEF',
      NORMAL.PanEcho,
      r => (r.predictions['Left ventricular (LV) ejection fraction'] = 500),
    ],
    [
      'an impossible LVEF',
      NORMAL.EchoAlign,
      r => (r.predictions.allHeads.ejection_fraction.value = 500),
    ],
    [
      'a probability that is a text',
      NORMAL.EchoAlign,
      head('rv_systolic_dysfunction', {
        type: 'classification',
        called: false,
        probability: 'corrupt',
        threshold: 'corrupt',
      }),
    ],
    [
      'a call that its threshold contradicts',
      NORMAL.EchoAlign,
      head('rv_systolic_dysfunction', {
        type: 'classification',
        called: false,
        probability: 0.95,
        threshold: 0.0043,
      }),
    ],
    [
      'a grade without numbers',
      NORMAL.EchoAlign,
      head('lv_enlargement_grade', {
        type: 'ordinal',
        grade: 'normal',
        probabilities: { normal: 'corrupt' },
      }),
    ],
    [
      'a severe stenosis grade that is not called',
      NORMAL.EchoAlign,
      head('aortic_stenosis_grade', {
        type: 'ordinal',
        grade: 'severe',
        probabilities: { normal: 0, mild: 0, moderate: 0.1, severe: 0.9 },
      }),
    ],
    [
      'a stenosis grade without numbers',
      NORMAL.EchoAlign,
      head('aortic_stenosis_grade', {
        type: 'ordinal',
        grade: 'severe',
        probabilities: { normal: 'corrupt' },
      }),
    ],
  ] as [string, string, (result: Json) => void][])(
    '%s, %s: never a normal exam',
    (_w, name, change) => {
      expect(
        lines(
          name,
          null,
          earlier(name, () => null)
        )
      ).toEqual(oneLine(AI_ONLY));
      const damaged = earlier(name, change);
      for (const values of [null, tapse(2.2)]) {
        const shown = ['en-US', 'fr'].map(lang => show(name, damaged, values, lang));
        shown.forEach(container => {
          expect(container.textContent).not.toMatch(REASSURING);
          expect(container.textContent).not.toMatch(/Normal exam|Examen normal/);
          // Not silent either.
          expect(
            container.querySelector(
              '[data-testid="echo-report-no-abnormality"], [data-testid="echo-report-incomplete"], [data-testid="echo-report-ai-unreadable"], [data-testid="echo-report-stored-unreadable"]'
            )
          ).not.toBeNull();
        });
      }
    }
  );

  test('a report that failed: its own sentence, without words of a normal exam', () => {
    const name = 'PanEcho 1.3.1: report failed, nothing flagged';
    const result = changed(name, r => {
      const normal = { en: AI_ONLY[0], fr: AI_ONLY[1] };
      Object.assign(r.reportNotAssessed, { text: normal, aiFlagged: [normal] });
    });
    expect(lines(name, null, result)).toEqual(oneLine(NOT_ASSESSED));
  });

  test('an abnormal or impossible stored measured value without its finding', () => {
    for (const [label, value] of [
      ['Left Ventricular Ejection Fraction', 32],
      ['Left Ventricular Ejection Fraction', -50],
    ] as [string, number][]) {
      const name = 'PanEcho 1.3.1: normal, no measurement';
      const result = changed(name, r => {
        r.structuredReport.sections = [
          {
            id: 'lv',
            measured: [{ label, site: 'Left Ventricle', measurement: label, value, unit: '%' }],
          },
        ];
      });
      expect(lines(name, null, result).flat().join()).not.toMatch(REASSURING);
      expect(notices(name, result)).toEqual(oneLine(STORED_UNREADABLE));
    }
  });

  test('SR values that could not be loaded, or that no patient can have', () => {
    for (const name of [
      'PanEcho 1.3.0: normal, no measurement',
      'EchoAlign 0.1.11: normal, no measurement',
    ]) {
      expect(lines(name, ECHO_SR_NOT_READ as unknown as EchoSrResultPayload)).toEqual(
        oneLine([
          'Not assessed: the measured values of the study were not read',
          "Non évalué : les valeurs mesurées de l'étude n'ont pas été lues",
        ])
      );
      expect(lines(name, tapse(40))).toEqual(
        oneLine([
          'Not assessed: impossible value left out: TAPSE 40 cm',
          'Non évalué : valeur impossible écartée : TAPSE 40 cm',
        ])
      );
    }
  });

  test('SR values that are null are not damaged', () => {
    const summary = { tapse: { value: 2.2, unit: 'cm' }, lvef: null };
    const measured = parseEchoSrResultPayload({ ...tapse(2.2), summary });
    expect(measured).not.toHaveProperty('damaged');
  });

  test.each(['0.1.10', '0.1.11'])(
    'EchoAlign %s: the key heads alone are not a normal exam',
    version => {
      const name = `EchoAlign ${version}: normal, no measurement`;
      for (const allHeads of ['x', ['x'], {}, null, undefined]) {
        const result = changed(name, r => (r.predictions.allHeads = allHeads));
        expect(lines(name, null, result).flat().join()).not.toMatch(/No significant|Aucune anom/);
        expect(show(name, result, null, 'en-US').textContent).toMatch(
          /Some AI results could not be read/
        );
      }
    }
  );

  test.each(['binaryProbabilities', 'asScreening'])('PanEcho: damaged %s', field => {
    for (const version of ['1.3.0', '1.3.1']) {
      const name = `PanEcho ${version}: normal, no measurement`;
      const result = changed(name, r => (r[field] = 'x'));
      expect(lines(name, null, result).flat().join()).not.toMatch(/No significant|Aucune anom/);
      expect(show(name, result, null, 'fr').textContent).toMatch(AI_UNREADABLE[1]);
    }
  });
});

test('the exported lines have the state of a report without a finding', () => {
  const linesOf = (name: string, change: Json = {}, lang: 'en' | 'fr' = 'en') =>
    conclusionLines(
      buildPanEchoReport(parsePanEchoResultPayload({ ...stored[name], ...change })!),
      lang
    );
  expect(linesOf('PanEcho 1.3.1: nothing assessed')).toEqual([NOT_ASSESSED[0]]);
  expect(linesOf('PanEcho 1.3.1: nothing assessed', {}, 'fr')).toEqual([NOT_ASSESSED[1]]);
  expect(linesOf('PanEcho 1.3.1: report failed, AI finding')).toEqual([
    NOT_ASSESSED[0],
    WALL_MOTION[0],
  ]);
  expect(linesOf('PanEcho 1.3.1: normal, no measurement', { structuredReport: 'x' })).toEqual([
    STORED_UNREADABLE[0],
  ]);
});

test('the notices are the same in the locale files and in the exported lines', () => {
  const locale = (language: string) =>
    jest.requireActual(`@pacs-ai/extension-core/src/locales/${language}/StudyList.json`);
  for (const [key, notice] of [
    ['EchoReportAiUnreadable', CONCLUSION_NOTICES.aiUnreadable],
    ['EchoReportStoredUnreadable', CONCLUSION_NOTICES.storedUnreadable],
    ['EchoReportSexNeeded', CONCLUSION_NOTICES.sexNeeded],
  ] as const) {
    expect({ en: locale('en-US')[key], fr: locale('fr')[key] }).toEqual(notice);
  }
});

test.each([1, {}, [], null])('rewordEarlierResults: %j is not an answer, and no crash', flag => {
  deployed.config = { echoReport: { rewordEarlierResults: flag } };
  expect(lines('PanEcho 1.3.0: normal, no measurement')).toEqual(oneLine(BOTH));
});

describe('a stored report without a finding whose rows say something else', () => {
  const name = 'PanEcho 1.3.1: normal, measured values';
  const row = (site: string, measurement: string, value: number, unit: string, method = '') => ({
    label: `${measurement}${method && ` (${method})`}`,
    site,
    measurement,
    value,
    unit,
    display: `${value} ${unit}`,
  });
  const LV = 'Left Ventricle';
  const LVEF = 'Left Ventricular Ejection Fraction';
  const TAPSE = 'Tricuspid Annular Plane Systolic Excursion (TAPSE)';
  const withRows = (rows: Json[], ai: Json[] = [], notes: Json[] = []) => {
    const copy = JSON.parse(JSON.stringify(stored[name]));
    copy.structuredReport.sections = [
      { id: 'lv', measured: rows, ai: [], notes },
      { id: 'rv', measured: [], ai, notes: [] },
      { id: 'tv', measured: [], ai: [], notes: [] },
    ];
    return copy;
  };

  test('normal rows keep the sentence', () => {
    const rows = [row(LV, LVEF, 62, '%', 'Method of Disks, Biplane'), row('x', TAPSE, 2.2, 'cm')];
    expect(lines(name, null, withRows(rows))).toEqual(oneLine(BOTH));
  });

  test.each([
    ['a graded value in another unit', [row('Tricuspid Valve', TAPSE, 2.2, 'mm')]],
    ['a negative size', [row(LV, 'Left Ventricle Internal Systolic Dimension', -50, 'cm')]],
    [
      'a size over the limit of its unit',
      [row(LV, 'Left Ventricle Internal Systolic Dimension', 4000, 'cm')],
    ],
    [
      'the preferred method is abnormal, another one is normal',
      [row(LV, LVEF, 62, '%', 'Teichholz'), row(LV, LVEF, 32, '%', 'Method of Disks, Biplane')],
    ],
  ])('%s', (_what, rows) => {
    const result = withRows(rows);
    expect(lines(name, null, result).flat().join()).not.toMatch(REASSURING);
    expect(notices(name, result)).toEqual(oneLine(STORED_UNREADABLE));
  });

  test('no word of its label clears a value', () => {
    const flow = (words: string) =>
      withRows([row('Aortic Valve', 'Volume Flow', 0, 'ml/s', words)]);
    for (const words of ['Retrograde Flow', 'Regurgitant Flow, Systole', 'Antegrade Doppler', '']) {
      expect(lines(name, null, flow(words)).flat().join()).not.toMatch(REASSURING);
    }
  });

  test('a graded value that is not positive, and units that were shown in their time', () => {
    const jet = row('Tricuspid Valve', 'Peak Gradient', -5, 'mmHg', 'Regurgitant Flow');
    expect(
      lines(name, null, withRows([jet]))
        .flat()
        .join()
    ).not.toMatch(REASSURING);
    // It can be the jet of a regurgitation, whose gradient has a range of its own.
    for (const words of ['Regurgitant PISA', 'Flow Convergence, Regurgitant view']) {
      const zero = row('Tricuspid Valve', 'Peak Gradient', 0, 'mmHg', words);
      expect(
        lines(name, null, withRows([zero]))
          .flat()
          .join()
      ).not.toMatch(REASSURING);
    }
    for (const [value, unit, isNormal] of [
      [12, 'mm', true],
      [9999, 'mm', false],
      [2, 'm', true],
      [30, 's', false],
    ] as [number, string, boolean][]) {
      const said = lines(name, null, withRows([row(LV, 'Other', value, unit)]));
      expect(REASSURING.test(said.flat().join())).toBe(isNormal);
    }
  });

  test('0.1.10 and earlier: such a hidden value says that the measured values were not read', () => {
    const earlier = 'EchoAlign 0.1.10: normal, a measured value without a cut-off';
    const withRow = (value: number) => {
      const copy = JSON.parse(JSON.stringify(stored[earlier]));
      copy.structuredReport.sections[0].measured = [row(LV, 'Other', value, 'cm')];
      return copy;
    };
    expect(lines(earlier, null, withRow(3))).toEqual(oneLine(BOTH));
    for (const value of [0, -3, 9999]) {
      expect(lines(earlier, null, withRow(value))).toEqual(
        oneLine([
          'Not assessed: the measured values of the study were not read',
          "Non évalué : les valeurs mesurées de l'étude n'ont pas été lues",
        ])
      );
    }
    const finding = 'EchoAlign 0.1.10: AI finding, no measurement';
    const copy = JSON.parse(JSON.stringify(stored[finding]));
    copy.structuredReport.sections[0].measured = [row(LV, 'Other', 0, 'cm')];
    expect(lines(finding, null, copy)[0]).toEqual([
      ...lines(finding)[0],
      'Incomplete report: the measured values of the study were not read',
    ]);
  });

  test('0.1.10 and earlier: a hidden graded value out of its range, whatever version the report gives', () => {
    const finding = 'EchoAlign 0.1.10: AI finding, no measurement';
    const LAVI = 'LAVI (computed from the SR volume and BSA)';
    const computed = (label: string, value: unknown, unit = 'mL/m²') =>
      ({ label, value, unit, derived: true }) as Json;
    const said = (hidden: Json, version?: string) => {
      const copy = JSON.parse(JSON.stringify(stored[finding]));
      copy.structuredReport.thresholdsVersion = version;
      copy.structuredReport.sections[0].measured = [hidden];
      return lines(finding, null, copy)[0];
    };
    for (const version of ['2026-12-22.1', '2026-12-25.12', '2026-12-25.13', undefined]) {
      for (const hidden of [
        row(LV, LVEF, 150, '%'),
        row(LV, LVEF, 0, '%'),
        row('Tricuspid Valve', 'Peak Gradient', 0, 'mmHg', 'Regurgitant Flow'),
        computed(LAVI, 0),
        computed(LAVI, 1600),
        computed(LAVI, 20, 'cm'),
        computed('LVEDV index (computed from the SR volume and BSA)', true),
        computed('Other', 20),
      ]) {
        // With the version of a later report it is read as one of those, and is not what the model makes.
        expect(said(hidden, version)).toEqual(
          version?.startsWith('2026-12-25')
            ? ['Not assessed: this report could not interpret any result', ...lines(finding)[0]]
            : [
                ...lines(finding)[0],
                'Incomplete report: the measured values of the study were not read',
              ]
        );
      }
    }
    expect(said(computed(LAVI, 24.3), '2026-12-22.1')).toEqual(lines(finding)[0]);
  });

  test('0.1.10: beside an output of another model, no AI finding is read', () => {
    const { conclusion } = stored['EchoAlign 0.1.10: AI finding, no measurement'].structuredReport;
    for (const earlier of [
      'EchoAlign 0.1.10: AI finding, no measurement',
      'EchoAlign 0.1.10: normal, a measured value without a cut-off',
    ]) {
      const copy = JSON.parse(JSON.stringify(stored[earlier]));
      copy.structuredReport.conclusion = conclusion;
      copy.predictions.summary = { ...copy.predictions.summary, CAD: { called: true } };
      const shown = lines(earlier, null, copy);
      expect(shown.flat().join()).not.toMatch(REASSURING);
      expect(shown.flat().join()).not.toMatch(/AI estimate/);
      expect(notices(earlier, copy).flat().join()).toMatch(/could not be read/);
    }
  });

  test('a highlighted row needs the note of its own finding', () => {
    const ai = [{ key: 'RV systolic function', flagged: true }];
    const pressure = [{ key: 'Right ventricular (RV) systolic pressure', flagged: true }];
    const note = { en: 'Note', fr: 'Note' };
    expect(
      lines(name, null, withRows([], ai, [note]))
        .flat()
        .join()
    ).not.toMatch(REASSURING);
    expect(
      lines(name, null, withRows([], pressure, [note]))
        .flat()
        .join()
    ).not.toMatch(REASSURING);
    const noted = withRows([], ai);
    noted.structuredReport.sections[1].notes = [note];
    expect(lines(name, null, noted)).toEqual(oneLine(BOTH));
  });

  test('the sex of the open study is another one than the model graded with', () => {
    const DIAMETER = 'Left Ventricle Internal End Diastolic Dimension';
    for (const sex of [null, 'male']) {
      const result = withRows([row(LV, DIAMETER, 5.5, 'cm')]);
      result.structuredReport.sex = sex;
      const payload = parsePanEchoResultPayload(result)!;
      const of = (patientSex: string | null) =>
        conclusionLines(buildPanEchoReport(payload, null, patientSex, '1.3.1'));
      expect(of('F')).toEqual([
        'Male cut-offs were used but this patient is a woman: LVIDd 5.5 cm is above the female cut-off — not listed in the report',
      ]);
      expect(of('M')).toEqual([BOTH[0]]);
    }
  });
});

test('outputs of an earlier study that "was not run" are not hidden', () => {
  const name = 'EchoAlign 0.1.10: AI finding, no measurement';
  const { predictions, ...result } = stored[name];
  const skipped = (skipReason: string, outputs: Json) => ({
    ...result,
    structuredReport: undefined,
    predictions: { ...outputs, skipReason },
  });
  expect(lines(name, null, skipped('NO_VIDEO_CLIPS', predictions))).toEqual(
    oneLine(RV_DYSFUNCTION)
  );
  const unknown = show(
    name,
    skipped('Normal echocardiogram', { allHeads: {} }),
    tapse(2.2),
    'en-US'
  );
  expect(unknown.textContent).not.toMatch(/normal echo|no usable/i);
});
