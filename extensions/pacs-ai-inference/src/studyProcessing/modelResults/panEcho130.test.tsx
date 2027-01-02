import React from 'react';
import { render } from '@testing-library/react';
import { buildPanEchoReport, PanEchoResult } from './PanEchoResult';
import { getPanEchoClipsUsed, parsePanEchoResultPayload } from './panEchoContract';
import { resolveModelResultRenderer } from './modelResultRendererRegistry';
import { parseEchoSrResultPayload } from './echoSrContract';
import { echoSrResultFixtures } from './echoSrFixtures';
// What the JSON handler of the PanEcho 1.3.0 image answers for synthetic head
// outputs and synthetic clip headers; no patient, no weights.
import { ECHO_REPORT_CONFIG } from './echoReport/echoReport';
import results from './panEcho130Fixtures.json';
import { withNamedClassPercentages } from './echoReport/__fixtures__/enginePercentages';

let mockLanguage = 'en-US';
jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (_key: string, options: Record<string, unknown> = {}) =>
      String(options.defaultValue ?? '').replace(/\{\{(\w+)\}\}/g, (_m, name) =>
        String(options[name] ?? '')
      ),
    i18n: { language: mockLanguage },
  }),
}));

beforeEach(() => {
  mockLanguage = 'en-US';
});

function show(result: unknown, measured: unknown = null) {
  const resolved = resolveModelResultRenderer({
    modelName: 'PanEcho',
    modelVersion: '1.3.0',
    result,
  });
  if (resolved.kind !== 'panecho') {
    throw new Error(`rendered as ${resolved.kind}`);
  }
  const { container } = render(
    <PanEchoResult
      payload={resolved.payload}
      modelName="PanEcho"
      modelVersion="1.3.0"
      status="completed"
      measured={measured ? parseEchoSrResultPayload(measured) : null}
    />
  );
  const text = (testId: string) =>
    container.querySelector(`[data-testid="${testId}"]`)?.textContent ?? null;
  return { container, text };
}

// The Python report has nulls where this one has nothing (see echoReport.parity.test.ts).
const withoutNulls = (value: unknown): unknown =>
  Array.isArray(value)
    ? value.map(withoutNulls)
    : value && typeof value === 'object'
      ? Object.fromEntries(
          Object.entries(value)
            .filter(([, item]) => item !== null && item !== undefined)
            .map(([key, item]) => [key, withoutNulls(item)])
        )
      : value;

describe('PanEcho 1.3.0', () => {
  test('the viewer builds the structured report the model built, but for the percentage of four lines', () => {
    const payload = parsePanEchoResultPayload(results.completed)!;
    const line = (concept: string, en: string, fr: string) => ({
      concept,
      en,
      fr,
      engine: 90,
      viewer: 80,
      probability: results.completed.predictions['LV size'][0],
    });
    const expected = withNamedClassPercentages(results.completed.structuredReport, [
      line('lvSize', 'Mild LV dilation', 'Dilatation VG légère'),
      line(
        'lvSystolic',
        'Mildly reduced LV systolic function',
        'Fonction systolique VG légèrement réduite'
      ),
      line('rvSize', 'Moderate or severe RV dilation', 'Dilatation VD modérée ou sévère'),
      line('laSize', 'Mild LA enlargement', 'Dilatation OG légère'),
    ]);
    // The stored result keeps the version of the rules it was made with; the later ones change
    // EchoAlign lines and the sentence of a conclusion without a finding only.
    expect(withoutNulls(buildPanEchoReport(payload))).toEqual(
      withoutNulls({
        ...expected,
        thresholdsVersion: ECHO_REPORT_CONFIG.version,
        noAbnormalityText: null,
        conclusionSources: { measured: false, ai: true },
      })
    );
  });

  test('every output of the model is shown', () => {
    const { container, text } = show(results.completed);
    const outputs = Object.keys(JSON.parse(results.completed.diagnosis));
    expect(outputs).toHaveLength(40);
    // Aortic stenosis and the AV peak velocity are in the screening block.
    expect(container.querySelectorAll('[data-testid="echo-report-ai-row"]')).toHaveLength(38);
    expect(text('echo-report-as-severe')).toContain('10 %');
    expect(text('echo-report-as-any')).toContain('90 %');
    expect(text('echo-report-as-calibrated')).not.toBeNull();
    expect(text('echo-report-as-vmax-uncorrected')).toContain('2.7');
    expect(text('echo-report-ai-lv')).toContain('47.3 %');
    // Its yes/no outputs are named 1.0 and 0.0.
    expect(text('echo-report-ai-lv')).toContain('tract gradientFlagged');
  });

  test('tells which clips the estimates come from', () => {
    expect(show(results.completed).text('panecho-clips-used')).toBe(
      'Clips used: 4 of 5 (A2C 1, A4C 2, PLAX 1)'
    );
    expect(
      getPanEchoClipsUsed(parsePanEchoResultPayload({ predictions: { value: 1 } })!)
    ).toBeNull();
  });

  test.each([
    ['skippedTee', 'transesophageal echo is not supported'],
    ['skippedNoStandardViews', 'no standard transthoracic view (A2C, A4C, A5C, PLAX, PSAX)'],
    ['skippedNoClips', 'no usable video clips'],
    ['failed', 'the model reported an error'],
  ] as const)('%s: says why there are no estimates, never "no abnormality"', (name, reason) => {
    const alone = show(results[name]);
    expect(alone.text('panecho-not-run')).toBe(`No PanEcho estimates: ${reason}.`);
    expect(alone.text('echo-structured-report')).toBeNull();
    expect(alone.text('panecho-clips-used')).toBeNull();

    const measured = show(results[name], echoSrResultFixtures.severeGe);
    expect(measured.text('panecho-not-run')).toContain(reason);
    expect(measured.text('echo-report-conclusion')).toContain('Severe aortic stenosis');

    const report = buildPanEchoReport(parsePanEchoResultPayload(results[name])!);
    expect(report.noAbnormality).toBe(false);
    expect(report.noAbnormalityText?.en).toContain(reason);
  });

  test('the reason is in French for a French viewer', () => {
    mockLanguage = 'fr';
    expect(show(results.skippedNoStandardViews).text('panecho-not-run')).toContain(
      'aucune coupe transthoracique standard'
    );
  });

  test.each([
    ['no diagnosis', { predictions: {}, diagnosis: null }],
    ['an empty diagnosis', { predictions: {}, diagnosis: '{}' }],
    ['another error text', { predictions: {}, diagnosis: 'Error: CUDA out of memory' }],
    ['only unknown outputs', { predictions: { 'Future output': 1 }, diagnosis: '{}' }],
    ['only empty outputs', { predictions: { 'LV size': null }, diagnosis: '{}' }],
  ])('%s is not a study without abnormality', (_name, result) => {
    // The measured values of a study whose ejection fraction is normal.
    const normalSr = {
      summary: { lvef: { value: 60, unit: '%' } },
      measurements: [
        {
          site: 'Left Ventricle',
          measurement: 'Left Ventricular Ejection Fraction',
          value: 60,
          unit: '%',
        },
      ],
    };
    const payload = parsePanEchoResultPayload(result)!;
    for (const measured of [null, normalSr]) {
      const report = buildPanEchoReport(payload, measured as never);
      expect(report.noAbnormality).toBe(false);
      expect(report.noAbnormalityText?.en).toContain('the model returned no estimate');
    }
    expect(show(result).text('panecho-not-run')).toBe(
      'No PanEcho estimates: the model returned no estimate.'
    );
  });

  test('ignores a blank skip code and impossible clip counts', () => {
    const { completed } = results;
    const withSelection = (selection: Record<string, unknown>) =>
      show({ ...completed, viewSelection: { ...completed.viewSelection, ...selection } });
    const blank = withSelection({ skipReason: ' ', usedViewCounts: { A4C: 2, PLAX: 0, X: null } });
    expect(blank.text('panecho-not-run')).toBeNull();
    expect(blank.text('panecho-clips-used')).toBe('Clips used: 4 of 5 (A4C 2)');
    expect(withSelection({ clipsUsed: NaN }).text('panecho-clips-used')).toBeNull();
  });

  test('yes/no outputs are worded; missing ones and measurements of 0 or 1 are not', () => {
    const { container } = show({
      diagnosis: JSON.stringify({
        'Elevated LV outflow tract pressure': '1.0',
        'Elevated RA pressure': '0.0',
      }),
      predictions: { 'LV size': null, "E/e' ratio": 1, 'LV stroke volume': 0 },
    });
    const rows = Object.fromEntries(
      Array.from(container.querySelectorAll('[data-testid="echo-report-ai-row"]')).map(row => [
        row.querySelector('dt')?.textContent,
        row.querySelector('dd')?.firstChild?.textContent,
      ])
    );
    expect(rows).toEqual({
      'Elevated LV outflow tract gradient': 'Flagged',
      'Elevated RA pressure': 'Not flagged',
      'LV size': '—',
      "E/e' ratio": '1.0',
      'LV stroke volume': '0.0 mL',
    });
  });

  test.each(['1.1.5', '1.2.0', '1.3.0', '1.3.4'])('%s has the structured report', modelVersion => {
    expect(
      resolveModelResultRenderer({ modelName: 'PanEcho', modelVersion, result: results.completed })
        .kind
    ).toBe('panecho');
  });
});
