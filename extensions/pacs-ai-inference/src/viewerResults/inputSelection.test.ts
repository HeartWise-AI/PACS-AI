import { describeInputSelection, parseInputSelection } from './inputSelection';
import { cathEfRecord, deepRvRecord, maceRecord } from './inputSelectionFixtures';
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
      keptPerArtery: false,
      leftOut: { requiredViews: 2 },
    });
  });

  test('a number of series of each artery is the earliest of each, unless one artery only was sent', () => {
    expect(parseInputSelection({ qc: maceRecord })).toMatchObject({
      used: 3,
      overLimit: 6,
      earliestKept: true,
      keptPerArtery: true,
    });
    const series = maceRecord.series.map(item => ({ ...item, viewLabel: 'Left Coronary' }));
    expect(parseInputSelection({ qc: { ...maceRecord, series } })?.keptPerArtery).toBe(false);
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
      parseInputSelection({
        qc: { schema: 'pacs-ai-input-qc-v1', evaluated: 2, passed: 1, excluded: 1, series },
      })
    ).toMatchObject({ used: 1, evaluated: 2, leftOut: { other: 1 } });
  });

  const edited = (index: number, change: object) => ({
    qc: {
      ...cathEfRecord,
      series: cathEfRecord.series.map(item =>
        item.index === index ? { ...item, ...change } : item
      ),
    },
  });
  const none = cathEfRecord.series.map(item => ({
    ...item,
    passed: false,
    failedChecks: ['requiredViews'],
  }));

  test('reads a series number stored as a number', () => {
    expect(parseInputSelection(edited(3, { seriesNumber: 4 }))?.series[3].seriesNumber).toBe('4');
  });

  test('reads a check that no series passed: none was sent', () => {
    const qc = { ...cathEfRecord, passed: 0, excluded: 9, series: none };
    expect(parseInputSelection({ qc })).toMatchObject({
      evaluated: 9,
      used: 0,
      leftOut: { requiredViews: 9 },
    });
  });

  test.each([
    [['PCI', 'POST_PCI'], { excludeStatuses: 5 }],
    [['POST_PCI'], { excludeStatuses: 5 }],
    [['diagnostic'], { other: 5 }],
    [['PCI', 'calibration'], { other: 5 }],
    [undefined, { other: 5 }],
  ])(
    'names the runs of an angioplasty only when they are what was left out: %s',
    (statuses, leftOut) => {
      const series = cathEfRecord.series.map(item =>
        item.passed ? item : { ...item, failedChecks: ['excludeStatuses'] }
      );
      const policy = { ...cathEfRecord.policy, excludeStatuses: statuses };
      expect(parseInputSelection({ qc: { ...cathEfRecord, policy, series } })?.leftOut).toEqual(
        leftOut
      );
    }
  );

  test.each([
    ['no result', null],
    ['a list', [1]],
    ['no record', { ejection_fraction: 50 }],
    ["a model's own qc field", { qc: { quality: 'good', series: [] } }],
    ['a later schema', { qc: { ...cathEfRecord, schema: 'pacs-ai-input-qc-v2' } }],
    ['no series', { qc: { ...cathEfRecord, series: undefined } }],
    [
      'an empty check',
      { qc: { ...cathEfRecord, evaluated: 0, passed: 0, excluded: 0, series: [] } },
    ],
    ['counts that disagree with the series', { qc: { ...cathEfRecord, passed: 9 } }],
    [
      'more series evaluated than listed',
      { qc: { ...cathEfRecord, series: cathEfRecord.series.filter(item => item.passed) } },
    ],
    ['another count left out', { qc: { ...cathEfRecord, excluded: 4 } }],
    ['no count evaluated', { qc: { ...cathEfRecord, evaluated: undefined } }],
    ['a position before the first', edited(0, { index: -1 })],
    ['the same position twice', edited(1, { index: 0 })],
    ['a series sent that failed a check', edited(0, { failedChecks: ['requiredViews'] })],
    ['a limit reached that is not given', { qc: { ...cathEfRecord, policy: {} } }],
    ['a limit that is not one', { qc: { ...cathEfRecord, policy: { maxSeries: -1 } } }],
    ['more sent than the limit', { qc: { ...cathEfRecord, policy: { maxSeries: 3 } } }],
    ['a limit reached before it is', { qc: { ...cathEfRecord, policy: { maxSeries: 5 } } }],
  ])('is null for %s', (_name, value) => {
    expect(parseInputSelection(value)).toBeNull();
  });

  test('is null when the run was given fewer series than the check says', () => {
    expect(parseInputSelection({ qc: cathEfRecord }, uids)).not.toBeNull();
    expect(parseInputSelection({ qc: cathEfRecord }, null)).not.toBeNull();
    expect(parseInputSelection({ qc: cathEfRecord }, uids.slice(0, 8))).toBeNull();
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

  const linked = (dispatched: string[] | null, known: ResultInputSeries[]) =>
    describeInputSelection(selection, dispatched, known).series.map(
      series => series.seriesInstanceUID
    );

  test('never links a series whose number disagrees', () => {
    const known = loaded.map(series => ({ ...series, seriesNumber: '10' }));
    expect(linked(uids, known)).toEqual([null, null, null, null]);
    expect(describeInputSelection(selection, uids, known).acquiredFrom).toBeNull();
  });

  test('never links by a number that two loaded series, or two of the record, have', () => {
    const twice = [...loaded, { ...loaded[3], seriesInstanceUID: '1.2.3.40' }];
    expect(linked(null, twice)).toEqual([uids[0], uids[1], null, uids[5]]);
    const series = selection.series.map(item =>
      item.index === 8 ? { ...item, seriesNumber: '4' } : item
    );
    expect(
      describeInputSelection({ ...selection, series }, null, loaded).series[2].seriesInstanceUID
    ).toBeNull();
  });

  describe('when a series was dropped before the check, so that positions do not hold', () => {
    const first: ResultInputSeries = { ...loaded[0], seriesInstanceUID: '1.2.3.0' };

    test('links by the number, not by the position', () => {
      const known = [{ ...first, seriesNumber: '20' }, ...loaded];
      expect(linked(['1.2.3.0', ...uids], known)).toEqual([uids[0], uids[1], uids[3], uids[5]]);
    });

    test.each([
      ['has no number', [{ ...first, seriesNumber: null }, ...loaded]],
      ['is not loaded', loaded],
      [
        'has the number of one that was sent',
        [{ ...first, seriesNumber: '1' }, ...loaded.slice(1)],
      ],
    ])('links nothing when a series of the run %s', (_name, known) => {
      const described = describeInputSelection(selection, ['1.2.3.0', ...uids], known);
      expect(described.series.map(series => series.seriesInstanceUID)).toEqual([
        null,
        null,
        null,
        null,
      ]);
      expect(described.series[0]).toMatchObject({ seriesNumber: '1', viewLabel: 'Left Coronary' });
      expect(described).toMatchObject({ beforeCheck: 1, acquiredFrom: null, acquiredTo: null });
    });
  });

  test('links by the position only a series known under the same number', () => {
    const known = loaded.map((series, index) =>
      index === 0 ? { ...series, seriesNumber: null } : series
    );
    expect(linked(uids, known)).toEqual([null, uids[1], uids[3], uids[5]]);
    expect(linked(uids, loaded.slice(1))).toEqual([null, uids[1], uids[3], uids[5]]);
  });

  test('lists series without a number last', () => {
    const numbers: Record<number, string | null> = { 0: null, 1: '10', 3: 'A', 5: '2' };
    const series = selection.series.map(item => ({
      ...item,
      seriesNumber: item.passed ? numbers[item.index] : item.seriesNumber,
    }));
    expect(
      describeInputSelection({ ...selection, series }, null, []).series.map(
        item => item.seriesNumber
      )
    ).toEqual(['2', '10', null, 'A']);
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
