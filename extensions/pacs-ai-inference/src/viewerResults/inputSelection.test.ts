import { describeInputSelection, parseInputSelection } from './inputSelection';
import { cathEfRecord, deepRvRecord } from './inputSelectionFixtures';
import type { ResultInputSeries } from './types';

const uids = Array.from({ length: 9 }, (_, index) => `1.2.3.${index + 1}`);
const loaded: ResultInputSeries[] = uids.map((seriesInstanceUID, index) => ({
  seriesInstanceUID,
  seriesNumber: String(index + 1),
  description: `Run ${index + 1}`,
  acquiredAt: `2024-05-06 10:0${index}`,
}));

describe('parseInputSelection', () => {
  test('reads what the input check kept and why it left series out', () => {
    expect(parseInputSelection({ ejection_fraction: 50, qc: cathEfRecord })).toMatchObject({
      evaluated: 9,
      used: 4,
      maxSeries: 4,
      overLimit: 3,
      earliestKept: true,
      leftOut: { requiredViews: 2 },
    });
  });

  test('does not say that the earliest were kept when the record does not', () => {
    // Records older than the acquisition-time rule kept the first in dispatch order.
    const { selection: _selection, ...older } = cathEfRecord;
    expect(parseInputSelection({ qc: older })?.earliestKept).toBe(false);
    expect(
      parseInputSelection({ qc: { ...cathEfRecord, selection: { order: 'dispatch' } } })
        ?.earliestKept
    ).toBe(false);
  });

  test('does not say that the earliest were kept when a series has no time', () => {
    const selection = { ...cathEfRecord.selection, withoutTime: 8 };
    expect(parseInputSelection({ qc: { ...cathEfRecord, selection } })?.earliestKept).toBe(false);
  });

  test('tells a view that was not determined from one the model does not use', () => {
    const series = cathEfRecord.series.map(item =>
      item.index === 2 ? { ...item, viewLabel: undefined } : item
    );
    expect(parseInputSelection({ qc: { ...cathEfRecord, series } })?.leftOut).toEqual({
      requiredViews: 1,
      viewUnknown: 1,
    });
  });

  test('counts a check it does not know as another reason', () => {
    const series = [
      { index: 0, passed: true, reasons: [] },
      { index: 1, passed: false, reasons: ['x'], failedChecks: ['newCheck'] },
    ];
    expect(
      parseInputSelection({ qc: { schema: 'pacs-ai-input-qc-v1', passed: 1, series } })
    ).toMatchObject({ used: 1, evaluated: 2, leftOut: { other: 1 } });
  });

  test.each([
    ['no result', null],
    ['a list', [1]],
    ['no record', { ejection_fraction: 50 }],
    ["a model's own qc field", { qc: { quality: 'good', series: [] } }],
    ['no series', { qc: { ...cathEfRecord, series: undefined } }],
    ['counts that disagree with the series', { qc: { ...cathEfRecord, passed: 9 } }],
    ['nothing passed', { qc: { ...cathEfRecord, passed: 0, series: [] } }],
  ])('is null for %s', (_name, value) => {
    expect(parseInputSelection(value)).toBeNull();
  });
});

describe('describeInputSelection', () => {
  const selection = parseInputSelection({ qc: cathEfRecord })!;

  test('names the series used by their position in the dispatched list', () => {
    const described = describeInputSelection(selection, uids, loaded);
    expect(described).toMatchObject({
      total: 9,
      beforeCheck: 0,
      acquiredFrom: '2024-05-06 10:00',
      acquiredTo: '2024-05-06 10:05',
    });
    expect(described.series.map(series => series.seriesInstanceUID)).toEqual([
      uids[0],
      uids[1],
      uids[3],
      uids[5],
    ]);
    expect(described.series[0]).toMatchObject({
      seriesNumber: '1',
      description: 'Run 1',
      viewLabel: 'Left Coronary',
    });
  });

  test('uses the series number for an automatic run, which reports no list', () => {
    const described = describeInputSelection(selection, null, loaded);
    expect(described.total).toBe(9);
    expect(described.series[2].seriesInstanceUID).toBe(uids[3]);
  });

  test('never links a series whose number disagrees or is not unique', () => {
    const described = describeInputSelection(
      selection,
      [...uids].reverse(),
      loaded.map(series => ({ ...series, seriesNumber: '1' }))
    );
    expect(described.series.slice(1).map(series => series.seriesInstanceUID)).toEqual([
      null,
      null,
      null,
    ]);
    expect(described.acquiredFrom).toBeNull();
  });

  test('counts dispatched series that never reached the check', () => {
    expect(describeInputSelection(selection, [...uids, '1.2.3.10'], loaded)).toMatchObject({
      total: 10,
      beforeCheck: 1,
    });
  });

  test('reads a six-series model', () => {
    const six = parseInputSelection({ qc: deepRvRecord })!;
    expect(describeInputSelection(six, uids, loaded).series).toHaveLength(6);
  });
});
