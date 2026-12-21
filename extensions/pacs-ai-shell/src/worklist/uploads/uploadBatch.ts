import type { UploadModality } from '@pacs-ai/extension-core/src/utils/uploadModalities';
import type { EcgPdfRejectReason } from './ecgPdf';
import type { UploadFailure } from './uploadsModel';

// The upload dialog and its batch of files, as one state. It changes only
// through uploadBatchTransition().

/** Exam type of the upload: detected (default) or chosen by the user. */
export type ExamTypeChoice = 'auto' | UploadModality;

export type PdfFailure = 'badPdf' | EcgPdfRejectReason;

export type FileStatus =
  | { state: 'waiting' }
  | { state: 'uploading'; percent: number }
  | { state: 'done' }
  | {
      state: 'failed';
      failure: UploadFailure | 'badImage' | PdfFailure | 'anonymizeFailed';
      detail?: string;
    };

export interface UploadBatchItem {
  id: number;
  name: string;
  status: FileStatus;
  /** Known once the file is sent; null when it could not be read from it. */
  studyInstanceUID?: string | null;
}

/** What the user asked for, fixed when the batch starts. */
export interface UploadBatchOptions {
  examType: ExamTypeChoice;
  anonymize: boolean;
}

interface BatchFiles {
  options: UploadBatchOptions;
  hasPdf: boolean;
  /** Exam type of the generated studies; null when there is none. */
  modality: string | null;
  items: UploadBatchItem[];
}

export type UploadBatchState =
  | { phase: 'closed' }
  // The dialog is open and asks for files.
  | { phase: 'choosing' }
  // Files were dropped and are being listed; the dialog may still be closed.
  | { phase: 'collecting'; open: boolean }
  // The exam type is being read from the first image.
  | { phase: 'detecting'; options: UploadBatchOptions; hasPdf: boolean }
  | ({ phase: 'uploading' } & BatchFiles)
  | ({ phase: 'finished' } & BatchFiles)
  // Cancelled after some files were stored: their studies are incomplete.
  | { phase: 'cancelled'; stored: number; total: number };

export type UploadBatchEvent =
  | { type: 'open' }
  | { type: 'drop' }
  // The drop had no usable file, or could not be read.
  | { type: 'nothing' }
  | { type: 'start'; options: UploadBatchOptions; hasPdf: boolean }
  | { type: 'detected'; modality: string | null; items: UploadBatchItem[] }
  | { type: 'file'; id: number; status: FileStatus; studyInstanceUID?: string | null }
  // A file turned out to be a PDF; `modality` is the batch's when it had none.
  | { type: 'pdfFound'; modality: string }
  | { type: 'finish' }
  // Cancel while files are uploading, Close otherwise.
  | { type: 'close' }
  | { type: 'more' }
  // The user may no longer upload.
  | { type: 'reset' };

export const CLOSED_BATCH: UploadBatchState = { phase: 'closed' };

const isFinal = ({ status }: UploadBatchItem) =>
  status.state === 'done' || status.state === 'failed';

const storedCount = (items: UploadBatchItem[]) =>
  items.filter(item => item.status.state === 'done').length;

/** The next state; the same object when the event does not apply to the state. */
export function uploadBatchTransition(
  state: UploadBatchState,
  event: UploadBatchEvent
): UploadBatchState {
  if (event.type === 'reset') {
    return state.phase === 'closed' ? state : CLOSED_BATCH;
  }
  switch (state.phase) {
    case 'closed':
      switch (event.type) {
        case 'open':
          return { phase: 'choosing' };
        case 'drop':
          return { phase: 'collecting', open: false };
        default:
          return state;
      }
    case 'choosing':
      switch (event.type) {
        case 'drop':
          return { phase: 'collecting', open: true };
        case 'start':
          return { phase: 'detecting', options: event.options, hasPdf: event.hasPdf };
        case 'close':
          return CLOSED_BATCH;
        default:
          return state;
      }
    case 'collecting':
      switch (event.type) {
        case 'open':
          return state.open ? state : { phase: 'collecting', open: true };
        case 'nothing':
          return state.open ? { phase: 'choosing' } : CLOSED_BATCH;
        case 'start':
          return { phase: 'detecting', options: event.options, hasPdf: event.hasPdf };
        case 'close':
          return CLOSED_BATCH;
        default:
          return state;
      }
    case 'detecting':
      switch (event.type) {
        case 'detected':
          return {
            phase: 'uploading',
            options: state.options,
            hasPdf: state.hasPdf,
            modality: event.modality,
            items: event.items,
          };
        case 'close':
          return CLOSED_BATCH;
        default:
          return state;
      }
    case 'uploading':
      switch (event.type) {
        case 'file': {
          const current = state.items.find(item => item.id === event.id);
          // How a file ended does not change any more.
          if (!current || isFinal(current)) {
            return state;
          }
          const next: UploadBatchItem = {
            ...current,
            status: event.status,
            ...(event.studyInstanceUID === undefined
              ? {}
              : { studyInstanceUID: event.studyInstanceUID }),
          };
          return { ...state, items: state.items.map(item => (item === current ? next : item)) };
        }
        case 'pdfFound':
          return state.hasPdf && state.modality
            ? state
            : { ...state, hasPdf: true, modality: state.modality ?? event.modality };
        case 'finish':
          return state.items.every(isFinal) ? { ...state, phase: 'finished' } : state;
        case 'close': {
          const stored = storedCount(state.items);
          return stored > 0
            ? { phase: 'cancelled', stored, total: state.items.length }
            : CLOSED_BATCH;
        }
        default:
          return state;
      }
    case 'finished':
    case 'cancelled':
      switch (event.type) {
        case 'drop':
          return { phase: 'collecting', open: true };
        case 'more':
          return { phase: 'choosing' };
        case 'close':
          return CLOSED_BATCH;
        default:
          return state;
      }
  }
}

const uniqueStudies = (items: UploadBatchItem[]): string[] => [
  ...new Set(items.flatMap(item => (item.studyInstanceUID ? [item.studyInstanceUID] : []))),
];

/** Studies with at least one file stored, in the order of the files. */
export function storedStudies(items: UploadBatchItem[]): string[] {
  return uniqueStudies(items.filter(item => item.status.state === 'done'));
}

export interface InterruptedUpload {
  /** Without the files whose study could not be read from them. */
  studyInstanceUIDs: string[];
  /** Files of the whole batch. */
  fileCount: number;
}

/**
 * What stopping the batch now leaves incomplete: the studies with a file
 * stored, or on its way (the server may keep it although the request is
 * aborted). Null when nothing was sent.
 */
export function interruptedUpload(state: UploadBatchState): InterruptedUpload | null {
  if (state.phase !== 'uploading') {
    return null;
  }
  const sent = state.items.filter(
    ({ status }) => status.state === 'done' || status.state === 'uploading'
  );
  return sent.length > 0
    ? { studyInstanceUIDs: uniqueStudies(sent), fileCount: state.items.length }
    : null;
}
