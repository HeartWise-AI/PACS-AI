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

type FileStatus =
  | { state: 'waiting' }
  | { state: 'uploading'; percent: number }
  | { state: 'done' }
  | { state: 'failed'; failure: UploadFailure };

interface UploadItem {
  id: number;
  file: File;
  status: FileStatus;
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

const isDicomDirIndex = (file: File) => file.name.toUpperCase() === 'DICOMDIR';

export interface UploadStudiesButtonProps {
  /** Called once a batch has finished with at least one file stored. */
  onUploaded?: () => void;
  /** App config override (tests); defaults to window.config. */
  appConfig?: Parameters<typeof canUploadStudies>[1];
}

/**
 * "Upload studies" button of the work list and its dialog. Shown only with
 * the `studies.upload` permission and a data source with dicomUploadEnabled.
 */
export function UploadStudiesButton({ onUploaded, appConfig }: UploadStudiesButtonProps) {
  const { t } = useTranslation('StudyList');
  const { access } = useUserAccess();
  const [isOpen, setIsOpen] = useState(false);
  const [items, setItems] = useState<UploadItem[]>([]);
  const [running, setRunning] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const filesInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => () => abortRef.current?.abort(), []);

  const setStatus = useCallback((id: number, status: FileStatus) => {
    setItems(previous => previous.map(item => (item.id === id ? { ...item, status } : item)));
  }, []);

  const startUpload = useCallback(
    async (fileList: FileList | null) => {
      const files = Array.from(fileList ?? []).filter(file => !isDicomDirIndex(file));
      if (files.length === 0) {
        return;
      }
      const batch: UploadItem[] = files.map((file, index) => ({
        id: index,
        file,
        status: { state: 'waiting' },
      }));
      setItems(batch);
      setRunning(true);
      const controller = new AbortController();
      abortRef.current = controller;
      let next = 0;
      let stored = 0;
      let forbidden = false;

      const worker = async () => {
        while (next < batch.length && !controller.signal.aborted) {
          const item = batch[next++];
          if (forbidden) {
            setStatus(item.id, { state: 'failed', failure: 'forbidden' });
            continue;
          }
          try {
            const buffer = await readFile(item.file);
            if (!isDicomPart10(buffer)) {
              setStatus(item.id, { state: 'failed', failure: 'notDicom' });
              continue;
            }
            setStatus(item.id, { state: 'uploading', percent: 0 });
            await uploadsRepository.StoreDicomFile(buffer, {
              signal: controller.signal,
              onProgress: percent => setStatus(item.id, { state: 'uploading', percent }),
            });
            stored += 1;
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
            setStatus(item.id, { state: 'failed', failure });
          }
        }
      };

      await Promise.all(Array.from({ length: Math.min(CONCURRENCY, batch.length) }, worker));
      if (abortRef.current === controller) {
        abortRef.current = null;
        setRunning(false);
      }
      if (stored > 0) {
        onUploaded?.();
      }
    },
    [onUploaded, setStatus]
  );

  if (!canUploadStudies(access, appConfig)) {
    return null;
  }

  const close = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setRunning(false);
    setItems([]);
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
            void startUpload(event.target.files);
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
            void startUpload(event.target.files);
            event.target.value = '';
          }}
        />
        {items.length === 0 ? (
          <div className="flex flex-wrap gap-3">
            <Button onClick={() => filesInputRef.current?.click()}>
              {t('UploadChooseFiles', { defaultValue: 'Choose files' })}
            </Button>
            <Button onClick={() => folderInputRef.current?.click()}>
              {t('UploadChooseFolder', { defaultValue: 'Choose a folder' })}
            </Button>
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
            <div className="mt-4 flex justify-end gap-3">
              {running ? (
                <Button onClick={close}>{t('UploadCancel', { defaultValue: 'Cancel' })}</Button>
              ) : (
                <>
                  {finishedCount === items.length && (
                    <Button onClick={() => setItems([])}>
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
