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
  IMAGE_MODALITIES,
  isPlainImage,
  newUploadStudy,
  secondaryCaptureFile,
  type ImageModality,
  type UploadStudyIds,
} from './imageToDicom';
import { readStudyInstanceUID } from './dicomStudyUid';
import { collectDroppedFiles, dragHasFiles } from './droppedFiles';

type FileStatus =
  | { state: 'waiting' }
  | { state: 'uploading'; percent: number }
  | { state: 'done' }
  | { state: 'failed'; failure: UploadFailure | 'badImage' };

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

const isDicomDirIndex = (file: File) => file.name.toUpperCase() === 'DICOMDIR';

const MODALITY_LABELS: Record<ImageModality, { key: string; defaultValue: string }> = {
  DX: { key: 'UploadModalityDX', defaultValue: 'X-ray (DX)' },
  CR: { key: 'UploadModalityCR', defaultValue: 'X-ray (CR)' },
  US: { key: 'UploadModalityUS', defaultValue: 'Ultrasound / echo (US)' },
  XA: { key: 'UploadModalityXA', defaultValue: 'Angiography (XA)' },
  OT: { key: 'UploadModalityOT', defaultValue: 'Other (OT)' },
};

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
 * DICOM files or folders, and plain images (PNG, JPEG), which become one
 * anonymous study. When the upload is done, "Analyse with AI" opens the study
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
  // Dropped files that hold images: waiting for the exam type.
  const [pendingFiles, setPendingFiles] = useState<File[] | null>(null);
  const [modality, setModality] = useState<ImageModality>('DX');
  const [studies, setStudies] = useState<string[]>([]);
  const [autoAnalyse, setAutoAnalyse] = useState(true);
  const [dragging, setDragging] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const filesInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => () => abortRef.current?.abort(), []);

  const setStatus = useCallback((id: number, status: FileStatus) => {
    setItems(previous => previous.map(item => (item.id === id ? { ...item, status } : item)));
  }, []);

  const runUpload = useCallback(
    async (files: File[], imageModality: ImageModality | null) => {
      const imageStudy = imageModality ? newUploadStudy() : null;
      let imageNumber = 0;
      const batch: UploadItem[] = files.map((file, index) => ({
        id: index,
        file,
        status: { state: 'waiting' },
        ...(imageStudy && imageModality && isPlainImage(file)
          ? {
              image: { study: imageStudy, instanceNumber: ++imageNumber, modality: imageModality },
            }
          : {}),
      }));
      setPendingFiles(null);
      setItems(batch);
      setStudies([]);
      setRunning(true);
      const controller = new AbortController();
      abortRef.current = controller;
      let next = 0;
      let stored = 0;
      let failed = 0;
      let forbidden = false;
      const storedStudies: string[] = [];

      const worker = async () => {
        while (next < batch.length && !controller.signal.aborted) {
          const item = batch[next++];
          if (forbidden) {
            failed += 1;
            setStatus(item.id, { state: 'failed', failure: 'forbidden' });
            continue;
          }
          try {
            let buffer: ArrayBuffer | null;
            if (item.image) {
              buffer = await convertImage(item.file, item.image);
              if (!buffer) {
                failed += 1;
                setStatus(item.id, { state: 'failed', failure: 'badImage' });
                continue;
              }
            } else {
              buffer = await readFile(item.file);
              if (!isDicomPart10(buffer)) {
                failed += 1;
                setStatus(item.id, { state: 'failed', failure: 'notDicom' });
                continue;
              }
            }
            setStatus(item.id, { state: 'uploading', percent: 0 });
            await uploadsRepository.StoreDicomFile(buffer, {
              signal: controller.signal,
              onProgress: percent => setStatus(item.id, { state: 'uploading', percent }),
            });
            stored += 1;
            const studyUID = item.image?.study.studyInstanceUID ?? readStudyInstanceUID(buffer);
            if (studyUID && !storedStudies.includes(studyUID)) {
              storedStudies.push(studyUID);
              setStudies([...storedStudies]);
            }
            setStatus(item.id, { state: 'done' });
          } catch (error) {
            if (controller.signal.aborted) {
              setStatus(item.id, { state: 'waiting' });
              return;
            }
            const failure = classifyUploadFailure(error);
            // Without the permission every other file fails the same way.
            if (failure === 'forbidden') {
              forbidden = true;
            }
            failed += 1;
            setStatus(item.id, { state: 'failed', failure });
          }
        }
      };

      await Promise.all(Array.from({ length: Math.min(CONCURRENCY, batch.length) }, worker));
      const finished = abortRef.current === controller;
      if (finished) {
        abortRef.current = null;
        setRunning(false);
      }
      if (stored > 0) {
        onUploaded?.();
      }
      // One study, everything stored: straight to the AI analysis.
      if (
        finished &&
        !controller.signal.aborted &&
        onAnalyse &&
        autoAnalyseRef.current &&
        storedStudies.length === 1 &&
        failed === 0
      ) {
        onAnalyse(storedStudies[0]);
      }
    },
    [onAnalyse, onUploaded, setStatus]
  );

  const autoAnalyseRef = useRef(autoAnalyse);
  autoAnalyseRef.current = autoAnalyse;

  /** Starts an upload, or first asks the exam type when plain images are among the files. */
  const startUpload = useCallback(
    (fileList: FileList | File[] | null) => {
      const files = Array.from(fileList ?? []).filter(file => !isDicomDirIndex(file));
      if (files.length === 0) {
        return;
      }
      setIsOpen(true);
      if (files.some(isPlainImage)) {
        setItems([]);
        setStudies([]);
        setPendingFiles(files);
        return;
      }
      void runUpload(files, null);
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
      void collectDroppedFiles(event.dataTransfer).then(startUpload);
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
    setPendingFiles(null);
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
        return status.failure === 'badImage'
          ? t('UploadErrorBadImage', { defaultValue: 'This image cannot be read.' })
          : uploadFailureMessage(t, status.failure);
    }
  };

  const imageCount = pendingFiles?.filter(isPlainImage).length ?? 0;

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
        {pendingFiles ? (
          <div data-testid="upload-image-step">
            <p className="mb-3 text-sm text-white/80">
              {t('UploadImagesExplained', {
                count: imageCount,
                defaultValue:
                  '{{count}} image(s) will become one anonymous study. What kind of exam is it?',
              })}
            </p>
            <div
              className="mb-4 flex flex-wrap gap-2"
              role="radiogroup"
            >
              {IMAGE_MODALITIES.map(option => (
                <label
                  key={option}
                  className={`cursor-pointer rounded-lg border px-3 py-2 text-sm ${
                    modality === option
                      ? 'border-[#C8F03C] bg-[#C8F03C]/10 text-white'
                      : 'border-white/15 text-white/70'
                  }`}
                >
                  <input
                    type="radio"
                    name="upload-image-modality"
                    className="sr-only"
                    value={option}
                    checked={modality === option}
                    onChange={() => setModality(option)}
                  />
                  {t(MODALITY_LABELS[option].key, {
                    defaultValue: MODALITY_LABELS[option].defaultValue,
                  })}
                </label>
              ))}
            </div>
            <div className="flex justify-end gap-3">
              <Button onClick={close}>{t('UploadCancel', { defaultValue: 'Cancel' })}</Button>
              <Button onClick={() => void runUpload(pendingFiles, modality)}>
                {t('UploadAndAnalyse', { defaultValue: 'Upload and analyse' })}
              </Button>
            </div>
          </div>
        ) : items.length === 0 ? (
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
            {onAnalyse && (
              <label className="mt-1 flex items-center gap-2 text-xs text-white/70">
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
