import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import useStudyContext from '@pacs-ai/extension-core/src/hooks/useStudyContext';
import { formatViewerDate } from '@pacs-ai/extension-core/src/utils/viewerDate';
import type {
  GetInferenceAvailableModelsResponse,
  InferenceAdditionalMetadata,
  InferenceAvailableAdditionalMetadata,
  UpstreamInputsSource,
} from '@pacs-ai/extension-core/src/api/inferenceDTO';
import { isInferenceSeriesEligible } from './isInferenceSeriesEligible';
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

type SelectSeriesModalProps = {
  isOpen: boolean;
  onClose: () => void;
  loading: boolean;
  initialSeriesSelection?: { studyInstanceUID: string; selectedSeries?: string[] };
  loadingMessage?: string;
  onDismissLoading?: () => void;
  dismissLoadingLabel?: string;
} & (
  | {
      title: string;
      selectedInferenceModel: GetInferenceAvailableModelsResponse;
      applyPredictInferenceModel: (
        containerId: string,
        series: string[],
        study: string,
        metadata: InferenceAdditionalMetadata,
        outputMode: string
      ) => void;
      // For a model that reads other models' stored results of the exam.
      upstreamInputs?: UpstreamInputsSource | null;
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
  const { selectedModalities } = useStudyContext();
  const model = 'selectedInferenceModel' in props ? props.selectedInferenceModel : undefined;
  const fields = model?.supportedAdditionalMetadata ?? [];
  const supported = model?.supportedDicomModalities;
  const accepts = (value?: string) =>
    !supported?.length || supported.some(m => value && (value.includes(m) || m.includes(value)));

  // One row per eligible series, in browser order. Keep the requested exam
  // even while its images are loading, so a prior cannot take its place.
  const rows = Object.values(selectedModalities)
    .filter(group => accepts(group.modality))
    .flatMap(group => group.displaySets ?? [])
    .filter(
      row =>
        row.StudyInstanceUID &&
        row.SeriesInstanceUID &&
        accepts(row.modality) &&
        isInferenceSeriesEligible(row)
    );
  const exams = new Map<string, (typeof rows)[number]>(
    rows.map(row => [row.StudyInstanceUID, row])
  );
  const initial = props.initialSeriesSelection;
  const [study, setStudy] = useState(initial?.studyInstanceUID || '');
  const activeStudy = study || rows[0]?.StudyInstanceUID || '';
  const series = new Map<string, (typeof rows)[number]>();
  for (const row of rows) {
    if (row.StudyInstanceUID === activeStudy && !series.has(row.SeriesInstanceUID)) {
      series.set(row.SeriesInstanceUID, row);
    }
  }

  const maximum =
    'maxSeries' in props ? props.maxSeries : props.selectedInferenceModel.dicomUploadMax;
  const limited = Number.isInteger(maximum) && maximum >= 0;
  const limit = limited ? Math.min(maximum, series.size) : series.size;
  const min = Math.max(1, model?.dicomUploadMin || 1);
  const [chosen, setChosen] = useState(() => Array.from(new Set(initial?.selectedSeries)));
  const selected = chosen.filter(uid => series.has(uid));
  const count = selected.length;
  const canSubmit = count >= min && count <= limit && !!activeStudy;
  const [first, setFirst] = useState<string>();
  const requested = Number(first ?? limit);
  const firstSeries = (n: number) => Array.from(series.keys()).slice(0, Math.min(n, limit));
  const allChecked =
    count > 0 && count === limit && firstSeries(limit).every(uid => selected.includes(uid));

  const [showDetails, setShowDetails] = useState(false);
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
    setChosen(uids);
    setShowDetails(false);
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
    props.applyPredictInferenceModel(containerId, selected, activeStudy, metadata, outputMode);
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
  const hint =
    limit < min && series.size > 0
      ? t('SeriesModalInsufficient', { min })
      : count >= limit && limit < series.size
        ? t('SeriesModalMaximumReached', { max: limit })
        : count > 0 && count < min && t('SeriesModalNeedMore', { min });
  const action =
    'onSelect' in props
      ? 'SeriesModalAdd'
      : fields.length && !inDetails
        ? 'SeriesModalContinue'
        : 'SeriesModalApply';

  return (
    <div
      id="modal"
      role="dialog"
      aria-modal="true"
      aria-labelledby="modal-title"
      className="fixed inset-0 z-[99999] flex overflow-y-auto bg-black/60 p-3 text-sm text-white"
    >
      <div className="m-auto flex max-h-[95vh] w-full max-w-[640px] flex-col gap-3 rounded-xl bg-[#151815] p-5 shadow-xl">
        <div>
          <h1
            id="modal-title"
            className="text-lg font-bold"
          >
            {'title' in props ? props.title : t('SeriesModalChatTitle')}
          </h1>
          {!props.loading && (
            <p
              className="text-[#C8F469]"
              data-testid="select-series-requirement"
            >
              {requirement}
            </p>
          )}
        </div>
        {props.loading ? (
          <div className="flex min-h-[200px] flex-col items-center justify-center gap-4">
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
              <div className="space-y-3 overflow-y-auto">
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
                <h2>{t('SeriesModalDetails')}</h2>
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
              <>
                <label
                  htmlFor="ai-exam-selection"
                  className="flex items-center gap-3"
                >
                  {t('SeriesModalExam')}
                  <select
                    id="ai-exam-selection"
                    value={activeStudy}
                    className="min-w-0 flex-1 rounded-lg bg-[#323631] p-2"
                    onChange={event => {
                      setStudy(event.target.value);
                      setChosen([]);
                      setFirst(undefined);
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
                          exam.studyDate?.replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3'),
                          exam.studyDescription,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="flex flex-wrap items-center gap-2">
                  <label htmlFor="first-series-count">{t('SeriesModalSelectFirst')}</label>
                  <input
                    id="first-series-count"
                    type="number"
                    min={1}
                    max={limit}
                    step={1}
                    value={first ?? limit}
                    disabled={!limit}
                    onChange={event => setFirst(event.target.value)}
                    className="w-16 rounded-lg bg-[#323631] px-2 py-2"
                  />
                  <span>{t('SeriesModalSeriesUnit')}</span>
                  <button
                    disabled={!limit || !Number.isInteger(requested) || requested < 1}
                    onClick={() => {
                      const next = firstSeries(requested);
                      setFirst(String(next.length));
                      select(next);
                    }}
                    className="rounded-lg bg-white/10 px-3 py-2 disabled:opacity-50"
                  >
                    {t('SeriesModalSelect')}
                  </button>
                  <button
                    className="ml-auto text-[#C8F469] disabled:opacity-50"
                    disabled={!limit}
                    onClick={() => {
                      setFirst(undefined);
                      select(allChecked ? [] : firstSeries(limit));
                    }}
                  >
                    {allChecked
                      ? t('SeriesModalClear')
                      : limit < series.size
                        ? t('SeriesModalSelectMaximum')
                        : t('SeriesModalSelectAll')}
                  </button>
                </div>
                <div>
                  <p
                    role="status"
                    data-testid="select-series-status"
                    data-selected={count}
                    data-maximum={limited ? maximum : ''}
                    data-available={series.size}
                  >
                    {t(limited ? 'SeriesModalStatus' : 'SeriesModalStatusNoLimit', {
                      selected: count,
                      max: maximum,
                      available: series.size,
                    })}
                  </p>
                  {hint && <p className="text-[#F5C451]">{hint}</p>}
                </div>
                <div className="space-y-2 overflow-y-auto">
                  {!series.size && (
                    <p className="py-5 text-center text-white/70">{t('SeriesModalNoData')}</p>
                  )}
                  {Array.from(series, ([uid, row]) => {
                    const checked = selected.includes(uid);
                    const blocked = !checked && count >= limit;
                    return (
                      <button
                        key={uid}
                        type="button"
                        role="checkbox"
                        aria-checked={checked}
                        disabled={blocked}
                        data-testid="select-series-row"
                        title={uid}
                        className={`flex w-full items-center gap-3 rounded-lg border p-2 text-left disabled:opacity-40 ${
                          checked
                            ? 'border-[#C8F469] bg-[#253020]'
                            : 'border-transparent bg-white/5'
                        }`}
                        onClick={() =>
                          select(
                            checked ? selected.filter(item => item !== uid) : [...selected, uid]
                          )
                        }
                      >
                        {row.imageSrc && (
                          <img
                            src={row.imageSrc}
                            alt=""
                            className="h-12 w-16 rounded object-cover"
                          />
                        )}
                        <span className="flex-1">
                          <span className="font-semibold">
                            {t('SeriesModalSeries')} {row.seriesNumber}
                          </span>
                          <span className="block break-all text-white/70">
                            {row.description || uid}
                          </span>
                        </span>
                        <span
                          aria-hidden="true"
                          className="flex h-5 w-5 items-center justify-center rounded border border-[#C8F469] text-[#C8F469]"
                        >
                          {checked ? '✓' : ''}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </>
            )}
            <div className="flex justify-end gap-3">
              <button
                className="rounded-lg bg-white/10 px-4 py-2"
                onClick={inDetails ? () => setShowDetails(false) : props.onClose}
              >
                {t(inDetails ? 'SeriesModalBack' : 'SeriesModalCancel')}
              </button>
              <button
                className="min-w-[100px] rounded-lg bg-[#C8F469] px-4 py-2 text-black disabled:opacity-50"
                data-testid="select-series-apply"
                onClick={submit}
                disabled={!canSubmit || (inDetails && missing)}
              >
                {t(action)}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
