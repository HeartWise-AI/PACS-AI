// The results that the Python engine stores for 1000 invented exams, and what it draws today for 860 of its previous
// version (__fixtures__/engineResults.py makes both files; no patient data). The viewer has to assemble the same reports.
import { readFileSync } from 'fs';
import { join } from 'path';
import { brotliDecompressSync } from 'zlib';
import { buildCurrentReport, reassures } from './currentReport';
import { buildEarlierReport } from './storedReport';
import {
  ECHO_REPORT_CONFIG,
  NOT_LISTED,
  conclusionLines,
  type EchoStructuredReport,
} from './echoReport';
import {
  hasForeignOutputs,
  isImpossible,
  isShownImpossible,
  isUncertain,
  readAi,
  unnamedValue,
  type Family,
} from './readResult';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- stored JSON
type Json = Record<string, any>;
interface Case {
  name: string;
  model: Family;
  result: Json;
  /** Of the previous version: the report that the engine draws today, or "same". */
  redrawn?: Json | 'same' | null;
}

const read = (file: string): Case[] =>
  JSON.parse(brotliDecompressSync(readFileSync(join(__dirname, '__fixtures__', file))).toString());
const today = read('engineResults13.json.br');
const before = read('engineResults12.json.br');
/** Results of EchoAlign 0.1.10 to 0.1.12, and what the page of the engine says of each today. */
interface OlderCase {
  name: string;
  result: Json;
  normal: boolean;
  refused: boolean;
}
const older = read('olderResults.json.br') as unknown as OlderCase[];
const strings = ECHO_REPORT_CONFIG.strings;
const reportOf = ({ result }: Case): Json => result.structuredReport;
const withReport = today.filter(reportOf);

/** What the drawer shows, as JSON, without the notice that only the viewer adds. */
function shownOf({ model, result }: Case): Json {
  const shown = buildCurrentReport(model, result, null, result.structuredReport?.sex);
  const { sexCutOffs: _notice, ...report } = JSON.parse(JSON.stringify(shown));
  return report;
}
/** The names of the cases whose report is not the expected one. */
const differing = (cases: Case[], expected: (item: Case) => Json): string[] =>
  cases
    .filter(item => {
      try {
        expect(shownOf(item)).toEqual(expected(item));
        return false;
      } catch {
        return true;
      }
    })
    .map(({ model, name }) => `${model}: ${name}`);

describe('the reports of the engine, thresholds 2026-12-25.13', () => {
  test.each(['PanEcho', 'EchoAlign'])('%s: every kind of result is there', family => {
    const reports = withReport.filter(({ model }) => model === family).map(reportOf);
    const count = (is: (report: Json) => unknown) => reports.filter(is).length;
    const isPointed = ({ conclusion }: Json) => conclusion.at(-1)?.concept === NOT_LISTED;
    expect(reports.length).toBeGreaterThan(400);
    expect(reports.every(r => r.thresholdsVersion === '2026-12-25.13')).toBe(true);
    expect(count(isPointed)).toBeGreaterThan(100);
    expect(count(report => report.conclusion.length && !isPointed(report))).toBeGreaterThan(100);
    expect(count(report => report.uncertainValues)).toBeGreaterThan(40);
    expect(count(report => report.impossibleValues)).toBeGreaterThan(100);
    expect(count(report => report.noAbnormality)).toBeGreaterThan(20);
  });

  test('the viewer assembles the same report, in English and French', () => {
    expect(differing(withReport, reportOf)).toEqual([]);
  });

  test('a result without a report is not assessed', () => {
    const others = today.filter(item => !reportOf(item));
    expect(others.length).toBeGreaterThanOrEqual(4);
    for (const item of others) {
      const said = (['en', 'fr'] as const).map(
        lang => conclusionLines(shownOf(item) as EchoStructuredReport, lang)[0]
      );
      expect(said).toEqual([
        expect.stringMatching(/^Not assessed: /),
        expect.stringMatching(/^Non évalué : /),
      ]);
    }
  });

  test('a normal exam is said only when the engine says it', () => {
    for (const item of withReport) {
      for (const lang of ['en', 'fr'] as const) {
        const said = conclusionLines(shownOf(item) as EchoStructuredReport, lang);
        const silent = reportOf(item).noAbnormalityText?.[lang];
        expect(said.some(reassures)).toBe(!!silent && reassures(silent));
      }
    }
  });

  test('a report without its last item, or with one that has no reason to be there, is not read', () => {
    const pointed = withReport.filter(
      item => reportOf(item).conclusion.at(-1)?.concept === NOT_LISTED
    );
    const pointer = reportOf(pointed[0]).conclusion.at(-1);
    const others = withReport.filter(item => {
      const { conclusion } = reportOf(item);
      return conclusion.length > 0 && conclusion.at(-1).concept !== NOT_LISTED;
    });
    const withConclusion = (item: Case, change: (conclusion: Json[]) => Json[]): Case => ({
      ...item,
      result: {
        ...item.result,
        structuredReport: { ...reportOf(item), conclusion: change(reportOf(item).conclusion) },
      },
    });
    const tampered = [
      ...pointed.map(item => withConclusion(item, conclusion => conclusion.slice(0, -1))),
      ...others.map(item => withConclusion(item, conclusion => [...conclusion, pointer])),
    ];
    for (const item of tampered) {
      expect(shownOf(item).notAssessed?.text).toEqual(strings.notAssessed);
    }
  });
});

describe('a stored report that the engine refuses', () => {
  const changedReport = (item: Case, change: (report: Json, result: Json) => void): Case => {
    const result = JSON.parse(JSON.stringify(item.result));
    change(result.structuredReport, result);
    return { ...item, result };
  };
  const expectNotAssessed = (item: Case) =>
    expect(shownOf(item).notAssessed?.text).toEqual(strings.notAssessed);
  const beside = (name: string): Case[] =>
    withReport.filter(item => item.name === `measured, ${name}`);

  test('an output that is not of the model', () => {
    for (const model of ['PanEcho', 'EchoAlign']) {
      const [item] = withReport.filter(c => c.model === model && reportOf(c).noAbnormality);
      expect(shownOf(item).noAbnormality).toBe(true);
      expectNotAssessed(
        changedReport(item, (_report, { predictions }) => {
          if (model === 'PanEcho') {
            predictions.CAD = 0.9;
          } else {
            predictions.allHeads.CAD = { type: 'classification', called: true };
          }
        })
      );
    }
  });

  test.each([
    ['EchoAlign', 'keyHeads', (part: Json) => ({ ...part, CAD: { type: 'classification' } })],
    ['EchoAlign', 'keyHeads', () => ['x']],
    ['EchoAlign', 'allHeads', () => 'x'],
    ['EchoAlign', 'summary', (part: Json) => ({ ...part, CAD: { called: true } })],
    ['EchoAlign', 'summary', (part: Json) => ({ ...part, CAD: {} })],
    [
      'EchoAlign',
      'summary',
      (part: Json) => ({
        ...part,
        regurgitation: { ...part.regurgitation, pulmonary_regurgitation: 'severe' },
      }),
    ],
    [
      'EchoAlign',
      'summary',
      (part: Json) => ({ ...part, aorticStenosis: { ...part.aorticStenosis, critical: true } }),
    ],
    ['PanEcho', 'binaryProbabilities', (part: Json) => ({ ...part, CAD: 0.99 })],
    ['PanEcho', 'binaryProbabilities', () => ['CAD']],
    ['PanEcho', 'predictions', () => 123],
  ] as [Family, string, (part: Json) => unknown][])(
    '%s: %s with an output of another model, or that is no list of outputs',
    (model, part, change) => {
      const [item] = withReport.filter(c => c.model === model && reportOf(c).noAbnormality);
      const { result } = changedReport(item, (_report, copy) => {
        const holder = model === 'EchoAlign' ? copy.predictions : copy;
        holder[part] = change(holder[part]);
      });
      expect(hasForeignOutputs(model, result, ECHO_REPORT_CONFIG)).toBe(true);
      expect(hasForeignOutputs(model, item.result, ECHO_REPORT_CONFIG)).toBe(false);
      expectNotAssessed({ ...item, result });
      // Nobody knows of which model the other outputs are: none of them is read.
      expect(readAi(model, result, ECHO_REPORT_CONFIG, true)).toEqual({
        result: {},
        skip: null,
        unread: ['foreign'],
        impossible: [],
      });
    }
  );

  test('the abnormal outputs beside one of another model are not listed as flagged', () => {
    for (const model of ['PanEcho', 'EchoAlign'] as Family[]) {
      const [item] = withReport.filter(
        c =>
          c.model === model &&
          !reportOf(c).hasMeasured &&
          reportOf(c).conclusion.some(({ source }: Json) => source === 'ai')
      );
      const refused: Json = { ...item.result, structuredReport: null };
      const flagged = (result: Json) => shownOf({ ...item, result }).notAssessed.aiFlagged;
      expect(flagged(refused)).not.toEqual([]);
      const { predictions } = refused;
      const foreign =
        model === 'PanEcho'
          ? { ...predictions, CAD: 0.9 }
          : { ...predictions, summary: { ...predictions.summary, CAD: { called: true } } };
      expect(flagged({ ...refused, predictions: foreign })).toEqual([]);
    }
  });

  test.each([
    { site: 'Unspecified' },
    { site: 'Patient' },
    { site: null },
    { site: 123 },
    { site: '' },
    { code: 7 },
    { code: '' },
    { flowDirection: ['x'] },
    { site: undefined },
    { name: { en: '', fr: '' } },
    { name: { en: 123, fr: 123 } },
    { unit: null },
    { unit: 7 },
  ])('an impossible value that no report names: %j', change => {
    const [item] = beside('present by unit, zero');
    const { impossibleValues } = reportOf(item);
    expect(isImpossible(impossibleValues[0], ECHO_REPORT_CONFIG)).toBe(true);
    const changed = JSON.parse(JSON.stringify({ ...impossibleValues[0], ...change }));
    // Refused for the value itself, before the report is compared.
    expect(isImpossible(changed, ECHO_REPORT_CONFIG)).toBe(false);
    expectNotAssessed(changedReport(item, report => (report.impossibleValues = [changed])));
  });

  test('a shown value that neither list names', () => {
    for (const name of ['unknown, negative', 'word of a flow 0', 'word of a flow 1']) {
      const [item] = withReport.filter(c => c.name === name || c.name === `measured, ${name}`);
      const report = reportOf(item);
      expect(unnamedValue(report, ECHO_REPORT_CONFIG)).toBe(false);
      const { uncertainValues, ...silent } = report;
      expect(uncertainValues).toHaveLength(1);
      expect(unnamedValue(silent, ECHO_REPORT_CONFIG)).toBe(true);
    }
  });

  test('an impossible value that is shown, even when it is named', () => {
    const [item] = beside('present by name, negative');
    const { impossibleValues, sections } = reportOf(item);
    const [{ name, ...source }] = impossibleValues;
    const row = { ...source, measurement: name.en };
    const shown = { ...reportOf(item), sections: [{ ...sections[0], measured: [row] }] };
    expect(unnamedValue(reportOf(item), ECHO_REPORT_CONFIG)).toBe(false);
    expect(unnamedValue(shown, ECHO_REPORT_CONFIG)).toBe(true);
    const twice = { ...shown, uncertainValues: impossibleValues };
    expect(unnamedValue(twice, ECHO_REPORT_CONFIG)).toBe(true);
  });

  test('EchoAlign without an output and without a reason: nothing is listed as flagged', () => {
    const line = {
      en: 'Left ventricle — Mild LV dilation',
      fr: 'Ventricule gauche — Dilatation VG légère',
    };
    for (const more of [{}, { skipReason: 'BOGUS' }]) {
      const result = {
        predictions: { summary: {}, keyHeads: {}, allHeads: {}, ...more },
        structuredReport: null,
        reportNotAssessed: { text: strings.notAssessed, aiFlagged: [line], complete: true },
      };
      const { notAssessed } = shownOf({ name: 'x', model: 'EchoAlign', result });
      expect(notAssessed).toEqual({ text: strings.notAssessed, aiFlagged: [], complete: false });
    }
  });

  test('an impossible value without the code or the flow that decided it', () => {
    const cases: [string, string][] = [
      ['absent by unit, negative', ''],
      ['present by code, zero', 'code'],
      ['antegrade zero', 'flowDirection'],
    ];
    for (const [name, field] of cases) {
      const items = beside(name);
      expect(items).toHaveLength(2);
      for (const item of items) {
        const [value] = reportOf(item).impossibleValues;
        expect(value).toMatchObject({ quantity: null, code: expect.any(String) });
        if (field) {
          expect(value[field]).toBeTruthy();
          expectNotAssessed(
            changedReport(item, report => delete report.impossibleValues[0][field])
          );
        }
      }
    }
  });

  test('a value that nothing explains, moved to the impossible ones', () => {
    for (const item of [...beside('unknown, negative'), ...beside('change by code')]) {
      expect(reportOf(item).uncertainValues).toHaveLength(1);
      expectNotAssessed(
        changedReport(item, report => {
          report.impossibleValues = report.uncertainValues;
          delete report.uncertainValues;
        })
      );
    }
  });
});

test('an AI ejection fraction above 72 % always has the last item', () => {
  const key = 'Left ventricular (LV) ejection fraction';
  const above = withReport.filter(
    ({ model, result }) =>
      model === 'PanEcho' &&
      result.predictions[key] > 72 &&
      result.predictions[key] <= 100 &&
      result.structuredReport.conclusion.length
  );
  expect(above.length).toBeGreaterThan(20);
  for (const item of above) {
    expect(shownOf(item).conclusion.at(-1).concept).toBe(NOT_LISTED);
  }
});

test('a word of a flow in the method, the mode, the view or the phase says nothing of the sign', () => {
  const site = ['Aortic Valve', 'Left Ventricle', 'Left Ventricle', 'Left Ventricle'];
  const more = [
    { method: 'Antegrade Doppler' },
    { method: 'Retrograde Doppler' },
    { mode: 'Regurgitant PISA' },
    { view: 'Antegrade view' },
  ];
  more.forEach((source, at) => {
    const [unit, measurement] = at ? ['cm', 'Other'] : ['ml/s', 'Volume Flow'];
    const entry = { site: site[at], measurement, value: 0, unit, ...source };
    const measured = {
      schema: 'echo-sr-measurements/1',
      measurements: [entry],
      summary: {},
      asGrading: null,
    };
    for (const model of ['PanEcho', 'EchoAlign'] as Family[]) {
      const { result } = withReport.find(
        c => c.model === model && reportOf(c).noAbnormality && !reportOf(c).hasMeasured
      )!;
      const report = JSON.parse(JSON.stringify(buildCurrentReport(model, result, measured, null)));
      expect(report.uncertainValues).toHaveLength(1);
      expect(report.impossibleValues).toBeUndefined();
      expect(report.noAbnormality).toBe(false);
      expect(reassures(report)).toBe(false);
    }
  });
});

describe('the reports of thresholds 2026-12-25.12', () => {
  const expected = (item: Case) =>
    (item.redrawn === 'same' ? reportOf(item) : item.redrawn) as Json;

  test('each is shown as it was stored, or as the engine draws it today', () => {
    const cases = before.filter(reportOf);
    expect(cases.length).toBeGreaterThan(800);
    expect(cases.every(item => item.redrawn)).toBe(true);
    expect(cases.filter(item => item.redrawn !== 'same').length).toBeGreaterThan(150);
    expect(differing(cases, expected)).toEqual([]);
  });

  test('one that is made again has the version and the rules of today', () => {
    for (const item of before.filter(reportOf).filter(({ redrawn }) => redrawn !== 'same')) {
      const report = shownOf(item);
      expect(report.thresholdsVersion).toBe('2026-12-25.13');
      expect(report.noAbnormality).toBe(false);
    }
  });
});

test('a result of EchoAlign 0.1.10 to 0.1.12 is a normal exam only when the engine says so today', () => {
  expect(older.length).toBeGreaterThanOrEqual(400);
  expect(older.filter(item => item.normal).length).toBeGreaterThan(80);
  const isNormal = ({ result }: OlderCase) =>
    (['en', 'fr'] as const).map(lang =>
      conclusionLines(buildEarlierReport('EchoAlign', result), lang).some(reassures)
    );
  const differing = older.filter(item => isNormal(item).some(said => said !== item.normal));
  // The viewer reads an abnormal ejection fraction that the page of 0.1.10 does not have.
  const isHiddenFinding = ({ name }: OlderCase) =>
    name.startsWith('hidden random') &&
    name.includes("'Left Ventricular Ejection Fraction', 'value': 3.0");
  expect(differing.filter(item => !item.normal || !isHiddenFinding(item))).toEqual([]);
});

describe('seconds, and values without a unit', () => {
  const said = (measurement: string, value: number, unit: string, more: Json = {}) => {
    const row = { site: 'Mitral Valve', measurement, value, unit, ...more };
    if (isShownImpossible(row, ECHO_REPORT_CONFIG)) {
      return 'impossible';
    }
    return isUncertain(row, ECHO_REPORT_CONFIG) ? 'uncertain' : null;
  };
  const old = { sourceNotStored: true };

  test.each([
    'Deceleration Time',
    'Time to Peak Longitudinal Strain',
    'Aortic Regurgitation Pressure Half-Time',
    'Ar-A Duration',
    'Other',
  ])('%s: seconds as milliseconds', name => {
    for (const value of [-0.18, 0, 0.0004, 0.04, 0.18]) {
      expect(said(name, value, 's', old)).toBe(said(name, value * 1000, 'ms', old));
    }
  });

  test('a short time or length is not 0', () => {
    expect(said('Isovolumic Relaxation Time', 0.04, 's')).toBeNull();
    expect(said('Other', 0.04, 'm')).toBeNull();
    expect(said('Deceleration Time', -0.18, 's')).toBe('impossible');
  });

  test('without a unit and without a known name, in an older report', () => {
    const values = [-1001, -3, 0, 3, 1000, 1001];
    expect(values.map(value => said('Other', value, '', old))).toEqual([
      'impossible',
      'uncertain',
      'uncertain',
      null,
      null,
      'impossible',
    ]);
    expect(said('LVOT/AV Velocity Ratio', -0.6, '', old)).toBe('impossible');
  });
});
