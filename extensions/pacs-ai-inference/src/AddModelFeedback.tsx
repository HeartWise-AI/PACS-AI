import React, { useEffect, useState, useContext } from 'react';
import { useNavigate } from 'react-router';
import ReactDOM from 'react-dom';
import closeIcon from './assets/icons/close-inactive.png';
import thumbsUp from './assets/icons/thumbs-up-outline.png';
import thumbsUpChecked from './assets/icons/thumbs-up-solid.png';
import thumbsDown from './assets/icons/thumbs-down-outline.png';
import thumbsDownChecked from './assets/icons/thumbs-down-solid.png';
import { Button } from '@pacs-ai/ui';
import { useTranslation } from 'react-i18next';
import inferenceRepository from '@pacs-ai/extension-core/src/api/inferenceRepository';
import type {
  GetInferenceAvailableModelsResponse,
  ModelFeedbackListAnswer,
} from '@pacs-ai/extension-core/src/api/inferenceDTO';
import { logoutUser } from '@pacs-ai/extension-core/src/service/userService';
import { Error } from '@pacs-ai/extension-core/src/api/dto';
import { AlertContext } from '@pacs-ai/extension-core/src/providers/AlertProvider';
import {
  withDefaultRejectReason,
  type FeedbackQuestionnaire,
} from '@pacs-ai/extension-core/src/feedback/defaultRejectQuestionnaire';

// The report a vote is given on: the run and execution it belongs to. A direct
// prediction's execution is the MedLog run api-pacs returned (medlogRunId).
// Starts the execution id of a report that has no execution in api-pacs, followed by its
// study-service job id (StudyServiceJobReportPrefix of api-pacs).
export const STUDY_SERVICE_JOB_REPORT_PREFIX = 'ss:';

export interface FeedbackReportRef {
  runId?: string | null;
  executionId?: string | null;
  studyServiceJobId?: string | null;
}

interface AddModelFeedbackProps {
  title: string;
  selectedInferenceModel?: Pick<
    GetInferenceAvailableModelsResponse,
    'modelId' | 'version' | 'approveFeedbackQuestionnaires' | 'rejectFeedbackQuestionnaires'
  > | null;
  // The report the vote is given on, recorded with the vote when known.
  reportRef?: FeedbackReportRef;
}

type Vote = 'APPROVE' | 'REJECT';
type Answers = Record<string, string[]>;

function answerPayload(
  questions: FeedbackQuestionnaire[],
  answers: Answers
): ModelFeedbackListAnswer[] {
  return questions.flatMap(question => {
    const ids = answers[question.id] ?? [];
    const text = question.type.toUpperCase() === 'TEXT';
    const values = text
      ? [ids[0]?.trim()]
      : ids.map(id => question.answerOptionsEn?.find(option => option.id === id)?.answer);
    if (!values.length || !values.every(Boolean)) return [];
    return [
      {
        questionnaireId: question.id,
        questionnaireQuestion: question.questionEn,
        questionnaireAnswerIds: text ? ['text'] : ids,
        questionnaireAnswers: values as string[],
      },
    ];
  });
}

export default function AddModelFeedback(props: AddModelFeedbackProps) {
  const model = props.selectedInferenceModel;
  const id = model?.modelId?.trim();
  if (!id) return null;
  const modelId = model.version ? `${id}-${model.version}` : id;
  const scope = JSON.stringify([
    modelId,
    props.reportRef?.executionId,
    props.reportRef?.runId,
    props.reportRef?.studyServiceJobId,
  ]);
  return (
    <Feedback
      key={scope}
      {...props}
      modelId={modelId}
      inferenceModelId={id}
    />
  );
}

function Feedback({
  title,
  selectedInferenceModel: model,
  reportRef,
  modelId,
  inferenceModelId,
}: AddModelFeedbackProps & { modelId: string; inferenceModelId: string }) {
  const { t, i18n } = useTranslation('AIModelButton');
  const navigate = useNavigate();
  const tenantId = localStorage.getItem('tenantId') || '';
  const showAlert = useContext(AlertContext);
  const [vote, setVote] = useState<{ id: string | null; type: Vote } | null>(null);
  const [pending, setPending] = useState<Vote | null>(null);
  const [answers, setAnswers] = useState<Answers>({});
  const [saveFailed, setSaveFailed] = useState(false);
  const [busy, setBusy] = useState(true);
  const [readFailed, setReadFailed] = useState(false);
  const executionId = reportRef?.executionId;
  // A report without an execution is voted on under its study-service job ("ss:<job>"): the
  // job is then named when the vote is read or removed.
  const jobId = executionId?.startsWith(STUDY_SERVICE_JOB_REPORT_PREFIX)
    ? reportRef?.studyServiceJobId
    : null;
  const scope = {
    modelId,
    ...(executionId ? { executionId } : {}),
    ...(jobId ? { studyServiceJobId: jobId } : {}),
  };
  const french = i18n.language?.toLowerCase().startsWith('fr');
  const questionsFor = (type: Vote) =>
    (type === 'APPROVE'
      ? (model?.approveFeedbackQuestionnaires ?? [])
      : withDefaultRejectReason(model?.rejectFeedbackQuestionnaires)
    ).filter(question => question.questionEn?.trim());
  const questions = pending ? questionsFor(pending) : [];
  const payload = answerPayload(questions, answers);
  const complete = questions.every(
    q => !q.required || payload.some(a => a.questionnaireId === q.id)
  );

  const close = () => {
    setSaveFailed(false);
    setPending(null);
    setAnswers({});
  };

  async function readVote() {
    setBusy(true);
    try {
      const { data } = await inferenceRepository.GetModelFeedbackByModelID(scope);
      const type = data?.feedbackType?.toUpperCase();
      setVote(data?.id && (type === 'APPROVE' || type === 'REJECT') ? { id: data.id, type } : null);
      setReadFailed(false);
    } catch (error) {
      setReadFailed(true);
      if (error?.errorCode === Error.UNAUTHORIZED_ACCESS) logoutUser(navigate, tenantId);
    } finally {
      setBusy(false);
    }
  }

  // The parent keys this form by model and report. Late reads belong to the old form.
  useEffect(() => {
    void readVote();
  }, []);

  async function save(type: Vote) {
    if (busy || !complete || readFailed) return;
    setSaveFailed(false);
    setBusy(true);
    try {
      if (vote?.type === type) {
        await inferenceRepository.RemoveModelFeedback(scope);
        setVote(null);
      } else {
        await inferenceRepository.UpdateModelFeedback({
          id: vote?.id ?? null,
          inferenceModelId,
          modelId,
          feedbackType: type,
          ...reportRef,
          modelFeedbackAnswers: payload.length ? payload : null,
        });
        setVote({ id: vote?.id ?? null, type });
        close();
        await readVote();
      }
    } catch (error) {
      if (error?.errorCode === Error.UNAUTHORIZED_ACCESS) logoutUser(navigate, tenantId);
      if (pending) setSaveFailed(true);
      else showAlert(t('FeedbackSaveFailed'), 'error');
    } finally {
      setBusy(false);
    }
  }

  function choose(type: Vote) {
    if (type !== vote?.type && questionsFor(type).length) setPending(type);
    else void save(type);
  }

  if (readFailed)
    return (
      <button
        type="button"
        disabled={busy}
        onClick={readVote}
      >
        {t('Retry feedback')}
      </button>
    );
  return (
    <>
      <div className="flex items-center gap-2 text-[13px] text-white">
        {executionId ? t('Rate this report') : t('Rate this model')}
        {(['APPROVE', 'REJECT'] as const).map(type => {
          const active = type === vote?.type;
          const up = type === 'APPROVE';
          return (
            <button
              key={type}
              type="button"
              aria-pressed={active}
              disabled={busy}
              onClick={() => choose(type)}
              className="flex h-[35px] w-[35px] items-center justify-center rounded-full bg-[#2C2F2C] disabled:opacity-60"
            >
              <img
                src={
                  up
                    ? active
                      ? thumbsUpChecked
                      : thumbsUp
                    : active
                      ? thumbsDownChecked
                      : thumbsDown
                }
                alt={up ? 'Thumbs up icon' : 'Thumbs down icon'}
              />
            </button>
          );
        })}
      </div>
      {pending &&
        ReactDOM.createPortal(
          <div
            className="fixed inset-0 z-[99999] flex items-center justify-center bg-black/60 p-4"
            role="dialog"
            aria-modal="true"
            aria-label={t('Add Feedback')}
          >
            <form
              className="ohif-scrollbar max-h-full w-full max-w-xl space-y-4 overflow-y-auto rounded-xl bg-[#151815] p-5 text-left text-white shadow-xl"
              onSubmit={event => {
                event.preventDefault();
                void save(pending);
              }}
            >
              <div className="flex items-center justify-between">
                <h2 className="text-lg font-semibold">{title}</h2>
                <button
                  type="button"
                  disabled={busy}
                  onClick={close}
                >
                  <img
                    src={closeIcon}
                    alt="Close icon"
                  />
                </button>
              </div>
              {questions.map(q => {
                const value = answers[q.id] ?? [];
                const set = (next: string[]) =>
                  setAnswers(previous => ({ ...previous, [q.id]: next }));
                const kind = q.type.toUpperCase();
                const radio = kind === 'RADIO';
                const label = (french && q.questionFr) || q.questionEn;
                return (
                  <fieldset
                    key={q.id}
                    disabled={busy}
                    className="space-y-2"
                  >
                    <legend className="font-semibold">{label}</legend>
                    {kind === 'TEXT' ? (
                      <textarea
                        aria-label={label}
                        className="w-full rounded bg-[#2C2F2C] p-2"
                        value={value[0] ?? ''}
                        onChange={e => set([e.target.value])}
                      />
                    ) : (
                      q.answerOptionsEn?.map(({ id, answer }) => {
                        const checked = value.includes(id);
                        const translated =
                          french && q.answerOptionsFr?.find(option => option.id === id)?.answer;
                        return (
                          <button
                            key={id}
                            type="button"
                            role={radio ? 'radio' : 'checkbox'}
                            aria-checked={checked}
                            className="flex w-full items-center gap-2 text-left text-sm"
                            onClick={() =>
                              set(
                                radio
                                  ? [id]
                                  : checked
                                    ? value.filter(item => item !== id)
                                    : [...value, id]
                              )
                            }
                          >
                            <span
                              aria-hidden="true"
                              className={`h-4 w-4 shrink-0 border ${radio ? 'rounded-full' : 'rounded'} ${checked ? 'border-green-400 bg-green-400 ring-2 ring-inset ring-[#151815]' : 'border-gray-400'}`}
                            />
                            {translated || answer}
                          </button>
                        );
                      })
                    )}
                  </fieldset>
                );
              })}
              {saveFailed && (
                <p
                  role="alert"
                  className="text-sm text-red-300"
                >
                  {t('FeedbackSaveFailed')}
                </p>
              )}
              <div className="flex justify-end">
                <Button
                  className="text-black"
                  disabled={busy || !complete}
                >
                  {busy ? '…' : t('Submit')}
                </Button>
              </div>
            </form>
          </div>,
          document.body
        )}
    </>
  );
}
