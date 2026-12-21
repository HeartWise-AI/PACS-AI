import {
  interruptedUpload,
  storedStudies,
  uploadBatchTransition,
  type FileStatus,
  type UploadBatchEvent,
  type UploadBatchItem,
  type UploadBatchState,
} from './uploadBatch';

const options = { examType: 'auto' as const, anonymize: true };
const item = (id: number, state: FileStatus['state'], studyInstanceUID?: string) =>
  ({
    id,
    name: `${id}.dcm`,
    status: { state, ...(state === 'uploading' ? { percent: 5 } : {}) },
    ...(studyInstanceUID ? { studyInstanceUID } : {}),
  }) as UploadBatchItem;
const files = (...items: UploadBatchItem[]) => ({ options, hasPdf: false, modality: null, items });

// Every kind of state; `uploading` once per answer it can give.
const STATES: Record<string, UploadBatchState> = {
  closed: { phase: 'closed' },
  choosing: { phase: 'choosing' },
  collectingClosed: { phase: 'collecting', open: false },
  collectingOpen: { phase: 'collecting', open: true },
  detecting: { phase: 'detecting', options, hasPdf: false },
  uploadingNone: { phase: 'uploading', ...files(item(1, 'uploading', 'A'), item(2, 'waiting')) },
  uploadingSome: { phase: 'uploading', ...files(item(1, 'done', 'A'), item(2, 'uploading', 'A')) },
  uploadingAll: { phase: 'uploading', ...files(item(1, 'done', 'A'), item(2, 'failed')) },
  finished: { phase: 'finished', ...files(item(1, 'done', 'A')) },
  cancelled: { phase: 'cancelled', stored: 1, total: 2 },
};

const EVENTS: Record<UploadBatchEvent['type'], UploadBatchEvent> = {
  open: { type: 'open' },
  drop: { type: 'drop' },
  nothing: { type: 'nothing' },
  start: { type: 'start', options, hasPdf: true },
  detected: { type: 'detected', modality: 'DX', items: [item(1, 'waiting')] },
  file: { type: 'file', id: 1, status: { state: 'done' } },
  pdfFound: { type: 'pdfFound', modality: 'ECG' },
  finish: { type: 'finish' },
  close: { type: 'close' },
  more: { type: 'more' },
  reset: { type: 'reset' },
};

// The phase each allowed pair leads to. Any pair not listed must change nothing.
const ALLOWED: Record<string, Partial<Record<UploadBatchEvent['type'], string>>> = {
  closed: { open: 'choosing', drop: 'collecting' },
  choosing: { drop: 'collecting', start: 'detecting', close: 'closed', reset: 'closed' },
  collectingClosed: {
    open: 'collecting',
    nothing: 'closed',
    start: 'detecting',
    close: 'closed',
    reset: 'closed',
  },
  collectingOpen: { nothing: 'choosing', start: 'detecting', close: 'closed', reset: 'closed' },
  detecting: { detected: 'uploading', close: 'closed', reset: 'closed' },
  uploadingNone: { file: 'uploading', pdfFound: 'uploading', close: 'closed', reset: 'closed' },
  uploadingSome: { pdfFound: 'uploading', close: 'cancelled', reset: 'closed' },
  uploadingAll: {
    pdfFound: 'uploading',
    finish: 'finished',
    close: 'cancelled',
    reset: 'closed',
  },
  finished: { drop: 'collecting', more: 'choosing', close: 'closed', reset: 'closed' },
  cancelled: { drop: 'collecting', more: 'choosing', close: 'closed', reset: 'closed' },
};

const PAIRS = Object.keys(STATES).flatMap(state =>
  (Object.keys(EVENTS) as Array<UploadBatchEvent['type']>).map(event => [state, event] as const)
);

test.each(PAIRS)('%s + %s', (name, type) => {
  const state = STATES[name];
  const next = uploadBatchTransition(state, EVENTS[type]);
  const expected = ALLOWED[name][type];
  if (expected) {
    expect(next).not.toBe(state);
    expect(next.phase).toBe(expected);
  } else {
    expect(next).toBe(state);
  }
});

test('a batch keeps the options it started with', () => {
  const detecting = uploadBatchTransition(STATES.choosing, EVENTS.start);
  expect(detecting).toEqual({ phase: 'detecting', options, hasPdf: true });
  expect(uploadBatchTransition(detecting, EVENTS.detected)).toEqual({
    phase: 'uploading',
    options,
    hasPdf: true,
    modality: 'DX',
    items: [item(1, 'waiting')],
  });
});

test('a drop keeps the dialog open or closed while its files are listed', () => {
  expect(uploadBatchTransition(STATES.closed, EVENTS.drop)).toEqual(STATES.collectingClosed);
  expect(uploadBatchTransition(STATES.finished, EVENTS.drop)).toEqual(STATES.collectingOpen);
  expect(uploadBatchTransition(STATES.collectingClosed, EVENTS.open)).toEqual(
    STATES.collectingOpen
  );
});

test('a cancel counts what was stored and names the studies cut short', () => {
  expect(uploadBatchTransition(STATES.uploadingSome, EVENTS.close)).toEqual({
    phase: 'cancelled',
    stored: 1,
    total: 2,
  });
  const batch: UploadBatchState = {
    phase: 'uploading',
    ...files(
      item(1, 'done', 'A'),
      item(2, 'uploading', 'B'),
      item(3, 'failed', 'C'),
      item(4, 'done', 'A'),
      item(5, 'waiting')
    ),
  };
  expect(interruptedUpload(batch)).toEqual({ studyInstanceUIDs: ['A', 'B'], fileCount: 5 });
  expect(storedStudies(batch.phase === 'uploading' ? batch.items : [])).toEqual(['A']);
  expect(interruptedUpload(STATES.finished)).toBeNull();
  expect(
    interruptedUpload({ phase: 'uploading', ...files(item(1, 'waiting'), item(2, 'failed')) })
  ).toBeNull();
});

test('a file status changes one file, and an ended file no more', () => {
  const next = uploadBatchTransition(STATES.uploadingNone, {
    type: 'file',
    id: 2,
    status: { state: 'uploading', percent: 0 },
    studyInstanceUID: 'B',
  });
  expect(next.phase === 'uploading' && next.items).toEqual([
    item(1, 'uploading', 'A'),
    { ...item(2, 'waiting'), status: { state: 'uploading', percent: 0 }, studyInstanceUID: 'B' },
  ]);
  const unknown = { type: 'file', id: 9, status: { state: 'done' } } as const;
  expect(uploadBatchTransition(next, unknown)).toBe(next);
});
