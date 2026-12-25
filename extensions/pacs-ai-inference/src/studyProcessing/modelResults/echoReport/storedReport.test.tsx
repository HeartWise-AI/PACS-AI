// The conclusion of the PanEcho and EchoAlign drawers names only the sources it rests on, for the
// results of every release. __fixtures__/storedReports.json holds what PanEcho 1.3.0 / 1.3.1 and
// EchoAlign 0.1.10 / 0.1.11 store, and PanEcho 1.3.3 / EchoAlign 0.1.13, for invented outputs and invented measurements (no patient).
import React from 'react';
import { render } from '@testing-library/react';
import { EchoAlignResult } from '../EchoAlignResult';
import { buildPanEchoReport, PanEchoResult } from '../PanEchoResult';
import { parseEchoSrResultPayload, type EchoSrResultPayload } from '../echoSrContract';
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
      '[data-testid="echo-report-no-abnormality"], [data-testid="echo-report-not-assessed"], [data-testid="echo-report-conclusion-item"], [data-testid="echo-report-ai-flagged-item"], [data-testid="echo-report-incomplete"]'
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
    const result = {
      ...stored[name],
      reportNotAssessed: {
        ...stored[name].reportNotAssessed,
        aiFlagged: [{ en: 'rv systolic dysfunction', fr: 'dysfonction VD' }, { en: 1 }, null],
        complete: false,
      },
    };
    expect(lines(name, null, result)).toEqual([
      [NOT_ASSESSED[0], 'rv systolic dysfunction'],
      [NOT_ASSESSED[1], 'dysfonction VD'],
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

  test('fields and a thresholds version the viewer does not know do not make a report unreadable', () => {
    const name = 'PanEcho 1.3.1: AI finding, no measurement';
    const { structuredReport } = stored[name];
    const newer = {
      ...stored[name],
      structuredReport: {
        ...structuredReport,
        thresholdsVersion: '2099-01-01.1',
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
    expect(lines(name, tapse(2.2))).toEqual(oneLine(BOTH));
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
    expect(lines(name, tapse(2.2), withItem(item))).toEqual(oneLine(BOTH));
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
      },
      { label: 'LVEDV index (computed from the SR volume and BSA)', value: 65, derived: true },
    ]) {
      const result = {
        ...stored[name],
        structuredReport: { ...structuredReport, sections: [{ id: 'lv', measured: [row] }] },
      };
      expect(lines(name, null, result)).toEqual([[], []]);
      expect(notices(name, result)[0]).toEqual([
        expect.stringMatching(/^Sex not available: .*(LVIDd 5\.5 cm|LVEDV index 65 mL\/m²)/),
      ]);
      expect(lines(name, null, ofWoman(result))).toEqual(oneLine(AI_ONLY));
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

  const TV = { site: 'Tricuspid Valve', measurement: 'Peak Gradient' };
  const RV = { site: 'Right Ventricle', measurement: 'Peak Tissue Velocity' };
  const LVOT = { site: 'Left Ventricle Outflow Tract', measurement: 'Peak Gradient' };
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

describe('results stored by PanEcho 1.3.3 and EchoAlign 0.1.13', () => {
  const MILD = 'PanEcho 1.3.3: mild finding, worse class named';
  const MILD_LINE = [
    'Left ventricle — Mildly reduced LV systolic function (AI estimate, 36 %)',
    'Ventricule gauche — Fonction systolique VG légèrement réduite (estimation IA, 36 %)',
  ];
  const NAMED = [
    'Left ventricle — Mildly reduced LV systolic function (AI estimate, 36 %; moderately or severely reduced: 35 %)',
    'Ventricule gauche — Fonction systolique VG légèrement réduite (estimation IA, 36 % ; modérément ou sévèrement réduite : 35 %)',
  ];
  const NOT_READ = [
    'Not assessed: the measured values of the study were not read',
    "Non évalué : les valeurs mesurées de l'étude n'ont pas été lues",
  ];
  const INCOMPLETE = [
    'Incomplete report: the measured values of the study were not read',
    "Rapport incomplet : les valeurs mesurées de l'étude n'ont pas été lues",
  ];
  const TOO_LARGE_MEASURED = [
    'No significant abnormality in the measured values; the AI model did not run (study too large for this model)',
    "Aucune anomalie significative dans les valeurs mesurées ; le modèle IA n'a pas été exécuté (étude trop volumineuse pour ce modèle)",
  ];
  const changed = (name: string, change: (result: Json) => void): Json => {
    const copy = JSON.parse(JSON.stringify(stored[name]));
    change(copy);
    return copy;
  };
  const noteOf = (name: string, result: Json) =>
    ['en-US', 'fr'].map(
      language =>
        show(name, result, null, language).querySelector(
          '[data-testid="echo-report-stored-unreadable"]'
        )?.textContent ?? null
    );

  test('a mild line names the worse class', () => {
    expect(lines(MILD)).toEqual(oneLine(NAMED));
    expect(noteOf(MILD, stored[MILD])).toEqual([null, null]);
  });

  const item = (result: Json) => result.structuredReport.conclusion[0];
  test.each<[string, (result: Json) => void]>([
    ['text', r => (item(r).moderateOrSevereProbability = '0.35')],
    ['negative', r => (item(r).moderateOrSevereProbability = -0.1)],
    ['above 1', r => (item(r).moderateOrSevereProbability = 1.2)],
    ['above the mild class', r => (item(r).moderateOrSevereProbability = 0.5)],
    ['not the one of the model', r => (item(r).moderateOrSevereProbability = 0.25)],
    ['mild probability not the one of the model', r => (item(r).probability = 0.6)],
    ['missing', r => delete item(r).moderateOrSevereProbability],
  ])('a second probability that is wrong (%s): the line without it, and the note', (_n, change) => {
    const result = changed(MILD, change);
    expect(lines(MILD, null, result)).toEqual(oneLine(MILD_LINE));
    expect(noteOf(MILD, result)).toEqual(STORED_UNREADABLE);
  });

  test('without the outputs of the model, only a well-formed stored line is repeated', () => {
    const bare = (result: Json) => {
      result.predictions = { 'LV size': [0.01, 0.0, 0.99] };
      result.diagnosis = JSON.stringify({ 'LV size': 'Normal' });
    };
    expect(lines(MILD, null, changed(MILD, bare))).toEqual(oneLine(NAMED));
    const wrong = changed(MILD, result => {
      bare(result);
      item(result).moderateOrSevereProbability = 7;
    });
    expect(lines(MILD, null, wrong)).toEqual(oneLine(MILD_LINE));
    expect(noteOf(MILD, wrong)).toEqual(STORED_UNREADABLE);
  });

  test('a line stored by 1.3.2 stays without the worse class', () => {
    const earlier = changed(MILD, result => {
      result.structuredReport.thresholdsVersion = '2026-12-25.1';
      delete item(result).moderateOrSevereProbability;
      item(result).line = { en: MILD_LINE[0], fr: MILD_LINE[1] };
    });
    expect(lines(MILD, null, earlier)).toEqual(oneLine(MILD_LINE));
    expect(noteOf(MILD, earlier)).toEqual([null, null]);
  });

  test('values that were not read: not assessed, or beside a finding an incomplete report', () => {
    expect(lines('PanEcho 1.3.3: normal, measured values not read')).toEqual(oneLine(NOT_READ));
    expect(lines('PanEcho 1.3.3: normal, an AI result not read')).toEqual(
      oneLine([
        'Not assessed: some AI results could not be read',
        "Non évalué : des résultats de l'IA n'ont pas pu être lus",
      ])
    );
    expect(lines('PanEcho 1.3.3: mild finding, measured values not read')).toEqual(
      [0, 1].map(i => [NAMED[i], INCOMPLETE[i]])
    );
    expect(lines('EchoAlign 0.1.13: AI finding, measured values not read')).toEqual(
      [0, 1].map(i => [RV_DYSFUNCTION[i], INCOMPLETE[i]])
    );
  });

  test('another reason of a later release is shown as it is', () => {
    const name = 'PanEcho 1.3.3: mild finding, measured values not read';
    const text = {
      en: 'Incomplete report: some measured values could not be read',
      fr: "Rapport incomplet : des valeurs mesurées n'ont pas pu être lues",
    };
    const result = changed(name, r => (r.structuredReport.incompleteText = text));
    expect(lines(name, null, result)).toEqual([
      [NAMED[0], text.en],
      [NAMED[1], text.fr],
    ]);
  });

  const PARTLY = [
    'some measured values could not be read',
    "des valeurs mesurées n'ont pas pu être lues",
  ];
  const AI_NOT_READ = [
    'Not assessed: some AI results could not be read',
    "Non évalué : des résultats de l'IA n'ont pas pu être lus",
  ];

  test('some measured values, or the heads of EchoAlign, were not read', () => {
    expect(lines('PanEcho 1.3.3: normal, some measured values not read')).toEqual(
      oneLine([`Not assessed: ${PARTLY[0]}`, `Non évalué : ${PARTLY[1]}`])
    );
    expect(lines('EchoAlign 0.1.13: normal, damaged heads')).toEqual(oneLine(AI_NOT_READ));
  });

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
    'PanEcho 1.3.3: normal, no measurement',
    'EchoAlign 0.1.10: normal, no measurement',
    'EchoAlign 0.1.13: normal, no measurement',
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

  test('SR values that are null are not damaged', () => {
    const summary = { tapse: { value: 2.2, unit: 'cm' }, lvef: null };
    const measured = parseEchoSrResultPayload({ ...tapse(2.2), summary });
    expect(measured).not.toHaveProperty('damaged');
  });

  test.each(['0.1.10', '0.1.11', '0.1.13'])(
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
    for (const version of ['1.3.0', '1.3.3']) {
      const name = `PanEcho ${version}: normal, no measurement`;
      const result = changed(name, r => (r[field] = 'x'));
      expect(lines(name, null, result).flat().join()).not.toMatch(/No significant|Aucune anom/);
      expect(show(name, result, null, 'fr').textContent).toMatch(AI_UNREADABLE[1]);
    }
  });

  test('normal results keep their sentence', () => {
    for (const name of ['PanEcho 1.3.3', 'EchoAlign 0.1.13']) {
      expect(lines(`${name}: normal, no measurement`)).toEqual(oneLine(AI_ONLY));
      expect(lines(`${name}: normal, no measurement`, tapse(2.2))).toEqual(oneLine(BOTH));
    }
  });

  test('a study that was not run repeats the stored sentence', () => {
    expect(lines('EchoAlign 0.1.13: study too large, normal measured values')).toEqual(
      oneLine(TOO_LARGE_MEASURED)
    );
    expect(lines('EchoAlign 0.1.13: study too large, measured values not read')).toEqual(
      oneLine([
        'Not assessed: the AI model did not run (study too large for this model) and the measured values of the study were not read',
        "Non évalué : le modèle IA n'a pas été exécuté (étude trop volumineuse pour ce modèle) et les valeurs mesurées de l'étude n'ont pas été lues",
      ])
    );
  });

  test('an incomplete text beside a stored "no abnormality" removes that sentence', () => {
    const name = 'PanEcho 1.3.3: normal, no measurement';
    const text = { en: INCOMPLETE[0], fr: INCOMPLETE[1] };
    const incomplete = changed(name, r => (r.structuredReport.incompleteText = text));
    expect(lines(name, null, incomplete)).toEqual(oneLine(INCOMPLETE));
    expect(lines(name, tapse(2.2), incomplete)).toEqual(oneLine(INCOMPLETE));
    for (const bad of ['x', {}, { en: 'No significant abnormality', fr: 'x' }]) {
      const damaged = changed(name, r => (r.structuredReport.incompleteText = bad));
      expect(lines(name, null, damaged)).toEqual([[], []]);
      expect(noteOf(name, damaged)).toEqual(STORED_UNREADABLE);
    }
  });

  test.each([null, { site: 1 }, 'x'])('a missing sentence is not "no abnormality": %j', text => {
    const name = 'PanEcho 1.3.3: normal, no measurement';
    const result = changed(name, r => (r.structuredReport.noAbnormalityText = text));
    expect(lines(name, null, result)).toEqual([[], []]);
    expect(noteOf(name, result)).toEqual(STORED_UNREADABLE);
  });

  test('a PanEcho study without a standard view is never normal', () => {
    const name = 'PanEcho 1.3.3: normal, no measurement';
    const skipped = {
      diagnosis: '{}',
      predictions: {},
      viewSelection: { skipReason: 'NO_STANDARD_TTE_VIEWS' },
      structuredReport: null,
      reportNotAssessed: null,
    };
    for (const language of ['en-US', 'fr']) {
      for (const measured of [null, tapse(2.2), tapse(1.2)]) {
        const text = show(name, skipped, measured, language).textContent;
        expect(text).toMatch(/A2C/);
        expect(text).not.toMatch(/No significant abnormality detected|significative détectée/);
      }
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
