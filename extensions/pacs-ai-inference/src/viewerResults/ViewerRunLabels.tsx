import React, { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ViewerResultsRepository } from './viewerResultsRepository';
import { runChoiceEnabled } from '@pacs-ai/extension-core/src/runChoice/flag';
import {
  PHASE_LABELS,
  RUN_LABEL_MAX_LENGTH,
  normalizeRunLabel,
  runLabelSuggestions,
  sameRunLabel,
} from './viewerResultsModel';
import type { ViewerModelResult } from './types';

export interface ViewerRunLabelsProps {
  run: ViewerModelResult;
  repository: ViewerResultsRepository;
  canEdit: boolean;
  onLabelsChanged?: (run: ViewerModelResult, labels: string[]) => void;
}

/**
 * The labels of the run shown in the result drawer (PACS-447): chips, with a
 * remove button and an "Add label" field when the user may change them.
 * Labels are free text; the workspace's labels are offered as suggestions.
 * With the run choice switched on, a label is edited in place: click it, type
 * or pick the new one, Enter.
 */
export function ViewerRunLabels({
  run,
  repository,
  canEdit,
  onLabelsChanged,
}: ViewerRunLabelsProps) {
  const { t } = useTranslation('AIModelButton');
  const listId = useId();
  const labels = run.labels ?? [];
  const editable =
    canEdit && !!run.studyServiceJobId && !!repository.addRunLabel && !!repository.removeRunLabel;
  const inPlace = runChoiceEnabled();
  const replaceable = editable && inPlace && !!repository.replaceRunLabel;
  const [draft, setDraft] = useState('');
  const fieldRef = useRef<HTMLInputElement | null>(null);
  // The label being replaced, and the text typed for it.
  const [editing, setEditing] = useState<{ label: string; draft: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [workspaceLabels, setWorkspaceLabels] = useState<string[]>([]);

  useEffect(() => {
    if (!editable || !repository.loadRunLabelSuggestions) {
      return;
    }
    let cancelled = false;
    repository
      .loadRunLabelSuggestions()
      .then(loaded => {
        if (!cancelled) {
          setWorkspaceLabels(loaded);
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [editable, repository]);

  useEffect(() => {
    setDraft('');
    setEditing(null);
    setError(null);
  }, [run.studyServiceJobId]);

  const change = async (operation: () => Promise<string[]>) => {
    setBusy(true);
    setError(null);
    try {
      const updated = await operation();
      onLabelsChanged?.(run, updated);
      return true;
    } catch (_error: unknown) {
      setError(t('ViewerRunLabelError', { defaultValue: 'The label could not be saved.' }));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const refuseLabel = () =>
    setError(
      t('ViewerRunLabelInvalid', {
        max: RUN_LABEL_MAX_LENGTH,
        defaultValue: `A label has 1 to ${RUN_LABEL_MAX_LENGTH} characters.`,
      })
    );

  const replace = async () => {
    const label = normalizeRunLabel(editing?.draft);
    if (!editing || !label) {
      refuseLabel();
      return;
    }
    if (
      label === editing.label ||
      (await change(() => repository.replaceRunLabel!(run, editing.label, label)))
    ) {
      setEditing(null);
    }
  };

  // Pressed with the keyboard, a button that is disabled or goes away would lose the focus.
  const keepFocus = (event: React.MouseEvent) => {
    if (event.detail === 0) {
      fieldRef.current?.focus();
    }
  };

  const add = async () => {
    if (busy) {
      return;
    }
    const label = normalizeRunLabel(draft);
    if (!label) {
      refuseLabel();
      return;
    }
    if (labels.some(item => sameRunLabel(item, label))) {
      setDraft('');
      return;
    }
    if (await change(() => repository.addRunLabel!(run, label))) {
      setDraft('');
      setWorkspaceLabels(current =>
        current.some(item => sameRunLabel(item, label)) ? current : [label, ...current]
      );
    }
  };

  if (!labels.length && !editable) {
    return null;
  }

  return (
    <div
      className="mt-2 flex flex-wrap items-center gap-1.5 text-xs"
      data-testid="viewer-run-labels"
    >
      <span className="text-[#c5cbc5]">{t('ViewerRunLabels', { defaultValue: 'Labels' })}</span>
      {labels.map(label => (
        <span
          key={label}
          className="flex items-center gap-1 rounded-full border border-[#3ef1d1]/50 bg-[#3ef1d1]/10 px-2 py-0.5 font-semibold text-[#3ef1d1]"
          data-testid="viewer-run-label"
        >
          {editing?.label === label ? (
            <form
              onSubmit={event => {
                event.preventDefault();
                void replace();
              }}
            >
              <input
                type="text"
                autoFocus
                value={editing.draft}
                maxLength={RUN_LABEL_MAX_LENGTH + 20}
                list={listId}
                disabled={busy}
                placeholder={label}
                aria-label={t('ViewerRunLabelReplace', {
                  label,
                  defaultValue: `Replace label ${label}`,
                })}
                className="w-28 bg-transparent text-white placeholder:text-white/40 focus:outline-none"
                onChange={event => {
                  setEditing({ label, draft: event.target.value });
                  setError(null);
                }}
                onKeyDown={event => {
                  if (event.key === 'Escape') {
                    // Leaves the label as it was; the drawer stays open.
                    event.stopPropagation();
                    setEditing(null);
                    setError(null);
                  }
                }}
                data-testid="viewer-run-label-replace-input"
              />
            </form>
          ) : replaceable ? (
            <button
              type="button"
              className="hover:underline disabled:opacity-50"
              disabled={busy}
              title={t('ViewerRunLabelReplace', { label, defaultValue: `Replace label ${label}` })}
              onClick={() => {
                setEditing({ label, draft: '' });
                setError(null);
              }}
              data-testid="viewer-run-label-replace"
            >
              {label}
            </button>
          ) : (
            label
          )}
          {editable && (
            <button
              type="button"
              className="rounded-full px-1 leading-none text-white/70 hover:bg-white/20 hover:text-white disabled:opacity-50"
              disabled={busy}
              aria-label={t('ViewerRunLabelRemove', {
                label,
                defaultValue: `Remove label ${label}`,
              })}
              title={t('ViewerRunLabelRemove', { label, defaultValue: `Remove label ${label}` })}
              onClick={event => {
                keepFocus(event);
                void change(() => repository.removeRunLabel!(run, label));
              }}
              data-testid="viewer-run-label-remove"
            >
              ×
            </button>
          )}
        </span>
      ))}
      {!labels.length && (
        <span className="text-[#c5cbc5]">{t('ViewerRunNoLabels', { defaultValue: 'None' })}</span>
      )}
      {editable && (
        <form
          className="flex items-center gap-1"
          onSubmit={event => {
            event.preventDefault();
            void add();
          }}
        >
          <input
            ref={fieldRef}
            type="text"
            value={draft}
            maxLength={RUN_LABEL_MAX_LENGTH + 20}
            list={listId}
            // Not disabled: the field keeps the focus for the next label.
            readOnly={busy}
            placeholder={t('ViewerRunLabelAdd', { defaultValue: 'Add label' })}
            aria-label={t('ViewerRunLabelAdd', { defaultValue: 'Add label' })}
            className="w-32 rounded border border-white/20 bg-black/30 px-2 py-0.5 text-white placeholder:text-white/40 focus:border-[#3ef1d1] focus:outline-none"
            onChange={event => {
              setDraft(event.target.value);
              setError(null);
            }}
            data-testid="viewer-run-label-input"
          />
          <datalist id={listId}>
            {runLabelSuggestions(workspaceLabels, labels, inPlace ? PHASE_LABELS : []).map(
              label => (
                <option
                  key={label}
                  value={label}
                />
              )
            )}
          </datalist>
          <button
            type="submit"
            disabled={busy || !draft.trim()}
            onClick={keepFocus}
            className="rounded border border-white/20 px-2 py-0.5 font-semibold text-white/80 hover:bg-white/10 disabled:opacity-40"
            data-testid="viewer-run-label-submit"
          >
            {t('ViewerRunLabelAddButton', { defaultValue: 'Add' })}
          </button>
        </form>
      )}
      {inPlace && run.labelConflict && (
        <span
          role="status"
          className="basis-full text-[#ffd98a]"
          data-testid="viewer-run-label-conflict"
        >
          {t('ViewerRunLabelConflict', {
            defaultValue:
              'These labels contradict each other (before and after PCI): the phase the run was made for is kept.',
          })}
        </span>
      )}
      {error && (
        <span
          role="alert"
          className="basis-full text-[#ffb0b0]"
        >
          {error}
        </span>
      )}
    </div>
  );
}

export default ViewerRunLabels;
