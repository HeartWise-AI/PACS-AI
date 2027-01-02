import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { Button } from '@pacs-ai/ui';
import uploadsRepository from '@pacs-ai/extension-core/src/api/uploadsRepository';
import { useUserAccess } from '@pacs-ai/extension-core/src/hooks/useUserAccess';
import Modal from '../../components/Modal';
import { openModals } from '../../components/modalKeyboard';
import {
  canUploadStudies,
  classifyUploadFailure,
  isDicomPart10,
  uploadFailureMessage,
} from './uploadsModel';
import {
  decodeImageFile,
  detectImageModality,
  isPlainImage,
  newUploadStudy,
  secondaryCaptureFile,
  type UploadStudyIds,
} from './imageToDicom';
import { encapsulatedPdfFile, isPdfBuffer, isPdfFile, PDF_MODALITY } from './pdfToDicom';
import { readStudyInstanceUID } from './dicomStudyUid';
import {
  anonymizeDicom,
  newAnonymizationSession,
  withDicomModality,
  type AnonymizationSession,
} from './anonymizeDicom';
import { prepareEcgPdfForUpload } from './ecgPdf';
import {
  UPLOAD_MODALITIES,
  UPLOAD_MODALITY_LABELS,
  type UploadModality,
} from '@pacs-ai/extension-core/src/utils/uploadModalities';
import { collectDroppedFiles, dragHasFiles } from './droppedFiles';
import {
  CLOSED_BATCH,
  hasSentFiles,
  storedStudies,
  uploadBatchTransition,
  type ExamTypeChoice,
  type FileStatus,
  type PdfFailure,
  type UploadBatchEvent,
  type UploadBatchState,
} from './uploadBatch';

/** One file of the batch and how to convert it; its status is in the batch state. */
interface UploadItem {
  id: number;
  file: File;
  /** Set for plain images: converted into this study before upload. */
  image?: { study: UploadStudyIds; instanceNumber: number; modality: string };
  /** Set for validated ECG PDFs: converted into an Encapsulated PDF (ECG) study before upload. */
  pdf?: { study: UploadStudyIds; instanceNumber: number };
}

/** Files uploaded at the same time. */
const CONCURRENCY = 3;

function readFile(file: File): Promise<ArrayBuffer> {
  if (typeof file.arrayBuffer === 'function') {
    return file.arrayBuffer();
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(file);
  });
}

/** The image as a Secondary Capture file; null when it cannot be decoded. */
async function convertImage(
  file: File,
  image: NonNullable<UploadItem['image']>
): Promise<ArrayBuffer | null> {
  try {
    return secondaryCaptureFile(await decodeImageFile(file), { ...image, description: file.name });
  } catch (error) {
    return null;
  }
}

/**
 * The file as uploaded: de-identified when asked, with the exam type the user
 * chose; null when it cannot be read (it is then not uploaded).
 */
function prepareDicomOrNull(
  buffer: ArrayBuffer,
  session: AnonymizationSession | null,
  modality: UploadModality | null
): ArrayBuffer | null {
  try {
    if (session) {
      return anonymizeDicom(buffer, session, { modality: modality ?? undefined });
    }
    return modality ? withDicomModality(buffer, modality) : buffer;
  } catch (error) {
    return null;
  }
}

/**
 * The exam type of a batch of images: the user's choice, else read from its
 * first image (DX if unreadable).
 */
async function detectBatchModality(files: File[], chosen: UploadModality | null): Promise<string> {
  // DOC is not an imaging modality for generated Secondary Capture instances.
  if (chosen && chosen !== 'DOC') {
    return chosen;
  }
  const first = files.find(file => isPlainImage(file) && !isPdfFile(file));
  if (!first) {
    return 'OT';
  }
  try {
    return detectImageModality(first.name, await decodeImageFile(first));
  } catch (error) {
    return 'DX';
  }
}

/**
 * Validate ECG layout, optionally scrub PDF text/metadata, then wrap as
 * Encapsulated PDF. Rejects non-ECG PDFs before upload.
 * Never puts the source filename in Series Description (ECG PDF names often carry PHI).
 */
async function convertPdf(
  buffer: ArrayBuffer,
  pdf: NonNullable<UploadItem['pdf']>,
  anonymizePdf: boolean
): Promise<{ ok: true; buffer: ArrayBuffer } | { ok: false; failure: PdfFailure; detail: string }> {
  if (!isPdfBuffer(buffer)) {
    return { ok: false, failure: 'badPdf', detail: 'Not a PDF file' };
  }
  const prepared = await prepareEcgPdfForUpload(buffer, anonymizePdf);
  if (!prepared.ok) {
    return { ok: false, failure: prepared.reason, detail: prepared.message };
  }
  try {
    return { ok: true, buffer: encapsulatedPdfFile(prepared.pdf, pdf) };
  } catch (error) {
    return { ok: false, failure: 'badPdf', detail: 'This PDF cannot be read.' };
  }
}

const isDicomDirIndex = (file: File) => file.name.toUpperCase() === 'DICOMDIR';

const MODALITY_LABELS = UPLOAD_MODALITY_LABELS;

export interface UploadStudiesButtonProps {
  /** Called when a batch has finished or was cancelled and may have stored a file. */
  onUploaded?: () => void;
  /** Opens a stored study in the viewer and analyses it with AI. */
  onAnalyse?: (studyInstanceUID: string) => void;
  /** App config override (tests); defaults to window.config. */
  appConfig?: Parameters<typeof canUploadStudies>[1];
  /**
   * Where the button is shown instead of here; null until that is there. The dialog and its
   * uploads stay when it changes.
   */
  triggerContainer?: HTMLElement | null;
}

/**
 * "Upload studies" button of the work list and its dialog. Shown only with
 * the `studies.upload` permission and a data source with dicomUploadEnabled.
 *
 * As on harrison.ai, files can also be dropped anywhere on the work list:
 * DICOM files or folders, de-identified in the browser first (default), and
 * plain images (PNG, JPEG), which become one anonymous study of the exam type
 * detected from the file name or the pixels. The user may pick the exam type
 * instead ("Exam type"); a chosen type also replaces the Modality of DICOM files. When the upload is done, "Analyse with AI" opens the study
 * in the viewer, runs the models that fit it and opens the chat.
 */
export function UploadStudiesButton({
  onUploaded,
  onAnalyse,
  appConfig,
  triggerContainer,
}: UploadStudiesButtonProps) {
  const { t } = useTranslation('StudyList');
  const { access } = useUserAccess();
  const allowed = canUploadStudies(access, appConfig);
  // The dialog and its batch: one state, changed only by send().
  const [batch, setBatch] = useState<UploadBatchState>(CLOSED_BATCH);
  const batchRef = useRef(batch);
  const send = useCallback((event: UploadBatchEvent): UploadBatchState => {
    const next = uploadBatchTransition(batchRef.current, event);
    if (next !== batchRef.current) {
      batchRef.current = next;
      setBatch(next);
    }
    return next;
  }, []);
  // The choices of the dialog; a batch keeps those it started with.
  const [examType, setExamType] = useState<ExamTypeChoice>('auto');
  const examTypeRef = useRef(examType);
  examTypeRef.current = examType;
  // DICOM files are de-identified in the browser before upload (default).
  const [anonymize, setAnonymize] = useState(true);
  const anonymizeRef = useRef(anonymize);
  anonymizeRef.current = anonymize;
  const [autoAnalyse, setAutoAnalyse] = useState(true);
  const autoAnalyseRef = useRef(autoAnalyse);
  autoAnalyseRef.current = autoAnalyse;
  const callbacks = useRef({ onUploaded, onAnalyse });
  callbacks.current = { onUploaded, onAnalyse };
  const [dragging, setDragging] = useState(false);
  // Stops the work of the current batch (listing, reading, sending).
  const workRef = useRef<AbortController | null>(null);
  const filesInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);

  /** Leaves the current state; files already sent stay on the server. */
  const stop = useCallback(
    (event: { type: 'close' } | { type: 'reset' }) => {
      const sent = hasSentFiles(batchRef.current);
      workRef.current?.abort();
      workRef.current = null;
      send(event);
      if (sent) {
        callbacks.current.onUploaded?.();
      }
    },
    [send]
  );

  useEffect(() => {
    if (!allowed) {
      setDragging(false);
    }
    return () => stop({ type: 'reset' });
  }, [allowed, stop]);

  const pdfFailureText = (failure: PdfFailure, detail?: string): string => {
    switch (failure) {
      case 'encrypted':
        return t('UploadErrorPdfEncrypted', {
          defaultValue: 'Encrypted PDF; cannot be opened.',
        });
      case 'tooLarge':
        return t('UploadErrorPdfTooLarge', {
          defaultValue: 'This PDF is too large.',
        });
      case 'notPdf':
        return t('UploadErrorBadPdf', { defaultValue: 'This PDF cannot be read.' });
      case 'unsupportedStructure':
        return t('UploadErrorPdfUnsupported', {
          defaultValue: 'This PDF structure is not supported for ECG upload.',
        });
      case 'anonymizeUnsafe':
        return t('UploadErrorPdfAnonymizeUnsafe', {
          defaultValue: 'Could not safely remove identifying text from this PDF; not uploaded.',
        });
      case 'notEcgLayout':
        return t('UploadErrorPdfNotEcg', {
          defaultValue: 'Not a supported vector ECG PDF (need 3×4 leads + lead II rhythm strip).',
        });
      case 'badPdf':
      default:
        return detail
          ? t('UploadErrorBadPdfDetail', {
              detail,
              defaultValue: 'This PDF cannot be used: {{detail}}',
            })
          : t('UploadErrorBadPdf', { defaultValue: 'This PDF cannot be read.' });
    }
  };

  const runUpload = useCallback(
    async (files: File[]) => {
      const hasImages = files.some(isPlainImage);
      const hasPdfs = files.some(isPdfFile);
      const chosen = examTypeRef.current;
      const chosenModality = chosen === 'auto' ? null : chosen;
      const started = send({
        type: 'start',
        options: {
          // DOC applies only to existing document DICOMs; image-only batches fall back to auto-detect.
          examType: chosen === 'DOC' && hasImages && !hasPdfs ? 'auto' : chosen,
          anonymize: anonymizeRef.current,
        },
        hasPdf: hasPdfs,
      });
      if (started.phase !== 'detecting') {
        return; // a batch is running
      }
      const controller = new AbortController();
      workRef.current = controller;
      const detected = hasImages ? await detectBatchModality(files, chosenModality) : null;
      if (controller.signal.aborted) {
        return;
      }
      const imageStudy = detected ? newUploadStudy() : null;
      // Lazily created for signature-only PDFs (no .pdf name / MIME) so they share one study.
      let pdfStudy = hasPdfs ? newUploadStudy() : null;
      const session = started.options.anonymize ? newAnonymizationSession() : null;
      let imageNumber = 0;
      let pdfNumber = 0;
      const queue: UploadItem[] = files.map((file, index) => {
        const asPdf = Boolean(pdfStudy && isPdfFile(file));
        const asImage = Boolean(imageStudy && detected && isPlainImage(file) && !isPdfFile(file));
        return {
          id: index,
          file,
          ...(asImage
            ? {
                image: {
                  study: imageStudy!,
                  instanceNumber: ++imageNumber,
                  modality: detected!,
                },
              }
            : {}),
          ...(asPdf
            ? {
                pdf: { study: pdfStudy!, instanceNumber: ++pdfNumber },
              }
            : {}),
        };
      });
      send({
        type: 'detected',
        modality: detected ?? (hasPdfs ? PDF_MODALITY : null),
        items: queue.map(({ id, file }) => ({
          id,
          name: file.name,
          status: { state: 'waiting' },
        })),
      });
      const setStatus = (id: number, status: FileStatus) => send({ type: 'file', id, status });
      let next = 0;
      let forbidden = false;

      const worker = async () => {
        while (next < queue.length && !controller.signal.aborted) {
          const item = queue[next++];
          if (forbidden) {
            setStatus(item.id, { state: 'failed', failure: 'forbidden' });
            continue;
          }
          try {
            let buffer: ArrayBuffer | null;
            if (item.image) {
              // A misnamed PDF (e.g. .png) must not take the image path: signature wins.
              const raw = await readFile(item.file);
              if (controller.signal.aborted) {
                return;
              }
              if (isPdfBuffer(raw)) {
                send({ type: 'pdfFound', modality: PDF_MODALITY });
                if (!pdfStudy) {
                  pdfStudy = newUploadStudy();
                }
                const instanceNumber = ++pdfNumber;
                const converted = await convertPdf(
                  raw,
                  { study: pdfStudy, instanceNumber },
                  Boolean(session)
                );
                if (controller.signal.aborted) {
                  return;
                }
                if (!converted.ok) {
                  setStatus(item.id, {
                    state: 'failed',
                    failure: converted.failure,
                    detail: converted.detail,
                  });
                  continue;
                }
                buffer = converted.buffer;
                item.pdf = { study: pdfStudy, instanceNumber };
              } else {
                buffer = await convertImage(item.file, item.image);
                if (controller.signal.aborted) {
                  return;
                }
                if (!buffer) {
                  setStatus(item.id, { state: 'failed', failure: 'badImage' });
                  continue;
                }
              }
            } else if (item.pdf) {
              const raw = await readFile(item.file);
              if (controller.signal.aborted) {
                return;
              }
              const converted = await convertPdf(raw, item.pdf, Boolean(session));
              if (controller.signal.aborted) {
                return;
              }
              if (!converted.ok) {
                setStatus(item.id, {
                  state: 'failed',
                  failure: converted.failure,
                  detail: converted.detail,
                });
                continue;
              }
              buffer = converted.buffer;
            } else {
              buffer = await readFile(item.file);
              if (controller.signal.aborted) {
                return;
              }
              if (isPdfBuffer(buffer)) {
                send({ type: 'pdfFound', modality: PDF_MODALITY });
                if (!pdfStudy) {
                  pdfStudy = newUploadStudy();
                }
                const instanceNumber = ++pdfNumber;
                const converted = await convertPdf(
                  buffer,
                  { study: pdfStudy, instanceNumber },
                  Boolean(session)
                );
                if (controller.signal.aborted) {
                  return;
                }
                if (!converted.ok) {
                  setStatus(item.id, {
                    state: 'failed',
                    failure: converted.failure,
                    detail: converted.detail,
                  });
                  continue;
                }
                buffer = converted.buffer;
                item.pdf = { study: pdfStudy, instanceNumber };
              } else if (!isDicomPart10(buffer)) {
                setStatus(item.id, { state: 'failed', failure: 'notDicom' });
                continue;
              } else if (session || chosenModality) {
                buffer = prepareDicomOrNull(buffer, session, chosenModality);
                if (!buffer) {
                  setStatus(item.id, { state: 'failed', failure: 'anonymizeFailed' });
                  continue;
                }
              }
            }
            const studyInstanceUID =
              item.pdf?.study.studyInstanceUID ??
              item.image?.study.studyInstanceUID ??
              readStudyInstanceUID(buffer);
            send({
              type: 'file',
              id: item.id,
              status: { state: 'uploading', percent: 0 },
              studyInstanceUID,
            });
            await uploadsRepository.StoreDicomFile(buffer, {
              signal: controller.signal,
              onProgress: percent => {
                if (!controller.signal.aborted) {
                  setStatus(item.id, { state: 'uploading', percent });
                }
              },
            });
            if (controller.signal.aborted) {
              return;
            }
            setStatus(item.id, { state: 'done' });
          } catch (error) {
            if (controller.signal.aborted) {
              return;
            }
            const failure = classifyUploadFailure(error);
            // Without the permission every other file fails the same way.
            if (failure === 'forbidden') {
              forbidden = true;
            }
            setStatus(item.id, { state: 'failed', failure });
          }
        }
      };

      await Promise.all(Array.from({ length: Math.min(CONCURRENCY, queue.length) }, worker));
      if (controller.signal.aborted) {
        return;
      }
      workRef.current = null;
      const finished = send({ type: 'finish' });
      if (finished.phase !== 'finished') {
        return;
      }
      const stored = finished.items.filter(item => item.status.state === 'done');
      const studies = storedStudies(finished.items);
      const { onUploaded, onAnalyse } = callbacks.current;
      if (stored.length > 0) {
        onUploaded?.();
      }
      if (
        onAnalyse &&
        autoAnalyseRef.current &&
        studies.length === 1 &&
        stored.length === finished.items.length &&
        stored.every(item => item.studyInstanceUID)
      ) {
        onAnalyse(studies[0]);
      }
    },
    [send]
  );

  /** Starts an upload; the exam type of plain images is detected, not asked. */
  const startUpload = useCallback(
    (fileList: FileList | File[] | null) => {
      const files = Array.from(fileList ?? []).filter(file => !isDicomDirIndex(file));
      if (files.length === 0) {
        send({ type: 'nothing' });
        return;
      }
      void runUpload(files);
    },
    [runUpload, send]
  );

  // Files dropped anywhere on the work list open the dialog with them.
  useEffect(() => {
    if (!allowed) {
      return;
    }
    let depth = 0;
    // Another dialog or drawer covers the work list: files cannot be dropped on it.
    const isCovered = () =>
      openModals().some(
        dialog => !filesInputRef.current || !dialog.contains(filesInputRef.current)
      );
    const onEnter = (event: DragEvent) => {
      if (!dragHasFiles(event.dataTransfer) || isCovered()) {
        return;
      }
      depth += 1;
      setDragging(true);
    };
    const onOver = (event: DragEvent) => {
      if (!dragHasFiles(event.dataTransfer)) {
        return;
      }
      // Always, or the browser would leave the page to open the file.
      event.preventDefault();
      if (isCovered()) {
        event.dataTransfer.dropEffect = 'none';
        depth = 0;
        setDragging(false);
      }
    };
    const onLeave = (event: DragEvent) => {
      if (!dragHasFiles(event.dataTransfer)) {
        return;
      }
      depth = Math.max(0, depth - 1);
      if (depth === 0) {
        setDragging(false);
      }
    };
    const onDrop = (event: DragEvent) => {
      depth = 0;
      setDragging(false);
      if (!event.dataTransfer || !dragHasFiles(event.dataTransfer)) {
        return;
      }
      event.preventDefault();
      if (isCovered()) {
        return;
      }
      const before = batchRef.current;
      if (send({ type: 'drop' }) === before) {
        return; // an upload is running
      }
      const controller = new AbortController();
      workRef.current = controller;
      void collectDroppedFiles(event.dataTransfer).then(
        files => {
          if (!controller.signal.aborted) {
            startUpload(files);
          }
        },
        () => {
          if (!controller.signal.aborted) {
            send({ type: 'nothing' });
          }
        }
      );
    };
    window.addEventListener('dragenter', onEnter);
    window.addEventListener('dragover', onOver);
    window.addEventListener('dragleave', onLeave);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragenter', onEnter);
      window.removeEventListener('dragover', onOver);
      window.removeEventListener('dragleave', onLeave);
      window.removeEventListener('drop', onDrop);
    };
  }, [allowed, send, startUpload]);

  if (!allowed) {
    return null;
  }

  const close = () => stop({ type: 'close' });
  const isOpen = batch.phase === 'collecting' ? batch.open : batch.phase !== 'closed';
  const running = batch.phase === 'detecting' || batch.phase === 'uploading';
  const files = batch.phase === 'uploading' || batch.phase === 'finished' ? batch : null;
  const items = files?.items ?? [];
  const studies = storedStudies(items);
  const imageModality = files?.modality ?? null;
  const options = running || batch.phase === 'finished' ? batch.options : null;
  const batchExamType = options?.examType ?? 'auto';
  const batchHasPdf = (running || batch.phase === 'finished') && batch.hasPdf;

  const modalityLabel = (code: string) =>
    MODALITY_LABELS[code as UploadModality] ?? {
      key: `UploadModality${code}`,
      defaultValue: code,
    };

  const doneCount = items.filter(item => item.status.state === 'done').length;
  const statusText = (status: FileStatus): string => {
    switch (status.state) {
      case 'waiting':
        return t('UploadStatusWaiting', { defaultValue: 'Waiting' });
      case 'uploading':
        return `${status.percent} %`;
      case 'done':
        return t('UploadStatusDone', { defaultValue: 'Uploaded' });
      case 'failed':
        if (status.failure === 'badImage') {
          return t('UploadErrorBadImage', { defaultValue: 'This image cannot be read.' });
        }
        if (
          status.failure === 'badPdf' ||
          status.failure === 'notPdf' ||
          status.failure === 'tooLarge' ||
          status.failure === 'encrypted' ||
          status.failure === 'unsupportedStructure' ||
          status.failure === 'notEcgLayout' ||
          status.failure === 'anonymizeUnsafe'
        ) {
          return pdfFailureText(status.failure, status.detail);
        }
        if (status.failure === 'anonymizeFailed') {
          return t('UploadErrorAnonymize', {
            defaultValue: 'Could not be anonymized; not uploaded.',
          });
        }
        return uploadFailureMessage(t, status.failure);
    }
  };

  const trigger = (
    <Button
      className="h-[51px] w-full rounded-lg !px-5 md:w-auto"
      onClick={() => send({ type: 'open' })}
    >
      {t('UploadStudies', { defaultValue: 'Upload studies' })}
    </Button>
  );

  return (
    <>
      {triggerContainer === undefined
        ? trigger
        : triggerContainer && createPortal(trigger, triggerContainer)}
      {dragging &&
        !isOpen &&
        // Above the page and its tooltips, below the dialogs. On document.body: the blurred search bar would hold a `fixed` child inside it.
        createPortal(
          <div
            className="pointer-events-none fixed inset-0 z-[99990] flex items-center justify-center bg-black/70"
            data-testid="upload-drop-overlay"
          >
            <div className="rounded-2xl border-2 border-dashed border-[#C8F03C] px-10 py-8 text-center text-white">
              <p className="text-xl font-bold">
                {t('UploadDropTitle', { defaultValue: 'Drop to analyse with AI' })}
              </p>
              <p className="mt-2 text-sm text-white/70">
                {t('UploadDropHint', {
                  defaultValue: 'DICOM files or folders, images (PNG, JPEG), or PDF',
                })}
              </p>
            </div>
          </div>,
          document.body
        )}
      <Modal
        isOpen={isOpen}
        size="w-[560px] max-w-full"
        isCloseable={!running}
        onClose={close}
        // Like the X, which is not there while files are read or sent: « Cancel » stops them.
        onEscape={running ? undefined : close}
      >
        <h1 className="mb-3 pr-8 text-xl text-white">
          {t('UploadStudiesTitle', { defaultValue: 'Upload studies' })}
        </h1>
        <p
          className="mb-4 rounded-lg border border-white/10 bg-white/5 p-3 text-sm text-white/80"
          role="note"
        >
          {t('UploadPrivacyNotice', {
            defaultValue: 'Uploaded studies are private and deleted automatically after 30 days.',
          })}
        </p>
        <input
          ref={filesInputRef}
          type="file"
          multiple
          hidden
          data-testid="upload-files-input"
          onChange={event => {
            startUpload(event.target.files);
            event.target.value = '';
          }}
        />
        <input
          ref={folderInputRef}
          type="file"
          multiple
          hidden
          data-testid="upload-folder-input"
          {...({ webkitdirectory: '', directory: '' } as Record<string, string>)}
          onChange={event => {
            startUpload(event.target.files);
            event.target.value = '';
          }}
        />
        {batch.phase === 'collecting' && (
          <p
            className="py-8 text-center text-sm text-white/70"
            role="status"
          >
            {t('UploadReadingFiles', { defaultValue: 'Reading the dropped files…' })}
          </p>
        )}
        {batch.phase === 'cancelled' && (
          <>
            <p
              className="rounded-lg border border-orange-300/40 bg-orange-300/10 p-3 text-sm text-orange-200"
              role="alert"
              data-testid="upload-cancelled"
            >
              {t('UploadCancelledIncomplete', {
                done: batch.stored,
                total: batch.total,
                defaultValue:
                  'Upload cancelled: {{done}} of {{total}} files were uploaded. A study from this upload may be incomplete: do not read it or analyse it with AI. Upload all its files again.',
              })}
            </p>
            <div className="mt-4 flex justify-end gap-3">
              <Button onClick={() => send({ type: 'more' })}>
                {t('UploadMore', { defaultValue: 'Upload more' })}
              </Button>
              <Button onClick={close}>{t('UploadClose', { defaultValue: 'Close' })}</Button>
            </div>
          </>
        )}
        {batch.phase === 'choosing' && (
          <div
            className="flex flex-col items-center gap-3 rounded-xl border-2 border-dashed border-white/20 px-4 py-8 text-center"
            data-testid="upload-drop-zone"
          >
            <p className="text-white">
              {t('UploadDropHere', { defaultValue: 'Drop files here to analyse with AI' })}
            </p>
            <p className="text-xs text-white/60">
              {t('UploadDropHint', {
                defaultValue: 'DICOM files or folders, images (PNG, JPEG), or PDF',
              })}
            </p>
            <div className="flex flex-wrap justify-center gap-3">
              <Button onClick={() => filesInputRef.current?.click()}>
                {t('UploadChooseFiles', { defaultValue: 'Choose files' })}
              </Button>
              <Button onClick={() => folderInputRef.current?.click()}>
                {t('UploadChooseFolder', { defaultValue: 'Choose a folder' })}
              </Button>
            </div>
            <label className="mt-1 flex items-center gap-2 text-xs text-white/70">
              {t('UploadExamType', { defaultValue: 'Exam type' })}
              <select
                className="rounded border border-white/20 bg-black px-2 py-1 text-xs text-white"
                data-testid="upload-exam-type"
                value={examType}
                onChange={event => setExamType(event.target.value as ExamTypeChoice)}
              >
                <option value="auto">
                  {t('UploadExamTypeAuto', { defaultValue: 'Detect automatically' })}
                </option>
                {UPLOAD_MODALITIES.map(modality => (
                  <option
                    key={modality}
                    value={modality}
                  >
                    {t(MODALITY_LABELS[modality].key, {
                      defaultValue: MODALITY_LABELS[modality].defaultValue,
                    })}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex items-center gap-2 text-xs text-white/70">
              <input
                type="checkbox"
                data-testid="upload-anonymize"
                checked={anonymize}
                onChange={event => setAnonymize(event.target.checked)}
              />
              {t('UploadAnonymize', {
                defaultValue:
                  'Anonymize DICOM files before upload (names and IDs removed, new UIDs)',
              })}
            </label>
            {onAnalyse && (
              <label className="flex items-center gap-2 text-xs text-white/70">
                <input
                  type="checkbox"
                  checked={autoAnalyse}
                  onChange={event => setAutoAnalyse(event.target.checked)}
                />
                {t('UploadAutoAnalyse', {
                  defaultValue: 'Open the study and analyse it with AI when the upload is done',
                })}
              </label>
            )}
          </div>
        )}
        {(running || batch.phase === 'finished') && (
          <>
            <p
              className="mb-2 text-sm text-white/70"
              role="status"
            >
              {t('UploadProgressSummary', {
                done: doneCount,
                total: items.length,
                defaultValue: '{{done}} of {{total}} files uploaded',
              })}
            </p>
            {imageModality && (
              <p
                className="mb-2 text-xs text-white/60"
                data-testid="upload-detected-modality"
              >
                {batchExamType === 'auto'
                  ? imageModality === PDF_MODALITY
                    ? t('UploadDetectedPdf', {
                        defaultValue: 'PDF: Encapsulated ECG document (ECG), anonymous study',
                      })
                    : t('UploadDetectedModality', {
                        type: t(modalityLabel(imageModality).key, {
                          defaultValue: modalityLabel(imageModality).defaultValue,
                        }),
                        defaultValue: 'Images: {{type}} (detected automatically), anonymous study',
                      })
                  : t('UploadChosenModality', {
                      type: t(modalityLabel(imageModality).key, {
                        defaultValue: modalityLabel(imageModality).defaultValue,
                      }),
                      defaultValue: 'Exam type: {{type}} (chosen)',
                    })}
              </p>
            )}
            {!imageModality && batchExamType !== 'auto' && (
              <p
                className="mb-2 text-xs text-white/60"
                data-testid="upload-detected-modality"
              >
                {t('UploadChosenModality', {
                  type: t(modalityLabel(batchExamType).key, {
                    defaultValue: modalityLabel(batchExamType).defaultValue,
                  }),
                  defaultValue: 'Exam type: {{type}} (chosen)',
                })}
              </p>
            )}
            {batchHasPdf && options?.anonymize && (
              <p
                className="mb-2 rounded-lg border border-[#C8F03C]/40 bg-[#C8F03C]/10 p-2 text-xs text-[#C8F03C]"
                role="note"
                data-testid="upload-pdf-anonymize-warning"
              >
                {t('UploadPdfAnonymizeWarning', {
                  defaultValue:
                    'PDF anonymization keeps vector ECG traces and lead/scale labels, removes other page text, and clears PDF metadata. Only standard 3×4 + lead II rhythm ECGs are accepted. If identifying text cannot be removed safely, the file is rejected.',
                })}
              </p>
            )}
            {batchHasPdf && !options?.anonymize && (
              <p
                className="mb-2 rounded-lg border border-[#C8F03C]/40 bg-[#C8F03C]/10 p-2 text-xs text-[#C8F03C]"
                role="note"
                data-testid="upload-pdf-no-anonymize-warning"
              >
                {t('UploadPdfNoAnonymizeWarning', {
                  defaultValue:
                    'Anonymize is off: identifying text inside the PDF (names, IDs, metadata) is uploaded as-is. Only standard vector ECG PDFs are accepted.',
                })}
              </p>
            )}
            <ul className="ohif-scrollbar max-h-[320px] overflow-y-auto rounded-lg border border-white/10">
              {items.map(item => (
                <li
                  key={item.id}
                  className="flex items-center justify-between gap-3 border-b border-white/5 px-3 py-2 text-sm last:border-b-0"
                >
                  <span className="min-w-0 truncate text-white/80">{item.name}</span>
                  <span
                    className={`shrink-0 text-right ${
                      item.status.state === 'failed'
                        ? 'text-[#ff9b9b]'
                        : item.status.state === 'done'
                          ? 'text-[#5bea8f]'
                          : 'text-white/60'
                    }`}
                    role={item.status.state === 'failed' ? 'alert' : undefined}
                  >
                    {statusText(item.status)}
                  </span>
                </li>
              ))}
            </ul>
            {!running &&
              studies.length > 0 &&
              items.some(item => item.status.state === 'failed') && (
                <p role="alert">
                  {t('UploadIncomplete', {
                    defaultValue: 'Some files failed. Check the study before running AI.',
                  })}
                </p>
              )}
            {onAnalyse && !running && studies.length > 0 && (
              <ul
                className="mt-4 flex flex-col gap-2"
                data-testid="upload-analyse-list"
              >
                {studies.map((studyUID, index) => (
                  <li
                    key={studyUID}
                    className="flex items-center justify-between gap-3 rounded-lg bg-white/5 px-3 py-2 text-sm"
                  >
                    <span className="text-white/80">
                      {t('UploadStudyN', {
                        n: index + 1,
                        defaultValue: 'Study {{n}}',
                      })}
                    </span>
                    <Button onClick={() => onAnalyse(studyUID)}>
                      {t('UploadAnalyse', { defaultValue: 'Analyse with AI' })}
                    </Button>
                  </li>
                ))}
              </ul>
            )}
            <div className="mt-4 flex justify-end gap-3">
              {running ? (
                <Button onClick={close}>{t('UploadCancel', { defaultValue: 'Cancel' })}</Button>
              ) : (
                <>
                  <Button onClick={() => send({ type: 'more' })}>
                    {t('UploadMore', { defaultValue: 'Upload more' })}
                  </Button>
                  <Button onClick={close}>{t('UploadClose', { defaultValue: 'Close' })}</Button>
                </>
              )}
            </div>
          </>
        )}
      </Modal>
    </>
  );
}

export default UploadStudiesButton;
