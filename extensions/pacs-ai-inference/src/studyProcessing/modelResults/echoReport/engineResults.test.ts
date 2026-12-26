// The results that the Python engine stores for 980 invented exams, and what it draws today for 840 of its previous
// version (__fixtures__/engineResults.py makes both files; no patient data). The viewer has to assemble the same reports.
import { readFileSync } from 'fs';
import { join } from 'path';
import { brotliDecompressSync } from 'zlib';
import { buildCurrentReport, reassures } from './currentReport';
import {
  ECHO_REPORT_CONFIG,
  NOT_LISTED,
  conclusionLines,
  type EchoStructuredReport,
} from './echoReport';
import type { Family } from './readResult';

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
