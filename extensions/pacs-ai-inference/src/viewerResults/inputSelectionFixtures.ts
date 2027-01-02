// Invented records in the format of study-service's input check
// (`pacs-ai-input-qc-v1`, cardio-agent study-service/docs/input-qc.md).
function record(maxSeries: number, requiredViews: string[], views: string[]) {
  let sent = 0;
  let droppedByLimit = 0;
  const series = views.map((viewLabel, index) => {
    const failed: string[] = [];
    if (!requiredViews.includes(viewLabel)) {
      failed.push('requiredViews');
    } else if (sent === maxSeries) {
      failed.push('maxSeries');
      droppedByLimit += 1;
    } else {
      sent += 1;
    }
    return {
      index,
      passed: !failed.length,
      reasons: failed.length ? ['Not sent'] : [],
      ...(failed.length ? { failedChecks: failed } : {}),
      seriesNumber: String(index + 1),
      modality: 'XA',
      frames: 60,
      viewLabel,
      viewConfidence: 0.97,
    };
  });
  return {
    schema: 'pacs-ai-input-qc-v1',
    policyVersion: 'invented-qc-1',
    policy: { requiredViews, minFrames: 2, modalities: ['XA'], maxSeries },
    evaluated: views.length,
    passed: sent,
    excluded: views.length - sent,
    outcome: 'partial',
    selection: { order: 'acquisition_time', withoutTime: 0, droppedByLimit },
    series,
  };
}

const L = 'Left Coronary';
const R = 'Right Coronary';

/** 9 series: 1, 2, 4 and 6 sent; 3 and 5 are another view; 7, 8 and 9 are over the limit of 4. */
export const cathEfRecord = record(4, [L], [L, L, R, L, R, L, L, L, L]);
/** 9 series, all of an accepted view: the first 6 sent, 3 over the limit of 6. */
export const deepRvRecord = record(6, [L, R], [L, L, R, L, R, L, L, L, L]);

const mixed = record(3, [L, R], [L, R, R, R, L, L, L, L, L]);
/** 9 series, all of an accepted view: 1 and 5 (left) and 2 (right) sent, the earliest 2 left and 1 right; 6 over the limit. */
export const maceRecord = {
  ...mixed,
  policy: { ...mixed.policy, viewsSent: { [L]: 2, [R]: 1 } },
  series: mixed.series.map(({ failedChecks: _failed, ...item }) =>
    [0, 1, 4].includes(item.index)
      ? { ...item, passed: true, reasons: [] }
      : { ...item, passed: false, reasons: ['Not sent'], failedChecks: ['maxSeries'] }
  ),
};
