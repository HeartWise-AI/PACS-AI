// The conclusion of the PanEcho and EchoAlign drawers names only the sources it rests on, for the
// results of every release. __fixtures__/storedReports.json holds what PanEcho 1.3.0 / 1.3.1 and
// EchoAlign 0.1.10 / 0.1.11 store for invented outputs and invented measurements (no patient).
import React from 'react';
import { render } from '@testing-library/react';
import { EchoAlignResult } from '../EchoAlignResult';
import { PanEchoResult } from '../PanEchoResult';
import type { EchoSrResultPayload } from '../echoSrContract';
import { resolveModelResultRenderer } from '../modelResultRendererRegistry';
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
      '[data-testid="echo-report-no-abnormality"], [data-testid="echo-report-not-assessed"], [data-testid="echo-report-conclusion-item"], [data-testid="echo-report-ai-flagged-item"]'
    )
  ).map(element => element.textContent);

/** The conclusion lines in English and in French. */
function lines(name: string, measured: EchoSrResultPayload | null = null, result = stored[name]) {
  return ['en-US', 'fr'].map(language => conclusion(show(name, result, measured, language)));
}
const oneLine = ([en, fr]: string[]) => [[en], [fr]];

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

  test('damaged fields do not hide what the viewer reads itself', () => {
    const name = 'PanEcho 1.3.1: normal, no measurement';
    for (const structuredReport of [
      'x',
      { conclusionSources: null },
      { conclusionSources: { measured: 'yes', ai: 1 }, conclusion: [null, 'x'], sections: 'x' },
    ]) {
      expect(lines(name, null, { ...stored[name], structuredReport })).toEqual(oneLine(AI_ONLY));
    }
    for (const reportNotAssessed of [{}, { text: 'x', aiFlagged: 'x' }]) {
      const result = { ...stored[name], structuredReport: null, reportNotAssessed };
      expect(lines(name, null, result)).toEqual(oneLine(NOT_ASSESSED));
    }
    // A stored finding that cannot be read is not the absence of one.
    const structuredReport = {
      conclusionSources: { measured: true, ai: true },
      conclusion: [{ source: 'measured' }],
    };
    expect(lines(name, null, { ...stored[name], structuredReport })).toEqual(oneLine(NOT_ASSESSED));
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
    structuredReport: { conclusionSources: { measured: false, ai: false } },
  };
  const name = 'EchoAlign 0.1.11: not run';
  expect(lines(name, tapse(1.2), skipped)[0]).toEqual([
    expect.stringContaining('RV systolic dysfunction'),
  ]);
  expect(lines(name, tapse(2.2), skipped)[0]).toEqual([]);
  // Unchanged for an earlier result until the switch is on.
  const { structuredReport: _new, ...earlier } = skipped;
  expect(lines(name, tapse(1.2), earlier)[0]).toEqual([]);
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

  test('a measured finding they stored never becomes "no abnormality"', () => {
    const report = stored['PanEcho 1.3.1: measured finding'].structuredReport;
    const { conclusionSources, ...earlier } = report;
    expect(conclusionSources.measured).toBe(true);
    const name = 'PanEcho 1.3.0: normal, no measurement';
    const [en] = lines(name, null, { ...stored[name], structuredReport: earlier });
    expect(en).toEqual([expect.stringContaining('Moderately reduced LVEF (measured: LVEF 33 %')]);
  });
});

test.each(Object.keys(stored))('%s: a finding is never beside "no abnormality"', name => {
  const flagged =
    stored[name].structuredReport?.conclusion?.length || stored[name].reportNotAssessed;
  for (const text of lines(name).flat()) {
    if (flagged) {
      expect(text).not.toMatch(/No significant|Aucune anomalie/);
    }
  }
});
