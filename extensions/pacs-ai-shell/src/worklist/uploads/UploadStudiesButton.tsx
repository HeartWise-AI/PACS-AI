import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@pacs-ai/ui';
import uploadsRepository from '@pacs-ai/extension-core/src/api/uploadsRepository';
import { useUserAccess } from '@pacs-ai/extension-core/src/hooks/useUserAccess';
import Modal from '../../components/Modal';
import {
  canUploadStudies,
  classifyUploadFailure,
  isDicomPart10,
  uploadFailureMessage,
  type UploadFailure,
} from './uploadsModel';
import {
  decodeImageFile,
  detectImageModality,
  isPlainImage,
  newUploadStudy,
  secondaryCaptureFile,
  type ImageModality,
  type UploadStudyIds,
} from './imageToDicom';
import { readStudyInstanceUID } from './dicomStudyUid';
import {
  anonymizeDicom,
  newAnonymizationSession,
  withDicomModality,
  type AnonymizationSession,
} from './anonymizeDicom';
import {
  UPLOAD_MODALITIES,
  UPLOAD_MODALITY_LABELS,
} from '@pacs-ai/extension-core/src/utils/uploadModalities';
import { collectDroppedFiles, dragHasFiles } from './droppedFiles';

type FileStatus =
  | { state: 'waiting' }
  | { state: 'uploading'; percent: number }
  | { state: 'done' }
  | { state: 'failed'; failure: UploadFailure | 'badImage' | 'anonymizeFailed' };

interface UploadItem {
  id: number;
  file: File;
  status: FileStatus;
  /** Set for plain images: converted into this study before upload. */
  image?: { study: UploadStudyIds; instanceNumber: number; modality: ImageModality };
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
  modality: ImageModality | null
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
async function detectBatchModality(
  files: File[],
  chosen: ImageModality | null
): Promise<ImageModality> {
  if (chosen) {
    return chosen;
  }
  const first = files.find(isPlainImage);
  if (!first) {
    return 'OT';
  }
  try {
    return detectImageModality(first.name, await decodeImageFile(first));
  } catch (error) {
    return 'DX';
  }
}

const isDicomDirIndex = (file: File) => file.name.toUpperCase() === 'DICOMDIR';

const MODALITY_LABELS: Record<ImageModality, { key: string; defaultValue: string }> =
  UPLOAD_MODALITY_LABELS;

/** Exam type of the upload: detected (default) or chosen by the user. */
type ExamTypeChoice = 'auto' | ImageModality;

export interface UploadStudiesButtonProps {
  /** Called once a batch has finished with at least one file stored. */
  onUploaded?: () => void;
  /** Opens a stored study in the viewer and analyses it with AI. */
  onAnalyse?: (studyInstanceUID: string) => void;
  /** App config override (tests); defaults to window.config. */
  appConfig?: Parameters<typeof canUploadStudies>[1];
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
}: UploadStudiesButtonProps) {
  const { t } = useTranslation('StudyList');
  const { access } = useUserAccess();
  const allowed = canUploadStudies(access, appConfig);
  const [isOpen, setIsOpen] = useState(false);
  const [items, setItems] = useState<UploadItem[]>([]);
  const [running, setRunning] = useState(false);
  // Exam type of the batch: detected for images unless the user chose one.
  const [imageModality, setImageModality] = useState<ImageModality | null>(null);
  const [examType, setExamType] = useState<ExamTypeChoice>('auto');
  const examTypeRef = useRef(examType);
  examTypeRef.current = examType;
  const [batchExamType, setBatchExamType] = useState<ExamTypeChoice>('auto');
  // DICOM files are de-identified in the browser before upload (default).
  const [anonymize, setAnonymize] = useState(true);
  const anonymizeRef = useRef(anonymize);
  anonymizeRef.current = anonymize;
  const [studies, setStudies] = useState<string[]>([]);
  const [autoAnalyse, setAutoAnalyse] = useState(true);
  const [dragging, setDragging] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const filesInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!allowed) {
      setItems([]);
      setStudies([]);
      setRunning(false);
      setIsOpen(false);
      setDragging(false);
    }
    return () => {
      abortRef.current?.abort();
      abortRef.current = null;
    };
  }, [allowed]);

  const setStatus = useCallback((id: number, status: FileStatus) => {
    setItems(previous => previous.map(item => (item.id === id ? { ...item, status } : item)));
  }, []);

  const runUpload = useCallback(
    async (files: File[]) => {
      if (abortRef.current) return;
      const controller = new AbortController();
      abortRef.current = controller;
      const hasImages = files.some(isPlainImage);
      const chosen = examTypeRef.current;
      const chosenModality = chosen === 'auto' ? null : chosen;
      setItems([]);
      setStudies([]);
      setImageModality(null);
      setBatchExamType(chosen);
      setRunning(true);
      const detected = hasImages ? await detectBatchModality(files, chosenModality) : null;
      if (controller.signal.aborted) return;
      setImageModality(detected);
      const imageStudy = detected ? newUploadStudy() : null;
      const session = anonymizeRef.current ? newAnonymizationSession() : null;
      let imageNumber = 0;
      const batch: UploadItem[] = files.map((file, index) => ({
        id: index,
        file,
        status: { state: 'waiting' },
        ...(imageStudy && detected && isPlainImage(file)
          ? {
              image: { study: imageStudy, instanceNumber: ++imageNumber, modality: detected },
            }
          : {}),
      }));
      setItems(batch);
      let next = 0;
      let stored = 0;
      let missingStudy = false;
      let forbidden = false;
      const storedStudies: string[] = [];

      const worker = async () => {
        while (next < batch.length && !controller.signal.aborted) {
          const item = batch[next++];
          if (forbidden) {
            setStatus(item.id, { state: 'failed', failure: 'forbidden' });
            continue;
          }
          try {
            let buffer: ArrayBuffer | null;
            if (item.image) {
              buffer = await convertImage(item.file, item.image);
              if (controller.signal.aborted) return;
              if (!buffer) {
                setStatus(item.id, { state: 'failed', failure: 'badImage' });
                continue;
              }
            } else {
              buffer = await readFile(item.file);
              if (controller.signal.aborted) return;
              if (!isDicomPart10(buffer)) {
                setStatus(item.id, { state: 'failed', failure: 'notDicom' });
                continue;
              }
              if (session || chosenModality) {
                buffer = prepareDicomOrNull(buffer, session, chosenModality);
                if (!buffer) {
                  setStatus(item.id, { state: 'failed', failure: 'anonymizeFailed' });
                  continue;
                }
              }
            }
            setStatus(item.id, { state: 'uploading', percent: 0 });
            await uploadsRepository.StoreDicomFile(buffer, {
              signal: controller.signal,
              onProgress: percent => {
                if (!controller.signal.aborted) setStatus(item.id, { state: 'uploading', percent });
              },
            });
            if (controller.signal.aborted) return;
            stored += 1;
            const studyUID = item.image?.study.studyInstanceUID ?? readStudyInstanceUID(buffer);
            if (!studyUID) missingStudy = true;
            if (studyUID && !storedStudies.includes(studyUID)) {
              storedStudies.push(studyUID);
              setStudies([...storedStudies]);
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

      await Promise.all(Array.from({ length: Math.min(CONCURRENCY, batch.length) }, worker));
      if (controller.signal.aborted) return;
      abortRef.current = null;
      setRunning(false);
      const { onUploaded, onAnalyse } = callbacks.current;
      if (stored > 0) onUploaded?.();
      if (
        onAnalyse &&
        autoAnalyseRef.current &&
        storedStudies.length === 1 &&
        !missingStudy &&
        stored === batch.length
      ) {
        onAnalyse(storedStudies[0]);
      }
    },
    [setStatus]
  );

  const callbacks = useRef({ onUploaded, onAnalyse });
  callbacks.current = { onUploaded, onAnalyse };
  const autoAnalyseRef = useRef(autoAnalyse);
  autoAnalyseRef.current = autoAnalyse;

  /** Starts an upload; the exam type of plain images is detected, not asked. */
  const startUpload = useCallback(
    (fileList: FileList | File[] | null) => {
      const files = Array.from(fileList ?? []).filter(file => !isDicomDirIndex(file));
      if (files.length === 0) {
        return;
      }
      setIsOpen(true);
      void runUpload(files);
    },
    [runUpload]
  );

  // Files dropped anywhere on the work list open the dialog with them.
  useEffect(() => {
    if (!allowed) {
      return;
    }
    let depth = 0;
    const onEnter = (event: DragEvent) => {
      if (!dragHasFiles(event.dataTransfer)) {
        return;
      }
      depth += 1;
      setDragging(true);
    };
    const onOver = (event: DragEvent) => {
      if (dragHasFiles(event.dataTransfer)) {
        event.preventDefault();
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
      if (abortRef.current) {
        return; // an upload is running
      }
      const controller = new AbortController();
      abortRef.current = controller;
      void collectDroppedFiles(event.dataTransfer).then(
        files => {
          if (controller.signal.aborted) return;
          abortRef.current = null;
          startUpload(files);
        },
        () => {
          if (!controller.signal.aborted) abortRef.current = null;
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
  }, [allowed, startUpload]);

  if (!allowed) {
    return null;
  }

  const close = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setRunning(false);
    setItems([]);
    setStudies([]);
    setImageModality(null);
    setIsOpen(false);
  };

  const doneCount = items.filter(item => item.status.state === 'done').length;
  const finishedCount = items.filter(
    item => item.status.state === 'done' || item.status.state === 'failed'
  ).length;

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
        if (status.failure === 'anonymizeFailed') {
          return t('UploadErrorAnonymize', {
            defaultValue: 'Could not be anonymized; not uploaded.',
          });
        }
        return uploadFailureMessage(t, status.failure);
    }
  };

  return (
    <>
      <Button
        className="h-[51px] w-full rounded-lg !px-5 md:w-auto"
        onClick={() => setIsOpen(true)}
      >
        {t('UploadStudies', { defaultValue: 'Upload studies' })}
      </Button>
      {dragging && !isOpen && (
        <div
          className="pointer-events-none fixed inset-0 z-[9999] flex items-center justify-center bg-black/70"
          data-testid="upload-drop-overlay"
        >
          <div className="rounded-2xl border-2 border-dashed border-[#C8F03C] px-10 py-8 text-center text-white">
            <p className="text-xl font-bold">
              {t('UploadDropTitle', { defaultValue: 'Drop to analyse with AI' })}
            </p>
            <p className="mt-2 text-sm text-white/70">
              {t('UploadDropHint', {
                defaultValue: 'DICOM files or folders, or images (PNG, JPEG)',
              })}
            </p>
          </div>
        </div>
      )}
      <Modal
        isOpen={isOpen}
        size="w-[560px] max-w-full"
        isCloseable={!running}
        onClose={close}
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
        {items.length === 0 && !running ? (
          <div
            className="flex flex-col items-center gap-3 rounded-xl border-2 border-dashed border-white/20 px-4 py-8 text-center"
            data-testid="upload-drop-zone"
          >
            <p className="text-white">
              {t('UploadDropHere', { defaultValue: 'Drop files here to analyse with AI' })}
            </p>
            <p className="text-xs text-white/60">
              {t('UploadDropHint', {
                defaultValue: 'DICOM files or folders, or images (PNG, JPEG)',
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
        ) : (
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
                  ? t('UploadDetectedModality', {
                      type: t(MODALITY_LABELS[imageModality].key, {
                        defaultValue: MODALITY_LABELS[imageModality].defaultValue,
                      }),
                      defaultValue: 'Images: {{type}} (detected automatically), anonymous study',
                    })
                  : t('UploadChosenModality', {
                      type: t(MODALITY_LABELS[imageModality].key, {
                        defaultValue: MODALITY_LABELS[imageModality].defaultValue,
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
                  type: t(MODALITY_LABELS[batchExamType].key, {
                    defaultValue: MODALITY_LABELS[batchExamType].defaultValue,
                  }),
                  defaultValue: 'Exam type: {{type}} (chosen)',
                })}
              </p>
            )}
            <ul className="ohif-scrollbar max-h-[320px] overflow-y-auto rounded-lg border border-white/10">
              {items.map(item => (
                <li
                  key={item.id}
                  className="flex items-center justify-between gap-3 border-b border-white/5 px-3 py-2 text-sm last:border-b-0"
                >
                  <span className="min-w-0 truncate text-white/80">{item.file.name}</span>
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
                  {finishedCount === items.length && (
                    <Button
                      onClick={() => {
                        setItems([]);
                        setStudies([]);
                      }}
                    >
                      {t('UploadMore', { defaultValue: 'Upload more' })}
                    </Button>
                  )}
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
