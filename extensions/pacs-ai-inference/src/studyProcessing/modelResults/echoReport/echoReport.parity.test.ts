// Parity of the TypeScript port with pacs-ai-backend model-examples/PanEcho/utils/echo_report.py.
// __fixtures__/parityCases.json holds synthetic inputs (no identifiers) and the Python output of
// build_report() for each; regenerate it with the Python module when the thresholds change.
import cases from './__fixtures__/parityCases.json';
import thresholds from './echo_report_thresholds.json';
import { buildReport } from './echoReport';
import { withNamedClassPercentages, type EnginePercentage } from './__fixtures__/enginePercentages';

const PAN_ECHO_LA: EnginePercentage = {
  concept: 'laSize',
  en: 'Moderate or severe LA enlargement',
  fr: 'Dilatation OG modérée ou sévère',
  engine: 90,
  viewer: 70,
};
const ECHO_ALIGN_LA: EnginePercentage = {
  concept: 'laSize',
  en: 'Moderate LA enlargement',
  fr: 'Dilatation OG modérée',
  engine: 90,
  viewer: 60,
};
// The only cases where the viewer does not say what the Python engine says.
const ENGINE_PERCENTAGES: Record<string, EnginePercentage[]> = {
  'panecho-positive-sr-tavi': [PAN_ECHO_LA],
  'panecho-positive-no-sr': [PAN_ECHO_LA],
  'echoalign-positive-sr-tavi': [ECHO_ALIGN_LA],
  'echoalign-positive-no-sr': [ECHO_ALIGN_LA],
};

// JSON round trip drops undefined fields, as the Python output has no undefined.
function normalise(value: unknown): unknown {
  return JSON.parse(JSON.stringify(value, (_key, item) => (item === undefined ? null : item)));
}

function stripNulls(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripNulls);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) {
      if (item !== null) out[key] = stripNulls(item);
    }
    return out;
  }
  return value;
}

describe('echo report parity with the Python engine', () => {
  it('uses the same thresholds version as the fixtures', () => {
    for (const testCase of cases as { expected: { thresholdsVersion: string } }[]) {
      expect(testCase.expected.thresholdsVersion).toBe(thresholds.version);
    }
  });

  it.each((cases as { name: string }[]).map(c => [c.name, c] as const))('%s', (name, testCase) => {
    const c = testCase as unknown as {
      model: string | null;
      result: unknown;
      measured: unknown;
      sex: string | null;
      expected: unknown;
    };
    const actual = buildReport(c.model, c.result, c.measured, c.sex);
    const expected = withNamedClassPercentages(c.expected, ENGINE_PERCENTAGES[name] ?? []);
    expect(stripNulls(normalise(actual))).toEqual(stripNulls(normalise(expected)));
  });
});
