import { compareResults, flatResult } from './compareResults';

describe('compare with latest', () => {
  test('the flag that an earlier version wrote is neither shown nor a difference', () => {
    const earlier = 'D1 mild ~20% (flagged by the model, to verify)';
    expect(compareResults({ D1: 'D1 mild ~20%' }, { D1: earlier })).toEqual({
      kind: 'flat',
      changedCount: 0,
      rows: [{ key: 'D1', latest: 'D1 mild ~20%', earlier: 'D1 mild ~20%', changed: false }],
    });
    const raw = compareResults({ a: [earlier] }, { a: [earlier] });
    expect(JSON.stringify(raw)).not.toContain('by the model');
  });

  test('what was sent of the exam is neither a row nor a difference, and flat results stay flat', () => {
    const examCoverage = {
      schema: 'pacs-ai-exam-coverage-v1',
      kind: 'partial',
      seriesRead: 4,
      seriesAnnounced: 6,
    };
    expect(
      compareResults(
        { ejection_fraction: 50, examCoverage },
        { ejection_fraction: 50, examCoverage: { ...examCoverage, kind: 'whole', seriesRead: 6 } }
      )
    ).toEqual({
      kind: 'flat',
      changedCount: 0,
      rows: [{ key: 'ejection_fraction', latest: '50', earlier: '50', changed: false }],
    });
    // Nested results: the raw panes do not show it either.
    const raw = compareResults({ a: [1], examCoverage }, { a: [2] });
    expect(raw.kind).toBe('raw');
    expect(JSON.stringify(raw)).not.toContain('examCoverage');
  });

  test('flat results give a two-column diff that marks changed values', () => {
    const comparison = compareResults(
      { diagnosis: 'abnormal', probability: 0.71, note: null },
      { diagnosis: 'normal', probability: 0.71, extra: true }
    );
    expect(comparison).toEqual({
      kind: 'flat',
      changedCount: 3,
      rows: [
        { key: 'diagnosis', latest: 'abnormal', earlier: 'normal', changed: true },
        { key: 'probability', latest: '0.71', earlier: '0.71', changed: false },
        { key: 'note', latest: 'null', earlier: '—', changed: true },
        { key: 'extra', latest: '—', earlier: 'true', changed: true },
      ],
    });
  });

  test('a JSON object serialised in the diagnosis string is compared field by field', () => {
    const panEcho = (lvef: string) => ({
      diagnosis: JSON.stringify({ 'Left ventricular (LV) ejection fraction': lvef }),
      predictions: { lvef: 1 },
    });
    expect(flatResult(panEcho('58 %'))).toEqual({
      'Left ventricular (LV) ejection fraction': '58 %',
    });
    const comparison = compareResults(panEcho('58 %'), panEcho('52 %'));
    expect(comparison.kind).toBe('flat');
    expect(comparison.kind === 'flat' && comparison.changedCount).toBe(1);
  });

  test('nested results are shown as two raw JSON panes', () => {
    const comparison = compareResults({ predictions: { a: 1 } }, { predictions: { a: 2 } });
    expect(comparison).toEqual({
      kind: 'raw',
      latest: JSON.stringify({ predictions: { a: 1 } }, null, 2),
      earlier: JSON.stringify({ predictions: { a: 2 } }, null, 2),
    });
  });
});
