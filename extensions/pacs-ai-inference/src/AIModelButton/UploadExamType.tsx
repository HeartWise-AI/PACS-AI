import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import uploadsRepository from '@pacs-ai/extension-core/src/api/uploadsRepository';
import {
  UPLOAD_MODALITIES,
  UPLOAD_MODALITY_LABELS,
  isUploadModality,
  type UploadModality,
} from '@pacs-ai/extension-core/src/utils/uploadModalities';
import { aiAnalysisPath } from '@pacs-ai/extension-core/src/utils/aiAnalysisUrl';

/** Study UIDs of the uploads the user may see (empty without uploads). */
export async function fetchUploadedStudyUIDs(): Promise<Set<string>> {
  try {
    const uploads = await uploadsRepository.GetUploads();
    const uids = new Set<string>();
    for (const upload of uploads as Array<{ studyInstanceUID?: unknown }>) {
      if (typeof upload?.studyInstanceUID === 'string') {
        uids.add(upload.studyInstanceUID);
      }
    }
    return uids;
  } catch (error) {
    return new Set();
  }
}

/**
 * Reloads the viewer on the study and analyses it again with AI: the reload
 * carries a one-time aiAutoRun nonce armed for this study (aiAnalysisPath).
 */
function reloadAndAnalyse(studyInstanceUID: string): void {
  const path = aiAnalysisPath(studyInstanceUID);
  const url = new URL(window.location.href);
  const armed = new URLSearchParams(path.split('?')[1] ?? '');
  armed.forEach((value, key) => url.searchParams.set(key, value));
  window.location.assign(url.toString());
}

interface UploadExamTypeProps {
  studyInstanceUID: string | null;
  /** Current main modality of the study. */
  modality: string;
  /** Test seam: what happens once the type is changed. */
  onChanged?: (studyInstanceUID: string) => void;
}

/**
 * "Exam type" of an uploaded study in the AI menu: when the type was detected
 * wrongly (or the file carried the wrong one), the user picks another; the
 * study's instances get the new Modality on the server (same study UID) and
 * the viewer reloads and runs the models of the new type.
 */
export default function UploadExamType({
  studyInstanceUID,
  modality,
  onChanged = reloadAndAnalyse,
}: UploadExamTypeProps) {
  const { t } = useTranslation('AIModelButton');
  const [uploaded, setUploaded] = useState(false);
  const [choice, setChoice] = useState<UploadModality | ''>('');
  const [state, setState] = useState<'idle' | 'saving' | 'failed'>('idle');

  useEffect(() => {
    let cancelled = false;
    setUploaded(false);
    setChoice('');
    setState('idle');
    if (!studyInstanceUID) {
      return;
    }
    void fetchUploadedStudyUIDs().then(uids => {
      if (!cancelled) {
        setUploaded(uids.has(studyInstanceUID));
      }
    });
    return () => {
      cancelled = true;
    };
  }, [studyInstanceUID]);

  if (!uploaded || !studyInstanceUID) {
    return null;
  }
  const current = isUploadModality(modality) ? modality : null;
  const selected = choice || current || '';
  const changed = !!choice && choice !== current;

  const apply = async () => {
    if (!changed || !choice) {
      return;
    }
    setState('saving');
    try {
      await uploadsRepository.ChangeUploadModality(studyInstanceUID, choice);
      onChanged(studyInstanceUID);
    } catch (error) {
      setState('failed');
    }
  };

  const label = (value: UploadModality) =>
    t(UPLOAD_MODALITY_LABELS[value].key, {
      defaultValue: UPLOAD_MODALITY_LABELS[value].defaultValue,
    });

  return (
    <div
      className="flex flex-col gap-1.5 rounded-xl border border-[#343B3A] bg-[#181C1D] px-3 py-2"
      data-testid="ai-menu-upload-exam-type"
    >
      <label className="flex items-center gap-2 text-xs">
        <span className="shrink-0 font-semibold">
          {t('AIMenuExamType', { defaultValue: 'Exam type' })}
        </span>
        <select
          className="min-w-0 flex-1 rounded border border-[#4A5251] bg-black px-2 py-1 text-xs text-white"
          data-testid="ai-menu-upload-exam-type-select"
          value={selected}
          disabled={state === 'saving'}
          onChange={event => {
            setChoice(event.target.value as UploadModality);
            setState('idle');
          }}
        >
          {!current && <option value="">{modality || '—'}</option>}
          {UPLOAD_MODALITIES.map(value => (
            <option
              key={value}
              value={value}
            >
              {label(value)}
            </option>
          ))}
        </select>
      </label>
      {changed ? (
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] text-[#A9B0A8]">
            {t('AIMenuExamTypeConfirm', {
              defaultValue: 'The study becomes {{type}} and is analysed again.',
              type: label(choice as UploadModality),
            })}
          </span>
          <button
            type="button"
            className="shrink-0 rounded-md bg-[#C8F03C] px-2.5 py-1 text-xs font-bold text-black disabled:opacity-60"
            data-testid="ai-menu-upload-exam-type-apply"
            disabled={state === 'saving'}
            onClick={() => void apply()}
          >
            {state === 'saving'
              ? t('AIMenuExamTypeSaving', { defaultValue: 'Changing…' })
              : t('AIMenuExamTypeApply', { defaultValue: 'Change and analyse' })}
          </button>
        </div>
      ) : (
        <span className="text-[11px] text-[#A9B0A8]">
          {t('AIMenuExamTypeHint', {
            defaultValue: 'Uploaded study: change the type if it is wrong.',
          })}
        </span>
      )}
      {state === 'failed' && (
        <span
          className="text-[11px] text-[#ff9b9b]"
          role="alert"
        >
          {t('AIMenuExamTypeFailed', { defaultValue: 'The exam type could not be changed.' })}
        </span>
      )}
    </div>
  );
}
