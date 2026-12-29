import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import useStudyContext from '@pacs-ai/extension-core/src/hooks/useStudyContext';
import { formatViewerDate, formatViewerDay } from '@pacs-ai/extension-core/src/utils/viewerDate';
import type {
  GetInferenceAvailableModelsResponse,
  InferenceAdditionalMetadata,
  InferenceAvailableAdditionalMetadata,
  RunPhaseChoice,
  RunPhaseSource,
  UpstreamInputsSource,
} from '@pacs-ai/extension-core/src/api/inferenceDTO';
import { isInferenceSeriesEligible } from './isInferenceSeriesEligible';
import { SeriesRow } from './SeriesRow';
import { useDialogFocus } from './useDialogFocus';
import { useRunPhases } from './useRunPhases';
import { useUpstreamInputs } from './useUpstreamInputs';

type Details = Record<string, string | null>;

const shownValue = (value: unknown) => (value === null || value === undefined ? '' : String(value));
const isTrue = (value: string) => ['true', '1', '1.0'].includes(value.toLowerCase());
// "eGFR (mL/min/1.73 m²)" when the model gives a short label; else the long name.
const fieldLabel = ({ label, unit, name }: InferenceAvailableAdditionalMetadata) =>
  label ? (unit ? `${label} (${unit})` : label) : name;
// The option a value stands for: a computed 1.0 selects the option of value 1.
const optionValue = (
  options: InferenceAvailableAdditionalMetadata['options'] = [],
  value: string
) => {
  const option = options.find(
    item =>
      String(item.value) === value || (value.trim() !== '' && Number(item.value) === Number(value))
  );
  return option ? String(option.value) : '';
};

const FOCUS_RING =
  'outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white';
const FOOTER_BUTTON = `h-10 min-w-[104px] whitespace-nowrap rounded-lg border px-4 text-[13px] ${FOCUS_RING}`;
// aria-disabled, not disabled: a button that has done its work keeps the focus.
const TEXT_BUTTON = `h-8 rounded text-[13px] font-semibold text-[#C8F03C] hover:underline aria-disabled:cursor-default aria-disabled:text-[#A9B0A8] aria-disabled:no-underline ${FOCUS_RING}`;

type SelectSeriesModalProps = {
  isOpen: boolean;
  onClose: () => void;
  loading: boolean;
  initialSeriesSelection?: { studyInstanceUID: string; selectedSeries?: string[] };
  loadingMessage?: string;
  onDismissLoading?: () => void;
  dismissLoadingLabel?: string;
  // Takes the focus on close when what opened the dialog is gone, such as a menu entry.
  returnFocusTo?: React.RefObject<HTMLElement>;
} & (
  | {
      title: string;
      selectedInferenceModel: GetInferenceAvailableModelsResponse;
      // The model can be run without a list of series: the server then selects them. No series is
      // passed to applyPredictInferenceModel in that case.
      automaticSelection?: boolean;
      applyPredictInferenceModel: (
        containerId: string,
        series: string[],
        study: string,
        metadata: InferenceAdditionalMetadata,
        outputMode: string,
        // The procedure phase the user declared for the ticked series; absent when not asked.
        runPhase?: string
      ) => void;
      // For a model that reads other models' stored results of the exam.
      upstreamInputs?: UpstreamInputsSource | null;
      // For a model with procedure phases: a run on ticked series must say which phase it is.
      runPhases?: RunPhaseSource | null;
    }
  | { onSelect: (series: string[], study: string) => void; maxSeries: number }
);

export default function SelectSeriesModal(props: SelectSeriesModalProps) {
  if (!props.isOpen || typeof document === 'undefined') return null;
  return createPortal(<SeriesPicker {...props} />, document.body);
}

function SeriesPicker(props: SelectSeriesModalProps) {
  const { t, i18n } = useTranslation('AIModelButton');
  const french = !!i18n?.language?.toLowerCase().startsWith('fr');
  const english = !i18n?.language || i18n.language.toLowerCase().startsWith('en');
  const { selectedModalities } = useStudyContext();
  const model = 'selectedInferenceModel' in props ? props.selectedInferenceModel : undefined;
  const fields = model?.supportedAdditionalMetadata ?? [];
  const supported = model?.supportedDicomModalities;
  const accepts = (value?: string) =>
    !supported?.length || supported.some(m => value && (value.includes(m) || m.includes(value)));

  // One row per eligible series, in browser order. Keep the requested exam
  // even while its images are loading, so a prior cannot take its place.
  const listed = Object.values(selectedModalities).flatMap(group =>
    (group.displaySets ?? [])
      .filter(row => row.StudyInstanceUID && row.SeriesInstanceUID)
      .map(row => ({ row, readable: accepts(group.modality) && accepts(row.modality) }))
  );
  const rows = listed
    .filter(({ row, readable }) => readable && isInferenceSeriesEligible(row))
    .map(({ row }) => row);
  const exams = new Map<string, (typeof rows)[number]>(
    rows.map(row => [row.StudyInstanceUID, row])
  );
  const initial = props.initialSeriesSelection;
  const [study, setStudy] = useState(initial?.studyInstanceUID || '');
  const activeStudy = study || rows[0]?.StudyInstanceUID || '';
  // The exam first shown stays: another one that loads later cannot take its place.
  if (!study && activeStudy) {
    setStudy(activeStudy);
  }
  const series = new Map<string, (typeof rows)[number]>();
  for (const row of rows) {
    if (row.StudyInstanceUID === activeStudy && !series.has(row.SeriesInstanceUID)) {
      series.set(row.SeriesInstanceUID, row);
    }
  }

  // The other series of the exam are not rows; how many, and why, is said under the list.
  const notOffered = { documents: new Set<string>(), modality: new Set<string>() };
  for (const { row } of listed) {
    if (row.StudyInstanceUID === activeStudy && !series.has(row.SeriesInstanceUID)) {
      notOffered[isInferenceSeriesEligible(row) ? 'modality' : 'documents'].add(
        row.SeriesInstanceUID
      );
    }
  }
  // A series can hold both a still image and a cine: counted once.
  notOffered.modality.forEach(uid => notOffered.documents.delete(uid));

  const maximum =
    'maxSeries' in props ? props.maxSeries : props.selectedInferenceModel.dicomUploadMax;
  const limited = Number.isInteger(maximum) && maximum >= 0;
  const limit = limited ? Math.min(maximum, series.size) : series.size;
  const min = Math.max(1, model?.dicomUploadMin || 1);
  const uids = Array.from(series.keys());
  const firstSeries = uids.slice(0, limit);
  // Never ticked for the user: the server takes a list of series as the user's own choice and skips
  // checks of its automatic selection (DeepCORO-JEPA: fluoroscopy and device runs).
  const [chosen, setChosen] = useState(() => Array.from(new Set(initial?.selectedSeries)));
  const selected = chosen.filter(uid => series.has(uid));
  const count = selected.length;
  // A managed run cannot carry the details some models ask for. With too few series (or none) there
  // is no run at all, automatic or not.
  const enough = limit >= min;
  const canBeAutomatic =
    'automaticSelection' in props && !!props.automaticSelection && !fields.length && enough;
  // chosen, not selected: series the user ticked and that disappeared are not "no choice".
  const automatic = canBeAutomatic && !chosen.length;
  const enoughSeries = !!activeStudy && (automatic || (count >= min && count <= limit));
  const allChecked = count === limit && firstSeries.every(uid => selected.includes(uid));
  // With one series to choose, another row takes its place: no need to untick first.
  const single = limit === 1;
  const canBlock = limit < series.size && !single;

  // The procedure phase of a run on ticked series is the user's to say: asked for a model that
  // has several, never with the automatic selection (the server then plans the phases itself).
  const phaseSource = 'runPhases' in props ? props.runPhases : null;
  const runPhases = useRunPhases(phaseSource, activeStudy, selected, !automatic && !props.loading);
  const asksPhase = !automatic && count > 0 && runPhases.phases.length > 1;
  // The choice is of one model: it does not pass to another model shown in the same pop-up.
  const [phaseChosen, setPhaseChosen] = useState<{
    source: typeof phaseSource;
    phase: string;
  } | null>(null);
  const setPhaseChoice = (phase: string | null) =>
    setPhaseChosen(phase ? { source: phaseSource, phase } : null);
  const phaseChoice = phaseChosen && phaseChosen.source === phaseSource ? phaseChosen.phase : null;
  const runPhase =
    asksPhase && runPhases.phases.some(item => item.phase === phaseChoice) ? phaseChoice : null;
  // "Try again" stays where it is while the new answer is awaited: the focus stays on it.
  const [phaseRetried, setPhaseRetried] = useState(false);
  // Until the phases are read, it is not known whether the run has one to declare.
  const phasePending =
    !automatic &&
    count > 0 &&
    !runPhases.phases.length &&
    (runPhases.status === 'loading' || runPhases.status === 'error');
  const phaseReady = !phasePending && (!asksPhase || runPhase !== null);
  useEffect(() => {
    if (!phasePending) {
      setPhaseRetried(false);
    }
  }, [phasePending]);
  // The server's own word in French and in English; in another language the viewer's word for
  // the phases it knows, so one sentence is never in two languages.
  const phaseName = (item: RunPhaseChoice | undefined) => {
    const own = french ? item?.label.fr : english ? item?.label.en : null;
    const key = { diagnostic: 'ViewerPhaseDiagnostic', post_pci: 'ViewerPhasePostPci' }[
      item?.phase ?? ''
    ];
    return own || (key ? t(key) : item?.label.en || item?.label.fr || item?.phase || '');
  };
  // What the server warns of for the chosen phase, said before the run starts.
  const phaseWarning = runPhases.phases.find(item => item.phase === runPhase)?.warning;
  const suggested = runPhases.phases.find(item => item.phase === runPhases.suggestedPhase);
  const phaseButtons = useRef(new Map<string, HTMLButtonElement>());
  const pressOnPhase = (event: React.KeyboardEvent, index: number) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
    if (!step) {
      return;
    }
    event.preventDefault();
    const { phases } = runPhases;
    const next = phases[(index + step + phases.length) % phases.length];
    setPhaseChoice(next.phase);
    phaseButtons.current.get(next.phase)?.focus();
  };

  const [showDetails, setShowDetails] = useState(false);
  const canSubmit = enoughSeries && phaseReady;
  // Re-confirm the selection if a series disappears during metadata entry.
  const inDetails = showDetails && canSubmit && chosen.length === count;
  const upstreamSource = 'upstreamInputs' in props ? props.upstreamInputs : null;
  const upstreamRoles = upstreamSource?.declaration.roles ?? [];
  const roleOfField = new Map(
    upstreamRoles.flatMap(role => role.fields.map(field => [field, role] as const))
  );
  // `details` holds what the user typed. A field an upstream model fills
  // starts empty, so its computed value shows until the user types over it.
  const defaults = (): Details =>
    Object.fromEntries(
      fields.map(field => [
        field.id,
        field.type === 'boolean' && !roleOfField.has(field.id) ? 'true' : null,
      ])
    );
  const [details, setDetails] = useState(defaults);
  const upstream = useUpstreamInputs(upstreamSource, activeStudy, inDetails);
  const computed = (id: string) => shownValue(upstream.derived?.fields[id]?.value);
  // Readable text of a computed value in the viewer language, when given.
  const computedText = (id: string) => {
    const display = upstream.derived?.fields[id]?.display;
    return (french ? display?.fr || display?.en : display?.en || display?.fr) || '';
  };
  const missing = fields.some(
    field => field.required && !details[field.id]?.trim() && !computed(field.id)
  );
  const runLabel = (roleName: string, jobId = upstream.chosen[roleName]) => {
    const role = upstreamRoles.find(item => item.role === roleName);
    const run = upstream.runs[roleName]?.find(item => item.jobId === jobId);
    return [role?.label || run?.modelName || roleName, run?.modelVersion].filter(Boolean).join(' ');
  };
  const select = (uids: string[]) => {
    setStudy(activeStudy);
    // Back to the automatic selection: the phase said for the series that were ticked is not
    // the phase of the ones ticked next.
    if (!uids.length) {
      setPhaseChoice(null);
    }
    setChosen(uids);
    setShowDetails(false);
  };
  // The row the keys are on (the list is one stop for Tab), and the row ticked last, where
  // Shift+click starts from. Unticking forgets it: a range never brings back a cleared series.
  const [current, setCurrent] = useState('');
  const currentRow = series.has(current) ? current : uids[0];
  const anchor = useRef('');
  const rowElements = useRef(new Map<string, HTMLDivElement>());
  const toggle = (uid: string) => {
    if (selected.includes(uid)) {
      anchor.current = '';
      select(selected.filter(item => item !== uid));
    } else if (single || count < limit) {
      anchor.current = uid;
      select(single ? [uid] : [...selected, uid]);
    }
  };
  const tickRange = (from: number, to: number) => {
    const range = uids.slice(Math.min(from, to), Math.max(from, to) + 1);
    // From the start of the range: what the limit leaves out is at its far end.
    const added = (from > to ? range.reverse() : range).filter(uid => !selected.includes(uid));
    const next = [...selected, ...added.slice(0, Math.max(0, limit - count))];
    if (next.includes(uids[to])) {
      anchor.current = uids[to];
    }
    select(next);
  };
  const clickRow = (event: React.MouseEvent, uid: string) => {
    const from = uids.indexOf(anchor.current);
    if (event.shiftKey && from >= 0 && !single) {
      tickRange(from, uids.indexOf(uid));
    } else {
      toggle(uid);
    }
  };
  const pressOnRow = (event: React.KeyboardEvent, uid: string) => {
    if (event.ctrlKey || event.metaKey || event.altKey) {
      return;
    }
    const index = uids.indexOf(uid);
    const target = {
      ArrowDown: Math.min(index + 1, uids.length - 1),
      ArrowUp: Math.max(index - 1, 0),
      Home: 0,
      End: uids.length - 1,
    }[event.key];
    if (target !== undefined) {
      event.preventDefault();
      if (event.shiftKey && !single) {
        tickRange(index, target);
      }
      rowElements.current.get(uids[target])?.focus();
    } else if (event.key === ' ' || event.key === 'Enter') {
      event.preventDefault();
      if (!event.repeat) {
        toggle(uid);
      }
    }
  };
  const submit = () => {
    if (!canSubmit || props.loading) return;
    if ('onSelect' in props) return props.onSelect(selected, activeStudy);
    if (fields.length && !inDetails) {
      setChosen(selected);
      return setShowDetails(true);
    }
    if (missing) return;
    const { containerId, outputMode } = props.selectedInferenceModel;
    // Typed values only: the model recomputes the others from the chosen runs.
    const metadata: InferenceAdditionalMetadata = Object.keys(upstream.chosen).length
      ? { ...details, upstreamRuns: upstream.chosen }
      : details;
    props.applyPredictInferenceModel(
      containerId,
      selected,
      activeStudy,
      metadata,
      outputMode,
      ...(runPhase ? [runPhase] : [])
    );
  };

  const renderField = (field: InferenceAvailableAdditionalMetadata) => {
    const { id, type, required, options } = field;
    const typed = details[id];
    const fromModel = computed(id);
    const derivedField = upstream.derived?.fields[id];
    const usesModelValue = !typed && !!fromModel;
    const source = derivedField?.source ? runLabel(derivedField.source) : '';
    const perModel =
      derivedField && !derivedField.sameForAllModels
        ? Object.entries(derivedField.columns)
            // "ai_calcif_burden_aki" reads "AKI" beside its own field.
            .map(
              ([column, value]) =>
                `${
                  column.startsWith(`${id}_`) ? column.slice(id.length + 1).toUpperCase() : column
                } ${shownValue(value)}`
            )
            .join(' · ')
        : '';
    const fromModelText = computedText(id);
    const value =
      typed ??
      (options?.length
        ? optionValue(options, fromModel)
        : type === 'boolean' && fromModel
          ? String(isTrue(fromModel))
          : fromModel);
    const input = {
      required,
      value,
      className: 'rounded-lg bg-[#323631] px-3 py-2',
      onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
        setDetails({ ...details, [id]: event.target.value || null }),
    };
    return (
      <label
        key={id}
        className="grid grid-cols-2 items-center gap-2"
      >
        <span
          className="flex flex-wrap items-center gap-x-2 gap-y-1"
          data-testid="additional-field-label"
        >
          <span>
            {fieldLabel(field)}
            {required && ' *'}
          </span>
          {fromModel && (
            <span
              className={`rounded-full border px-2 py-0.5 text-xs font-semibold ${
                usesModelValue
                  ? 'border-[#B79CFF] bg-[#3A2F5C] text-[#E3D8FF]'
                  : 'border-white/30 text-white/80'
              }`}
              data-testid="upstream-ai-chip"
              data-field={id}
              data-state={usesModelValue ? 'ai' : 'typed'}
            >
              {t(usesModelValue ? 'UpstreamInputsFrom' : 'UpstreamInputsReplaced', {
                source,
                value: fromModelText || fromModel,
              })}
              {usesModelValue && fromModelText && ` · ${fromModelText}`}
            </span>
          )}
        </span>
        <span className="flex min-w-0 flex-col gap-1">
          {options?.length ? (
            <select {...input}>
              <option value="">—</option>
              {options.map(option => (
                <option
                  key={String(option.value)}
                  value={String(option.value)}
                >
                  {option.label}
                </option>
              ))}
            </select>
          ) : type === 'boolean' ? (
            <select {...input}>
              {roleOfField.has(id) && <option value="">—</option>}
              <option value="true">True</option>
              <option value="false">False</option>
            </select>
          ) : (
            <input
              {...input}
              type={type === 'number' ? 'number' : 'text'}
            />
          )}
          {perModel && (
            <span
              className="text-white/70"
              data-testid={`upstream-field-${id}`}
            >
              {perModel}
            </span>
          )}
        </span>
      </label>
    );
  };
  // Fields in groups ("Clinical", "AI angiography") in order of first
  // appearance; a form without groups keeps one plain list.
  const groups: {
    group: string;
    label: string;
    members: InferenceAvailableAdditionalMetadata[];
  }[] = [];
  const grouped = fields.some(field => field.group);
  for (const field of fields) {
    const group = grouped ? field.group || '' : '';
    const last = groups.find(item => item.group === group);
    if (last) {
      last.members.push(field);
    } else {
      groups.push({ group, label: field.groupLabel || group, members: [field] });
    }
  }

  const requirement = !model
    ? t('SeriesModalLimit', { max: maximum })
    : !limited
      ? min > 1 && t('SeriesModalAtLeast', { min })
      : min === maximum
        ? t('SeriesModalExactly', { max: maximum })
        : min > 1
          ? t('SeriesModalRange', { min, max: maximum })
          : t('SeriesModalUpTo', { max: maximum });
  const hint = !series.size
    ? ''
    : !enough
      ? t('SeriesModalInsufficient', { min })
      : !automatic && count < min
        ? min > 1
          ? t('SeriesModalNeedMore', { min })
          : t('SeriesModalNoneSelected')
        : count > limit
          ? t('SeriesModalMaximumReached', { max: limit })
          : phasePending
            ? runPhases.status === 'error'
              ? // The run on ticked series waits; the automatic selection does not need the phases.
                t(canBeAutomatic ? 'SeriesModalPhaseErrorAutomatic' : 'SeriesModalPhaseError', {
                  clear: t('SeriesModalClear'),
                })
              : t('SeriesModalPhaseLoading')
            : asksPhase && !runPhase
              ? t('SeriesModalPhaseNeeded')
              : canBlock && count >= limit
                ? t('SeriesModalMaximumReached', { max: limit })
                : '';
  // What the server reads in the ticked series, in one line; nothing when it does not say.
  const PHASE_REASONS: Record<string, string> = {
    after_pci_on_treated_side: 'SeriesModalPhaseAfterPci',
    before_and_after_pci: 'SeriesModalPhaseBeforeAndAfterPci',
    before_pci: 'SeriesModalPhaseBeforePci',
    untreated_side_only: 'SeriesModalPhaseUntreatedSide',
    no_pci_seen: 'SeriesModalPhaseNoPci',
  };
  const phaseAdvice = !suggested
    ? ''
    : runPhase && runPhase !== suggested.phase
      ? t('SeriesModalPhaseDiffers', {
          chosen: phaseName(runPhases.phases.find(item => item.phase === runPhase)),
          suggested: phaseName(suggested),
        })
      : t(PHASE_REASONS[runPhases.reason ?? ''] ?? 'SeriesModalPhaseSuggested', {
          phase: phaseName(suggested),
        });
  const action =
    'onSelect' in props
      ? 'SeriesModalAdd'
      : fields.length && !inDetails
        ? 'SeriesModalContinue'
        : 'SeriesModalApply';
  const dialog = useDialogFocus({
    step: props.loading ? 'loading' : inDetails ? 'details' : 'series',
    onEscape: props.loading ? undefined : inDetails ? () => setShowDetails(false) : props.onClose,
    returnFocusTo: props.returnFocusTo,
  });
  // The focus starts on a series: what is above it is read with the dialog's name.
  const description = props.loading
    ? undefined
    : inDetails
      ? 'select-series-requirement'
      : 'select-series-requirement select-series-exam select-series-mode';
  const keepKey = (event: React.KeyboardEvent) => event.stopPropagation();

  return (
    <div
      id="modal"
      ref={dialog.ref}
      role="dialog"
      aria-modal="true"
      aria-labelledby="modal-title"
      aria-describedby={description}
      tabIndex={-1}
      onKeyDown={dialog.onKeyDown}
      onKeyUp={keepKey}
      onKeyPress={keepKey}
      className="fixed inset-0 z-[99999] flex bg-black/60 p-3 text-[13px] text-[#F2F4F1] outline-none"
    >
      <div className="m-auto flex max-h-full w-full max-w-[640px] flex-col overflow-hidden rounded-2xl border border-[#383F3E] bg-[#1E2224] shadow-[0_24px_60px_rgba(0,0,0,0.65)]">
        <div className="shrink-0 px-4 pb-3 pt-3.5">
          <h1
            id="modal-title"
            className="break-words text-[15px] font-bold"
          >
            {'title' in props ? props.title : t('SeriesModalChatTitle')}
          </h1>
          {!props.loading && (
            <p
              id="select-series-requirement"
              className="text-[12px] text-[#A9B0A8]"
              data-testid="select-series-requirement"
            >
              {requirement}
            </p>
          )}
        </div>
        {props.loading ? (
          <div className="flex min-h-[200px] flex-col items-center justify-center gap-4 px-4 pb-4">
            <div className="h-8 w-8 animate-spin rounded-full border-2 border-white/20 border-t-white" />
            <p role="status">{props.loadingMessage || t('SeriesModalLoading')}</p>
            {props.onDismissLoading && (
              <button
                className="rounded-lg bg-white/10 px-4 py-2"
                onClick={props.onDismissLoading}
              >
                {props.dismissLoadingLabel || t('AIMenuClose')}
              </button>
            )}
          </div>
        ) : (
          <>
            {inDetails ? (
              <div
                role="group"
                aria-labelledby="select-series-details"
                tabIndex={-1}
                data-dialog-focus
                className="min-h-0 flex-1 space-y-3 overflow-y-auto border-t border-[#2E3434] px-4 py-3 outline-none"
              >
                {upstreamRoles.length > 0 && (
                  <section
                    className="space-y-2 rounded-lg border border-[#3a403a] bg-[#1f231f] p-3"
                    aria-labelledby="upstream-inputs-title"
                    data-testid="upstream-inputs"
                  >
                    <h2
                      id="upstream-inputs-title"
                      className="font-semibold"
                    >
                      {t('UpstreamInputsTitle')}
                    </h2>
                    <p className="text-white/70">{t('UpstreamInputsHelp')}</p>
                    {upstreamRoles.map(role => {
                      const runs = upstream.runs[role.role] ?? [];
                      return (
                        <label
                          key={role.role}
                          className="grid grid-cols-2 items-center gap-2"
                        >
                          <span>{role.label || role.role}</span>
                          {runs.length ? (
                            <select
                              value={upstream.chosen[role.role] ?? ''}
                              className="min-w-0 rounded-lg bg-[#323631] px-3 py-2"
                              data-testid={`upstream-run-${role.role}`}
                              onChange={event => upstream.choose(role.role, event.target.value)}
                            >
                              {runs.map(run => (
                                <option
                                  key={run.jobId}
                                  value={run.jobId}
                                >
                                  {[run.modelVersion, formatViewerDate(run.completedAt)]
                                    .filter(Boolean)
                                    .join(' · ')}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <span
                              className="text-white/70"
                              data-testid={`upstream-run-${role.role}`}
                            >
                              {upstream.status === 'loading' && !upstream.derived
                                ? t('UpstreamInputsLoading')
                                : t('UpstreamInputsNotAvailable')}
                            </span>
                          )}
                        </label>
                      );
                    })}
                    {upstream.status === 'loading' && (
                      <p role="status">{t('UpstreamInputsLoading')}</p>
                    )}
                    {upstream.status === 'error' && (
                      <p
                        role="alert"
                        className="text-[#F5C451]"
                      >
                        {t('UpstreamInputsError')}
                      </p>
                    )}
                    {upstream.derived?.warnings.map(warning => (
                      <p
                        key={warning}
                        className="text-[#F5C451]"
                      >
                        {warning}
                      </p>
                    ))}
                  </section>
                )}
                <h2 id="select-series-details">{t('SeriesModalDetails')}</h2>
                {groups.map(({ group, label, members }) =>
                  group ? (
                    <details
                      key={group}
                      open
                      className="rounded-lg border border-[#3a403a] bg-[#1f231f] p-3"
                      data-testid="additional-field-group"
                      data-group={group}
                    >
                      <summary className="cursor-pointer font-semibold">{label}</summary>
                      <div className="mt-3 space-y-3">{members.map(renderField)}</div>
                    </details>
                  ) : (
                    <React.Fragment key="">{members.map(renderField)}</React.Fragment>
                  )
                )}
              </div>
            ) : (
              <div
                className="min-h-0 flex-1 overflow-y-auto border-t border-[#2E3434] px-4 pb-3 [scrollbar-gutter:stable]"
                data-testid="select-series-scroll"
              >
                <label
                  id="select-series-exam"
                  htmlFor="ai-exam-selection"
                  className="flex items-center gap-3 pt-3"
                >
                  {t('SeriesModalExam')}
                  <select
                    id="ai-exam-selection"
                    value={activeStudy}
                    className="h-9 min-w-0 flex-1 rounded-md border border-[#8E968D] bg-[#161A1B] px-2 text-[13px] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#C8F03C]"
                    onChange={event => {
                      setStudy(event.target.value);
                      setPhaseChoice(null);
                      setChosen([]);
                      setCurrent('');
                      anchor.current = '';
                      setDetails(defaults());
                      setShowDetails(false);
                    }}
                  >
                    {!exams.has(activeStudy) && (
                      <option value={activeStudy}>{t('SeriesModalUnavailable')}</option>
                    )}
                    {Array.from(exams.values(), (exam, index) => (
                      <option
                        key={exam.StudyInstanceUID}
                        value={exam.StudyInstanceUID}
                      >
                        {[
                          t('SeriesModalExamOption', { index: index + 1 }),
                          formatViewerDay(exam.studyDate),
                          exam.studyDescription,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </option>
                    ))}
                  </select>
                </label>
                {canBeAutomatic && (
                  <div
                    id="select-series-mode"
                    className={`mt-3 rounded-lg border px-3 py-2 ${
                      automatic ? 'border-[#C8F03C] bg-[#2A3226]' : 'border-[#383F3E] bg-[#262C2E]'
                    }`}
                    data-testid="select-series-mode"
                    data-mode={automatic ? 'automatic' : 'manual'}
                  >
                    {/* Both texts take their place, one is seen: the list never moves. */}
                    <div className="grid">
                      {[true, false].map(mode => (
                        <div
                          key={String(mode)}
                          aria-hidden={mode !== automatic || undefined}
                          className={`col-start-1 row-start-1 ${mode === automatic ? '' : 'invisible'}`}
                        >
                          <p className="font-semibold">
                            {t(mode ? 'SeriesModalAutomatic' : 'SeriesModalManual')}
                          </p>
                          <p className="text-[12px] leading-4 text-[#A9B0A8]">
                            {t(mode ? 'SeriesModalAutomaticHelp' : 'SeriesModalManualHelp', {
                              clear: t('SeriesModalClear'),
                            })}
                          </p>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
                {series.size > 0 && (
                  <>
                    <div className="sticky top-0 z-10 flex flex-wrap items-center gap-x-4 bg-[#1E2224] py-1.5">
                      {(!single || series.size === 1) && (
                        <button
                          type="button"
                          className={TEXT_BUTTON}
                          aria-disabled={allChecked || undefined}
                          onClick={() => !allChecked && select(firstSeries)}
                        >
                          {limit < series.size
                            ? t('SeriesModalSelectMaximum')
                            : t('SeriesModalSelectAll')}
                        </button>
                      )}
                      <button
                        type="button"
                        className={TEXT_BUTTON}
                        aria-disabled={!chosen.length || undefined}
                        onClick={() => {
                          anchor.current = '';
                          if (chosen.length) {
                            select([]);
                          }
                        }}
                      >
                        {t('SeriesModalClear')}
                      </button>
                    </div>
                    <p
                      id="select-series-keys"
                      className="pb-2 text-[11px] text-[#A9B0A8]"
                    >
                      {t(single ? 'SeriesModalKeysSingle' : 'SeriesModalKeys')}
                    </p>
                  </>
                )}
                {!series.size && (
                  <p
                    id="select-series-empty"
                    className="py-5 text-center text-[#A9B0A8]"
                  >
                    {t('SeriesModalNoData')}
                  </p>
                )}
                <div
                  role="group"
                  aria-label={t('SeriesModalSeries')}
                  aria-describedby={series.size ? 'select-series-keys' : undefined}
                  className="flex flex-col gap-2"
                >
                  {Array.from(series, ([uid, row]) => {
                    const checked = selected.includes(uid);
                    return (
                      <SeriesRow
                        key={uid}
                        ref={element => {
                          if (element) {
                            rowElements.current.set(uid, element);
                          } else {
                            rowElements.current.delete(uid);
                          }
                        }}
                        row={row}
                        checked={checked}
                        blocked={canBlock && !checked && count >= limit}
                        reserveReason={canBlock}
                        tabIndex={uid === currentRow ? 0 : -1}
                        onFocus={() => setCurrent(uid)}
                        onClick={event => clickRow(event, uid)}
                        onKeyDown={event => pressOnRow(event, uid)}
                      />
                    );
                  })}
                </div>
                {(notOffered.documents.size > 0 || notOffered.modality.size > 0) && (
                  <div
                    className="pt-3 text-[12px] text-[#A9B0A8]"
                    data-testid="select-series-not-offered"
                  >
                    {notOffered.documents.size > 0 && (
                      <p>{t('SeriesModalHiddenDocuments', { count: notOffered.documents.size })}</p>
                    )}
                    {notOffered.modality.size > 0 && (
                      <p>
                        {t('SeriesModalHiddenModality', {
                          count: notOffered.modality.size,
                          modalities: supported?.join(', '),
                        })}
                      </p>
                    )}
                  </div>
                )}
              </div>
            )}
            <div
              className="shrink-0 border-t border-[#2E3434] bg-[#1A1E1F] px-4 py-3"
              data-testid="select-series-footer"
            >
              {!inDetails && asksPhase && (
                <div
                  className="pb-2"
                  data-testid="select-series-phase"
                >
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                    <p
                      id="select-series-phase-label"
                      className="text-[13px] font-semibold"
                    >
                      {t('SeriesModalPhase')}
                    </p>
                    <div
                      role="radiogroup"
                      aria-labelledby="select-series-phase-label"
                      aria-describedby={phaseAdvice ? 'select-series-phase-advice' : undefined}
                      aria-required="true"
                      className="flex flex-wrap gap-2"
                    >
                      {runPhases.phases.map((item, index) => {
                        const checked = item.phase === runPhase;
                        return (
                          <button
                            key={item.phase}
                            ref={element => {
                              if (element) {
                                phaseButtons.current.set(item.phase, element);
                              } else {
                                phaseButtons.current.delete(item.phase);
                              }
                            }}
                            type="button"
                            role="radio"
                            aria-checked={checked}
                            // One stop for Tab: the chosen phase, else the first.
                            tabIndex={checked || (!runPhase && index === 0) ? 0 : -1}
                            className={`inline-flex h-8 min-w-[104px] items-center justify-center whitespace-nowrap rounded-lg border px-3 text-[13px] font-semibold ${FOCUS_RING} ${
                              checked
                                ? 'border-[#C8F03C] bg-[#2A3226] text-[#F2F4F1]'
                                : 'border-[#8E968D] hover:bg-white/10'
                            }`}
                            onClick={() => setPhaseChoice(item.phase)}
                            onKeyDown={event => pressOnPhase(event, index)}
                            data-testid="select-series-phase-option"
                            data-phase={item.phase}
                          >
                            {/* The choice is drawn, not only coloured. */}
                            <span
                              aria-hidden="true"
                              className={`mr-2 inline-flex h-3 w-3 items-center justify-center rounded-full border ${
                                checked ? 'border-[#C8F03C]' : 'border-[#8E968D]'
                              }`}
                              data-testid="select-series-phase-mark"
                            >
                              {checked && (
                                <span className="h-1.5 w-1.5 rounded-full bg-[#C8F03C]" />
                              )}
                            </span>
                            {phaseName(item)}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  {/* The line keeps its place with or without advice: the buttons do not move. */}
                  <p
                    id="select-series-phase-advice"
                    aria-live="polite"
                    className={`min-h-[16px] pt-1 text-[12px] leading-4 ${
                      runPhase && suggested && runPhase !== suggested.phase
                        ? 'text-[#F5C451]'
                        : 'text-[#A9B0A8]'
                    }`}
                    data-testid="select-series-phase-advice"
                    data-state={
                      !phaseAdvice
                        ? 'none'
                        : runPhase && runPhase !== suggested?.phase
                          ? 'differs'
                          : 'suggested'
                    }
                  >
                    {phaseAdvice}
                  </p>
                  {phaseWarning && (
                    <p
                      role="note"
                      className="pt-1 text-[12px] leading-4 text-[#F5C451]"
                      data-testid="select-series-phase-warning"
                    >
                      {t(
                        phaseWarning === 'model_not_validated_after_stenting'
                          ? 'SeriesModalPhaseWarningStent'
                          : 'SeriesModalPhaseWarningOther'
                      )}
                    </p>
                  )}
                </div>
              )}
              {!inDetails && phasePending && (runPhases.status === 'error' || phaseRetried) && (
                <button
                  type="button"
                  className={TEXT_BUTTON}
                  aria-disabled={runPhases.status !== 'error'}
                  onClick={() => {
                    if (runPhases.status === 'error') {
                      setPhaseRetried(true);
                      runPhases.retry();
                    }
                  }}
                  data-testid="select-series-phase-retry"
                >
                  {t('SeriesModalPhaseRetry')}
                </button>
              )}
              {!inDetails && (
                // Two lines in a narrow window, one in a wide one, with or without a reason: the
                // buttons and the list stay where they are.
                <p
                  id="select-series-reason"
                  aria-live="polite"
                  className="min-h-[32px] text-[12px] leading-4 text-[#F5C451] sm:min-h-[16px]"
                >
                  {hint}
                </p>
              )}
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2 pt-1">
                {!inDetails && (
                  <p
                    role="status"
                    className="grow text-[13px] font-semibold"
                    data-testid="select-series-status"
                    data-selected={count}
                    data-maximum={limited ? maximum : ''}
                    data-available={series.size}
                  >
                    {automatic
                      ? t('SeriesModalAutomatic')
                      : t(limited ? 'SeriesModalStatus' : 'SeriesModalStatusNoLimit', {
                          selected: count,
                          max: maximum,
                          available: series.size,
                        })}
                  </p>
                )}
                <div className="ml-auto flex gap-2">
                  <button
                    type="button"
                    className={`${FOOTER_BUTTON} border-[#8E968D] hover:bg-white/10`}
                    onClick={inDetails ? () => setShowDetails(false) : props.onClose}
                  >
                    {t(inDetails ? 'SeriesModalBack' : 'SeriesModalCancel')}
                  </button>
                  <button
                    type="button"
                    className={`${FOOTER_BUTTON} border-[#C8F03C] bg-[#C8F03C] font-bold text-[#0B0D0C] hover:bg-[#D9FF66] disabled:cursor-not-allowed disabled:border-[#2E3434] disabled:bg-[#2E3434] disabled:text-[#A9B0A8]`}
                    data-testid="select-series-apply"
                    aria-describedby={
                      inDetails
                        ? undefined
                        : hint
                          ? 'select-series-reason'
                          : !series.size
                            ? 'select-series-empty'
                            : undefined
                    }
                    onClick={submit}
                    disabled={!canSubmit || (inDetails && missing)}
                  >
                    {t(action)}
                  </button>
                </div>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
