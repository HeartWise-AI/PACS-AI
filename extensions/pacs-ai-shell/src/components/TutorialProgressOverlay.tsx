import React, { useEffect, useMemo, useState, useCallback, useContext, useRef } from 'react';
import ReactDOM from 'react-dom';
import { useShellLocation, useShellNavigate } from '../navigation/routerLocation';
import { whenViewerOnboardingIdle } from '../tour/viewerOnboardingGate';
import { useTranslation } from 'react-i18next';
import 'shepherd.js/dist/css/shepherd.css';
import type { StepOptions, TourOptions } from 'shepherd.js';
import { createGuidedTour } from '../tour/guidedTour';
import {
  buildTutorialWorklistPath,
  clearPendingTutorialStep,
  getPendingTutorialStep,
  isTutorialSearch,
  pickTutorialModality,
  setPendingTutorialStep,
  tourTarget,
  waitForElement,
  WORKLIST_NO_STUDIES_TOUR_ID,
  WORKLIST_OPEN_VIEWER_TOUR_ID,
  WORKLIST_STUDY_ROW_TOUR_ID,
} from '../tour/guidedStudyOpen';
import { Button } from '@pacs-ai/ui';
import userRepository from '@pacs-ai/extension-core/src/api/userRepository';
import tenantRepository from '@pacs-ai/extension-core/src/api/tenantRepository';
import inferenceRepository from '@pacs-ai/extension-core/src/api/inferenceRepository';
import {
  AddOnboardingQuestionnaireAnswersRequest,
  GetTenantInfoResponse,
} from '@pacs-ai/extension-core/src/api/tenantDTO';
import { UserResponse } from '@pacs-ai/extension-core/src/api/userDTO';
import {
  AddOnboardingModelQuestionnaireAnswersRequest,
  GetInferenceAvailableModelsResponse,
} from '@pacs-ai/extension-core/src/api/inferenceDTO';
import closeIcon from '../assets/pacs/icons/close-inactive.png';
import checkActive from '../assets/pacs/icons/check-active.png';
import checkInactive from '../assets/pacs/icons/check-inactive.png';
import radioSelected from '../assets/pacs/icons/radio-selected.png';
import radioUnselect from '../assets/pacs/icons/radio-unselect.png';
import chevronUpIcon from '../assets/pacs/icons/chevron-up.png';
import chevronRightIcon from '../assets/pacs/icons/chevron-right.png';
import arrowShrink from '../assets/pacs/icons/arrow-shrink.png';
import checkTick from '../assets/pacs/icons/check-tick-outline-primary.png';
import tutorialProgressHeaderBG from '../assets/pacs/bg/tutorial-progress-header-bg.png';
import { Typography } from '@pacs-ai/ui';
import { AlertContext } from '../alerts';
import { Error } from '@pacs-ai/extension-core/src/api/dto';
import { logoutUser } from '@pacs-ai/extension-core/src/service/userService';
import {
  resetTutorialAndNotify,
  submitBeforeTutorialReset,
  TutorialResetInProgressError,
  TUTORIAL_RESET_EVENT,
} from '@pacs-ai/extension-core/src/service/tutorialService';
import { storedTenantId } from '@pacs-ai/extension-core/src/utils/sessionStore';
import { useDraggableOverlay } from './hooks/useDraggableOverlay';
import {
  hasConfiguredModelQuestionnaires,
  hasScoredModelQuestionnaire,
  validateModelQuestionnaireAnswers,
} from './modelQuestionnaireValidation';

type QuestionnaireAnswerOption = {
  id: string;
  answer: string;
};

type Questionnaire = {
  id: string;
  type: 'TEXT' | 'RADIO' | 'CHECKBOX';
  questionEn?: string;
  questionFr?: string;
  answerOptionsEn?: (QuestionnaireAnswerOption | string)[];
  answerOptionsFr?: (QuestionnaireAnswerOption | string)[];
  correctAnswerIds?: string[];
};

/**
 * Represents a high-level tutorial step shown in the progress overlay card.
 * Each step can trigger a Shepherd.js tour when started.
 */
interface TutorialStepState {
  id: string;
  title: string;
  route?: string;
  completed: boolean;
  current: boolean;
}

/** How long the guided search may take before the tour says nothing was found. */
const GUIDED_SEARCH_TIMEOUT_MS = 120000;

const defaultSteps: TutorialStepState[] = [
  {
    id: 'pre-survey',
    title: 'Pre-Survey Questionnaire',
    completed: false,
    current: true,
  },
  {
    id: 'view-models',
    title: 'View Available Models',
    completed: false,
    current: false,
  },
  {
    id: 'run-inference',
    title: 'Run Inference to Model',
    completed: false,
    current: false,
  },
  {
    id: 'model-questionnaire',
    title: 'Model Questionnaires',
    completed: false,
    current: false,
  },
  {
    id: 'post-survey',
    title: 'Post-Survey Questionnaire',
    completed: false,
    current: false,
  },
];

/**
 * Global tutorial progress overlay.
 *
 * Renders a bottom-right card showing high-level tutorial steps and
 * integrates with Shepherd.js to run contextual tours for each step.
 */
const TutorialProgressOverlay: React.FC = () => {
  const { t, i18n } = useTranslation('TutorialProgressOverlay');
  const navigate = useShellNavigate();
  const showAlert = useContext(AlertContext);
  const [userLoading, setUserLoading] = useState(true);
  const [currentUser, setCurrentUser] = useState<Partial<UserResponse>>({});
  const [tenantInfo, setTenantInfo] = useState<Partial<GetTenantInfoResponse>>({});
  const tenantId = storedTenantId.read() || '';
  const [inferenceAvailableModels, setInferenceAvailableModels] = useState<
    GetInferenceAvailableModelsResponse[]
  >([]);
  // Utility to get last completed step index
  const getLastCompletedStepIndex = (steps: TutorialStepState[]) => {
    let lastCompleted = -1;
    for (let i = 0; i < steps.length; i++) {
      if (steps[i].completed) {
        lastCompleted = i;
      }
    }
    return lastCompleted;
  };

  const location = useShellLocation();
  useEffect(() => {
    const fetchCurrentUser = async () => {
      setUserLoading(true);
      try {
        const response = await userRepository.GetCurrentUser();
        setCurrentUser(response.data);
      } catch (error) {
        setCurrentUser({});
      }
      setUserLoading(false);
    };

    const fetchTenantInfo = async () => {
      try {
        const response = await tenantRepository.GetTenantInfo();
        setTenantInfo(response.data);
      } catch (error) {
        console.error(error);
      }
    };

    fetchTenantInfo();
    fetchCurrentUser();
  }, [location.pathname]);

  // Heuristic to detect whether the user is currently in a viewer/study context.
  const isInViewer = useMemo(() => {
    const path = (location && location.pathname) || '';
    return (
      /\/viewer(\/|$)/.test(path) || /\/study(\/|$)/.test(path) || /\/display(\/|$)/.test(path)
    );
  }, [location.pathname]);

  // Fetch available models and check which ones have already been answered.
  // Runs when a logged-in user exists.
  useEffect(() => {
    if (!currentUser || (!currentUser.id && !currentUser.email)) {
      return;
    }

    const fetchModelsData = async () => {
      setModelsLoading(true);
      try {
        const response = await inferenceRepository.GetInferenceAvailableModels();
        const models = response.data || [];
        setInferenceAvailableModels(models);

        // Deduplicate by modelId and keep only models that actually have questionnaires.
        const seen = new Set<string>();
        const uniqueModelsWithQuestionnaires = models.filter(m => {
          if (!m.modelId || seen.has(m.modelId)) {
            return false;
          }
          seen.add(m.modelId);
          return (
            Array.isArray(m.onboardingModelQuestionnaires) &&
            m.onboardingModelQuestionnaires.length > 0
          );
        });

        // For each unique model, fetch its answered questionnaires in parallel.
        const results = await Promise.allSettled(
          uniqueModelsWithQuestionnaires.map(m =>
            inferenceRepository.GetOnboardingModelQuestionnaireAnswers({ modelId: m.modelId })
          )
        );

        // A model is considered answered if the API returned at least one answer record.
        const answered = new Set<string>();
        results.forEach((result, idx) => {
          if (result.status === 'fulfilled') {
            const data = Array.isArray(result.value?.data) ? result.value.data : [];
            if (data.length > 0) {
              answered.add(uniqueModelsWithQuestionnaires[idx].modelId);
            }
          }
        });
        setAnsweredModelIds(answered);
      } catch (error) {
        console.error('Error fetching models data:', error);
      } finally {
        setModelsLoading(false);
      }
    };

    fetchModelsData();
  }, [currentUser?.id]);

  // Determine tenant-available tutorial steps.
  // Excludes pre/post surveys when tenant has no onboarding questionnaires.
  const availableDefaultSteps = useMemo(() => {
    const hasPre = Boolean(
      tenantInfo &&
        tenantInfo.onboardingQuestionnaires &&
        Array.isArray(tenantInfo.onboardingQuestionnaires.PRE_SURVEY) &&
        tenantInfo.onboardingQuestionnaires.PRE_SURVEY.length > 0
    );
    const hasPost = Boolean(
      tenantInfo &&
        tenantInfo.onboardingQuestionnaires &&
        Array.isArray(tenantInfo.onboardingQuestionnaires.POST_SURVEY) &&
        tenantInfo.onboardingQuestionnaires.POST_SURVEY.length > 0
    );

    return defaultSteps.filter(s => {
      if (s.id === 'pre-survey' && !hasPre) {
        return false;
      }
      if (s.id === 'post-survey' && !hasPost) {
        return false;
      }
      return true;
    });
  }, [tenantInfo]);

  // Load progress from API on mount
  useEffect(() => {
    if (!currentUser || (!currentUser.id && !currentUser.email)) {
      return;
    }

    const loadProgressFromAPI = async () => {
      try {
        const metaResp = await userRepository.GetUserMetadata();
        // support multiple possible response shapes from GetUserMetadata
        const respData: any = (metaResp && (metaResp.data ?? metaResp)) || {};
        const rawProgress =
          respData.tutorialProgressStep ??
          respData.metadata?.tutorialProgressStep ??
          respData.data?.tutorialProgressStep ??
          undefined;
        let completedStepNum = -1; // 0-based index of last completed step
        if (rawProgress !== undefined && rawProgress !== null && rawProgress !== '') {
          const parsed = parseInt(String(rawProgress), 10);
          if (!isNaN(parsed)) {
            // stored value is 1-based (1 => first step completed), -1 means reset/no progress
            if (parsed === -1) {
              completedStepNum = -1;
            } else {
              completedStepNum = parsed - 1;
            }
          }
        }
        const normalized = availableDefaultSteps.map((step, idx) => ({
          ...step,
          completed: idx <= completedStepNum,
          current: idx === completedStepNum + 1,
        }));
        // if every step is already completed on load, hide the overlay on refresh.
        if (normalized.every(s => s.completed)) {
          setLoadedAsCompleted(true);
        }
        setSteps(normalized);
        // If progress is 0% after loading metadata, expand the overlay
        // so the user sees the tutorial entry point on first-login/refresh.
        const completedCountAfterLoad = normalized.filter(s => s.completed).length;
        const progressPercentAfterLoad = Math.round(
          (completedCountAfterLoad / (normalized.length || 1)) * 100
        );
        if (progressPercentAfterLoad === 0) {
          setExpanded(true);
        }
      } catch (err) {
        // preserve existing behavior on error but avoid triggering during
        // unauthenticated states by only running this effect once a user exists.
        setSteps(availableDefaultSteps);
        console.error('Failed to load tutorial progress:', err);
      } finally {
        // mark that we've attempted to load progress so the overlay won't
        // remain hidden forever if the metadata call fails.
        setProgressLoaded(true);
      }
    };

    loadProgressFromAPI();
  }, [currentUser?.id, currentUser?.email]);

  const [expanded, setExpanded] = useState<boolean>(false);
  const [steps, setSteps] = useState<TutorialStepState[]>(availableDefaultSteps);
  const [loadedAsCompleted, setLoadedAsCompleted] = useState<boolean>(false);
  const [progressLoaded, setProgressLoaded] = useState<boolean>(false);
  const [activeSurvey, setActiveSurvey] = useState<null | 'pre' | 'post'>(null);
  // use string for TEXT/RADIO, string[] for CHECKBOX
  const [surveyAnswers, setSurveyAnswers] = useState<Record<string, string | string[]>>({});
  const [isSurveySubmitting, setIsSurveySubmitting] = useState(false);
  const [skipModalOpen, setSkipModalOpen] = useState(false);
  const [isSkipping, setIsSkipping] = useState(false);
  // Guided "open a study" flow of the run-inference step (see guidedStudyOpen).
  const guidedOpenAbortRef = useRef<AbortController | null>(null);
  // Model questionnaire state
  const [answeredModelIds, setAnsweredModelIds] = useState<Set<string>>(new Set());
  const [modelQuestionnaireQueue, setModelQuestionnaireQueue] = useState<
    GetInferenceAvailableModelsResponse[]
  >([]);
  const [modelQuestionnaireQueueIndex, setModelQuestionnaireQueueIndex] = useState<number>(0);
  const [modelQuestionnaireAnswers, setModelQuestionnaireAnswers] = useState<
    Record<string, string | string[]>
  >({});
  const [isModelQuestionnaireSubmitting, setIsModelQuestionnaireSubmitting] = useState(false);
  const [modelsLoading, setModelsLoading] = useState<boolean>(false);
  const drag = useDraggableOverlay();

  const resetModelQuestionnaireState = useCallback(() => {
    setAnsweredModelIds(new Set());
    setModelQuestionnaireQueue([]);
    setModelQuestionnaireQueueIndex(0);
    setModelQuestionnaireAnswers({});
    setIsModelQuestionnaireSubmitting(false);
  }, []);

  const handleToggleClick = useCallback(() => {
    if (drag.didDragRef.current) {
      drag.didDragRef.current = false;
      return;
    }
    setExpanded(prev => !prev);
  }, [drag]);

  // Keep `steps` synced with `availableDefaultSteps` so tenant
  // configuration changes don't clobber per-step completed/current flags.
  useEffect(() => {
    setSteps(prev => {
      const prevIds = prev.map(s => s.id).join(',');
      const availIds = availableDefaultSteps.map(s => s.id).join(',');
      if (prevIds === availIds) {
        return prev;
      }

      return availableDefaultSteps.map(step => {
        const existing = prev.find(p => p.id === step.id);
        if (existing) {
          return existing;
        }
        return { ...step, completed: false, current: false };
      });
    });
  }, [availableDefaultSteps]);

  // Deduplicated models (by modelId) that have onboardingModelQuestionnaires and haven't been
  // answered yet by the current user. Models without questionnaires (old versions) are excluded.
  const pendingModelQuestionnaires = useMemo(() => {
    const seen = new Set<string>();
    const deduped = (inferenceAvailableModels || []).filter(m => {
      if (!m.modelId || seen.has(m.modelId)) {
        return false;
      }
      seen.add(m.modelId);
      return true;
    });
    return deduped.filter(
      m =>
        Array.isArray(m.onboardingModelQuestionnaires) &&
        m.onboardingModelQuestionnaires.length > 0 &&
        !answeredModelIds.has(m.modelId)
    );
  }, [inferenceAvailableModels, answeredModelIds]);

  const markStepCompleted = useCallback(
    async (id: string) => {
      // build updated steps synchronously from current `steps` state
      const updated = steps.map(step => (step.id === id ? { ...step, completed: true } : step));
      const nextIndex = updated.findIndex(step => !step.completed);
      const normalized = updated.map((step, index) => ({ ...step, current: index === nextIndex }));

      // apply update
      setSteps(normalized);

      // compute completed index from the updated array and persist
      let completedIdx = normalized.findIndex(s => s.id === id);
      if (completedIdx < 0) {
        completedIdx = getLastCompletedStepIndex(normalized);
      }

      try {
        // persist as 1-based value: store (completedIdx + 1). Use -1 to indicate reset/no progress.
        await userRepository.UpdateUserMetadata({
          metadata: { tutorialProgressStep: completedIdx >= 0 ? completedIdx + 1 : -1 },
        });
      } catch (error) {
        if (error.errorCode === Error.UNAUTHORIZED_ACCESS) {
          setTimeout(() => {
            logoutUser(navigate, tenantId);
          }, 3000);

          showAlert(error.message, 'error');
        }

        console.error(error);
      }
    },
    [steps]
  );

  const markStepCompletedRef = useRef(markStepCompleted);
  markStepCompletedRef.current = markStepCompleted;

  const handleSurveyClose = useCallback(() => {
    setActiveSurvey(null);
    setSurveyAnswers({});
  }, []);

  const handleSurveySubmit = useCallback(
    (stepId: string, questions: Questionnaire[]) => async (e: React.FormEvent) => {
      e.preventDefault();

      // validate all questions have an answer
      const unanswered = questions.filter(q => {
        if (!q.questionEn?.trim()) {
          return false;
        }
        const ans = surveyAnswers[q.id];
        if (q.type === 'TEXT') {
          return !ans || !(ans as string).trim();
        }
        if (q.type === 'RADIO') {
          return !ans;
        }
        if (q.type === 'CHECKBOX') {
          return !Array.isArray(ans) || ans.length === 0;
        }
        return false;
      });
      if (unanswered.length > 0) {
        showAlert(t('Please answer all questions before submitting.'), 'error');
        return;
      }

      setIsSurveySubmitting(true);

      const questionnaireType = stepId === 'pre-survey' ? 'PRE_SURVEY' : 'POST_SURVEY';

      try {
        const onboardingQuestionnaireAnswers = questions.reduce(
          (
            acc: {
              questionnaireId: string;
              questionnaireQuestion: string;
              questionnaireAnswerIds?: string[];
              questionnaireAnswers?: string[];
            }[],
            q
          ) => {
            // prefer English text for payload
            const questionTextEn = q.questionEn || '';
            if (!questionTextEn || !questionTextEn.trim()) {
              return acc;
            }

            let questionnaireAnswerIds: string[] = [];
            let questionnaireAnswers: string[] = [];

            const rawAns = surveyAnswers[q.id];

            if (q.type === 'TEXT') {
              const value = typeof rawAns === 'string' ? rawAns.trim() : '';
              if (value) {
                questionnaireAnswerIds = ['text'];
                questionnaireAnswers = [value];
              }
            } else if (q.type === 'RADIO') {
              const selected = typeof rawAns === 'string' ? rawAns : '';
              if (selected) {
                questionnaireAnswerIds = [selected];
                const option = (q.answerOptionsEn || []).find(o => o.id === selected);
                questionnaireAnswers = [option ? option.answer : selected];
              }
            } else if (q.type === 'CHECKBOX') {
              const selectedArr = Array.isArray(rawAns) ? rawAns : [];
              if (selectedArr.length) {
                questionnaireAnswerIds = selectedArr as string[];
                const options = q.answerOptionsEn || [];
                questionnaireAnswers = selectedArr
                  .map(id => options.find(o => o.id === id)?.answer)
                  .filter((v): v is string => Boolean(v));
              }
            }

            // if there are no selected answer ids and no textual answers,
            // skip adding this question entirely (do not submit empty question entries).
            if (questionnaireAnswerIds.length === 0 && questionnaireAnswers.length === 0) {
              return acc;
            }

            const questionObj: {
              questionnaireId: string;
              questionnaireQuestion: string;
              questionnaireAnswerIds?: string[];
              questionnaireAnswers?: string[];
            } = {
              questionnaireId: q.id,
              questionnaireQuestion: questionTextEn,
            };

            if (questionnaireAnswerIds.length) {
              questionObj.questionnaireAnswerIds = questionnaireAnswerIds;
            }
            if (questionnaireAnswers.length) {
              questionObj.questionnaireAnswers = questionnaireAnswers;
            }

            acc.push(questionObj);

            return acc;
          },
          []
        );

        // if there are no answers to submit, send `onboardingQuestionnaireAnswers: null`
        // to indicate the questionnaire was submitted with no answers.
        const payloadAnswers =
          onboardingQuestionnaireAnswers.length > 0 ? onboardingQuestionnaireAnswers : null;

        await tenantRepository.AddOnboardingQuestionnaireAnswers({
          questionnaireType,
          onboardingQuestionnaireAnswers:
            payloadAnswers as AddOnboardingQuestionnaireAnswersRequest['onboardingQuestionnaireAnswers'],
        });
      } catch (error) {
        if (error.errorCode === Error.UNAUTHORIZED_ACCESS) {
          setTimeout(() => {
            logoutUser(navigate, tenantId);
          }, 3000);

          showAlert(error.message, 'error');
        }
        console.error('Failed to submit onboarding questionnaire answers', error);
      } finally {
        setIsSurveySubmitting(false);
      }

      setActiveSurvey(null);
      setSurveyAnswers({});
      markStepCompleted(stepId);
    },
    [markStepCompleted, surveyAnswers, t]
  );

  const handleSurveySkip = useCallback(
    (stepId: string) => () => {
      setActiveSurvey(null);
      setSurveyAnswers({});
      markStepCompleted(stepId);
    },
    [markStepCompleted]
  );

  /** Close the model questionnaire modal without completing the step. */
  const handleModelQuestionnaireClose = useCallback(() => {
    setModelQuestionnaireQueue([]);
    setModelQuestionnaireQueueIndex(0);
    setModelQuestionnaireAnswers({});
  }, []);

  /**
   * Skip the current model's questionnaire and advance to the next one in the
   * queue, or complete the step when the queue is exhausted.
   */
  const handleModelQuestionnaireSkip = useCallback(() => {
    const nextIdx = modelQuestionnaireQueueIndex + 1;
    if (nextIdx < modelQuestionnaireQueue.length) {
      setModelQuestionnaireQueueIndex(nextIdx);
      setModelQuestionnaireAnswers({});
    } else {
      setModelQuestionnaireQueue([]);
      setModelQuestionnaireQueueIndex(0);
      setModelQuestionnaireAnswers({});
      markStepCompleted('model-questionnaire');
    }
  }, [modelQuestionnaireQueueIndex, modelQuestionnaireQueue, markStepCompleted]);

  /**
   * Submit answers for the current model in the queue, then advance or complete.
   * The queue is captured at the time the modal was opened so it is stable even
   * as `answeredModelIds` changes during the session.
   */
  const handleModelQuestionnaireSubmit = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      const currentModel = modelQuestionnaireQueue[modelQuestionnaireQueueIndex];
      if (!currentModel) {
        return;
      }

      const questions = (currentModel.onboardingModelQuestionnaires || []) as Questionnaire[];

      const validationResult = validateModelQuestionnaireAnswers(
        questions,
        modelQuestionnaireAnswers
      );
      if (validationResult === 'incomplete') {
        showAlert(t('Please answer all questions before submitting.'), 'error');
        return;
      }
      if (validationResult === 'incorrect') {
        showAlert(t('One or more answers are incorrect. Please review and try again.'), 'error');
        return;
      }

      setIsModelQuestionnaireSubmitting(true);

      try {
        const onboardingModelQuestionnaireAnswers = questions.reduce(
          (
            acc: {
              questionnaireId: string;
              questionnaireQuestion: string;
              questionnaireAnswerIds?: string[];
              questionnaireAnswers?: string[];
            }[],
            q
          ) => {
            const questionTextEn = q.questionEn || '';
            if (!questionTextEn.trim()) {
              return acc;
            }

            let questionnaireAnswerIds: string[] = [];
            let questionnaireAnswers: string[] = [];
            const rawAns = modelQuestionnaireAnswers[q.id];

            if (q.type === 'TEXT') {
              const value = typeof rawAns === 'string' ? rawAns.trim() : '';
              if (value) {
                questionnaireAnswerIds = ['text'];
                questionnaireAnswers = [value];
              }
            } else if (q.type === 'RADIO') {
              const selected = typeof rawAns === 'string' ? rawAns : '';
              if (selected) {
                questionnaireAnswerIds = [selected];
                const option = (q.answerOptionsEn || []).find(o => o.id === selected);
                questionnaireAnswers = [option ? option.answer : selected];
              }
            } else if (q.type === 'CHECKBOX') {
              const selectedArr = Array.isArray(rawAns) ? rawAns : [];
              if (selectedArr.length) {
                questionnaireAnswerIds = selectedArr as string[];
                const options = q.answerOptionsEn || [];
                questionnaireAnswers = selectedArr
                  .map(id => options.find(o => o.id === id)?.answer)
                  .filter((v): v is string => Boolean(v));
              }
            }

            if (questionnaireAnswerIds.length === 0 && questionnaireAnswers.length === 0) {
              return acc;
            }

            const questionObj: {
              questionnaireId: string;
              questionnaireQuestion: string;
              questionnaireAnswerIds?: string[];
              questionnaireAnswers?: string[];
            } = { questionnaireId: q.id, questionnaireQuestion: questionTextEn };
            if (questionnaireAnswerIds.length) {
              questionObj.questionnaireAnswerIds = questionnaireAnswerIds;
            }
            if (questionnaireAnswers.length) {
              questionObj.questionnaireAnswers = questionnaireAnswers;
            }

            acc.push(questionObj);
            return acc;
          },
          []
        );

        await submitBeforeTutorialReset(() =>
          inferenceRepository.AddOnboardingModelQuestionnaireAnswers({
            modelId: currentModel.modelId,
            onboardingModelQuestionnaireAnswers:
              onboardingModelQuestionnaireAnswers.length > 0
                ? (onboardingModelQuestionnaireAnswers as AddOnboardingModelQuestionnaireAnswersRequest['onboardingModelQuestionnaireAnswers'])
                : null,
          })
        );

        // Record locally so pendingModelQuestionnaires reflects the change immediately.
        setAnsweredModelIds(prev => new Set([...prev, currentModel.modelId]));
      } catch (error) {
        if (error instanceof TutorialResetInProgressError) {
          return;
        }
        if (error.errorCode === Error.UNAUTHORIZED_ACCESS) {
          setTimeout(() => {
            logoutUser(navigate, tenantId);
          }, 3000);
        }

        showAlert(error.message, 'error');
        console.error('Failed to submit model questionnaire answers', error);
        return;
      } finally {
        setIsModelQuestionnaireSubmitting(false);
      }

      // Advance to next model in queue (pre-captured list — stable across renders).
      const nextIdx = modelQuestionnaireQueueIndex + 1;
      if (nextIdx < modelQuestionnaireQueue.length) {
        setModelQuestionnaireQueueIndex(nextIdx);
        setModelQuestionnaireAnswers({});
      } else {
        setModelQuestionnaireQueue([]);
        setModelQuestionnaireQueueIndex(0);
        setModelQuestionnaireAnswers({});
        markStepCompleted('model-questionnaire');
      }
    },
    [
      modelQuestionnaireQueue,
      modelQuestionnaireQueueIndex,
      modelQuestionnaireAnswers,
      markStepCompleted,
      t,
    ]
  );

  const completedCount = useMemo(() => steps.filter(step => step.completed).length, [steps]);

  const totalCount = steps.length || 1;
  const progress = Math.round((completedCount / totalCount) * 100);

  const resetTutorial = async () => {
    try {
      await resetTutorialAndNotify();
    } catch (error) {
      if (error.errorCode === Error.UNAUTHORIZED_ACCESS) {
        setTimeout(() => {
          logoutUser(navigate, tenantId);
        }, 3000);
      }
      showAlert(error.message || t('Failed to reset tutorial'), 'error');
      console.error(error);
    }
  };

  // Listen for a reset event dispatched by the Settings page so the overlay
  // reappears expanded even when it was hidden due to load-time 100% progress.
  useEffect(() => {
    const handleTutorialReset = () => {
      setSteps(availableDefaultSteps);
      resetModelQuestionnaireState();
      setLoadedAsCompleted(false);
      setExpanded(true);
      // ensure overlay is allowed to render after a manual reset.
      setProgressLoaded(true);
    };
    window.addEventListener(TUTORIAL_RESET_EVENT, handleTutorialReset);
    return () => window.removeEventListener(TUTORIAL_RESET_EVENT, handleTutorialReset);
  }, [availableDefaultSteps, resetModelQuestionnaireState]);

  const handleSkipClick = useCallback((e?: React.MouseEvent) => {
    if (e && typeof e.stopPropagation === 'function') {
      e.stopPropagation();
    }
    console.debug('handleSkipClick: opening skip modal');
    setSkipModalOpen(true);
  }, []);

  const cancelSkip = useCallback(() => {
    setSkipModalOpen(false);
  }, []);

  const confirmSkip = useCallback(async () => {
    setIsSkipping(true);
    // persist as the total number of steps (1-based semantics)
    try {
      await userRepository.UpdateUserMetadata({
        metadata: { tutorialProgressStep: steps.length },
      });
    } catch (error) {
      if (error.errorCode === Error.UNAUTHORIZED_ACCESS) {
        setTimeout(() => {
          logoutUser(navigate, tenantId);
        }, 3000);

        showAlert(error.message, 'error');
      }
      console.error(error);
    } finally {
      setIsSkipping(false);
    }

    // update UI: mark all steps completed and clear current flags
    const allCompleted = availableDefaultSteps.map(s => ({
      ...s,
      completed: true,
      current: false,
    }));
    setSteps(allCompleted);
    setExpanded(false);
    setSkipModalOpen(false);
  }, [steps.length]);

  const startTourForStep = (stepId: string) => {
    const step = steps.find(s => s.id === stepId);
    if (!step) {
      return;
    }

    const tourOptions: TourOptions = {
      useModalOverlay: true,
      defaultStepOptions: {
        classes: 'shepherd-theme-arrows shepherd-theme-pacsai',
        scrollTo: true,
      },
    };

    const tour = createGuidedTour(tourOptions);

    // NOTE: The actual target selectors and copy should be refined per-step.
    // For now we support a special guided navigation for "View Available Models"
    // and a generic intro step for other tour-based items.
    let stepDefinitions: StepOptions[];

    if (stepId === 'view-models') {
      let ctaClicked = false;
      const handleCtaClick = () => {
        if (!ctaClicked) {
          ctaClicked = true;
          // complete the tour
          tour.complete();
        }
      };
      stepDefinitions = [
        {
          id: 'view-models-nav',
          title: t('AI Models'),
          text: t(
            'Use this navigation item to explore available AI models. Click it any time to view models supported in PACS AI.'
          ),
          attachTo: {
            element: '[data-tour-id="nav-ai-models"]',
            on: 'right',
          },
          buttons: [
            {
              text: t('Skip'),
              action: () => {
                // complete the tour
                tour.complete();
              },
            },
          ],
          when: {
            show: () => {
              const cta = document.querySelector('[data-tour-id="nav-ai-models"]');
              if (cta) {
                cta.addEventListener('click', handleCtaClick, { once: true });
              }
            },
            hide: () => {
              const cta = document.querySelector('[data-tour-id="nav-ai-models"]');
              if (cta) {
                cta.removeEventListener('click', handleCtaClick);
              }
            },
          },
        },
      ];
    } else if (stepId === 'run-inference') {
      let ctaClicked = false;
      const handleCtaClick = () => {
        if (!ctaClicked) {
          ctaClicked = true;
          tour.complete();
        }
      };
      stepDefinitions = [
        {
          id: 'run-inference-nav',
          title: t('Run Inference'),
          text: t('Open the AI Models menu to apply a model to the current study.'),
          attachTo: {
            element: '[data-tour-id="ai-model-button"]',
            on: 'bottom',
          },
          buttons: [
            {
              text: t('Skip'),
              classes: 'bg-[#C8F469] !text-black px-3 py-1 rounded-md',
              action: () => {
                tour.complete();
              },
            },
          ],
          when: {
            show: () => {
              const cta = document.querySelector('[data-tour-id="ai-model-button"]');
              if (cta) {
                cta.addEventListener('click', handleCtaClick, { once: true });
              }
            },
            hide: () => {
              const cta = document.querySelector('[data-tour-id="ai-model-button"]');
              if (cta) {
                cta.removeEventListener('click', handleCtaClick);
              }
            },
          },
        },
      ];
    } else {
      stepDefinitions = [
        {
          id: `${stepId}-intro`,
          title: t(step.title),
          buttons: [
            {
              text: t('Close'),
              action: () => tour.complete(),
            },
          ],
        },
      ];
    }

    stepDefinitions.forEach(def => tour.addStep(def));

    // The latest markStepCompleted: a tour started before the progress
    // loaded must not save the steps it captured then.
    tour.on('complete', () => markStepCompletedRef.current(stepId));
    tour.on('cancel', () => markStepCompletedRef.current(stepId));

    tour.start();
  };
  const startTourForStepRef = useRef(startTourForStep);
  startTourForStepRef.current = startTourForStep;

  /**
   * Run-inference outside the viewer: open the study list with a modality the
   * models take and the last 7 days selected; the list runs the search.
   * Shell navigation loads the page, so the tour on the list is started by
   * the effect below once the list is open.
   */
  const startGuidedStudyOpen = () => {
    setPendingTutorialStep('run-inference');
    navigate(buildTutorialWorklistPath(pickTutorialModality(inferenceAvailableModels)));
  };

  /**
   * Walks the user into the first study the tutorial's search found. The tour
   * has no Skip and ignores Esc: the overlay leaves only the highlighted
   * element clickable. The step's own tour (the AI model button) starts once
   * the viewer is open.
   */
  const showGuidedStudyOpenTour = (modality: string) => {
    guidedOpenAbortRef.current?.abort();
    const controller = new AbortController();
    guidedOpenAbortRef.current = controller;

    const tour = createGuidedTour({
      useModalOverlay: true,
      exitOnEsc: false,
      keyboardNavigation: false,
      defaultStepOptions: {
        classes: 'shepherd-theme-arrows shepherd-theme-pacsai',
        // Centre the target: at the top it would sit under the study list's
        // sticky search bar, which then takes the click.
        scrollTo: { behavior: 'auto', block: 'center' },
        cancelIcon: { enabled: false },
      },
    });
    const title = t('Open a study');
    const rowSelector = tourTarget(WORKLIST_STUDY_ROW_TOUR_ID);
    const openSelector = tourTarget(WORKLIST_OPEN_VIEWER_TOUR_ID);
    const finishOnClick = (selector: string) => {
      const target = document.querySelector(selector);
      const onClick = () => tour.complete();
      target?.addEventListener('click', onClick, { once: true, capture: true });
      return () => target?.removeEventListener('click', onClick, { capture: true });
    };
    let removeOpenListener: (() => void) | null = null;

    tour.addStep({
      id: 'open-study-search',
      title,
      text: t(
        'We selected {{modality}} and the last 7 days to find a study for you. Searching...',
        { modality }
      ),
      buttons: [],
    });
    tour.addStep({
      id: 'open-study-row',
      title,
      text: t('Click this study to show its tools.'),
      attachTo: { element: rowSelector, on: 'bottom' },
      advanceOn: { selector: rowSelector, event: 'click' },
      buttons: [],
    });
    tour.addStep({
      id: 'open-study-viewer',
      title,
      text: t('Click Basic Viewer to open the study. The tutorial continues in the viewer.'),
      attachTo: { element: openSelector, on: 'top' },
      beforeShowPromise: () =>
        waitForElement(openSelector, 10000, controller.signal).then(() => undefined),
      when: {
        show: () => {
          removeOpenListener = finishOnClick(openSelector);
        },
        hide: () => removeOpenListener?.(),
      },
      buttons: [],
    });
    tour.addStep({
      id: 'open-study-none',
      title,
      text: t(
        'No {{modality}} study is ready to open on PACS-AI right now. Search for a study and open it yourself, and the tutorial continues in the viewer.',
        { modality }
      ),
      buttons: [
        {
          text: t('Ok'),
          classes: 'bg-[#C8F469] !text-black px-3 py-1 rounded-md',
          action: () => tour.complete(),
        },
      ],
    });
    tour.on('complete', () => controller.abort());
    tour.on('cancel', () => controller.abort());
    tour.start();

    const anyResult = `${rowSelector}, ${tourTarget(WORKLIST_NO_STUDIES_TOUR_ID)}`;
    waitForElement(anyResult, GUIDED_SEARCH_TIMEOUT_MS, controller.signal).then(element => {
      if (controller.signal.aborted || !tour.isActive()) {
        return;
      }
      tour.show(element?.matches(rowSelector) ? 'open-study-row' : 'open-study-none');
    });
  };

  const runInferenceStep = steps.find(step => step.id === 'run-inference');
  const runInferencePending = Boolean(runInferenceStep && !runInferenceStep.completed);

  // On the study list opened by the tutorial: guide the user into a study.
  const guidedListShownRef = useRef<string | null>(null);
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    if (
      isInViewer ||
      !runInferencePending ||
      getPendingTutorialStep() !== 'run-inference' ||
      !isTutorialSearch(params) ||
      guidedListShownRef.current === location.search
    ) {
      return;
    }
    guidedListShownRef.current = location.search;
    showGuidedStudyOpenTour(params.get('modalitiesInStudy') || 'XA');
    // showGuidedStudyOpenTour is recreated each render; the effect keys on the route.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isInViewer, location.search, runInferencePending]);

  // Back in the viewer with the run-inference step pending: start its tour
  // on the AI model button once the button is on screen, the saved progress
  // is loaded (before that every step looks pending), and the viewer's own
  // onboarding tour is not pending or on screen.
  useEffect(() => {
    if (!isInViewer || !progressLoaded || getPendingTutorialStep() !== 'run-inference') {
      return;
    }
    if (!runInferencePending) {
      clearPendingTutorialStep();
      return;
    }
    const controller = new AbortController();
    waitForElement('[data-tour-id="ai-model-button"]', 60000, controller.signal)
      .then(button =>
        button && !controller.signal.aborted ? whenViewerOnboardingIdle(controller.signal) : false
      )
      .then(ready => {
        if (!ready || controller.signal.aborted) {
          return;
        }
        clearPendingTutorialStep();
        startTourForStepRef.current('run-inference');
      });
    return () => controller.abort();
  }, [isInViewer, location.pathname, location.search, progressLoaded, runInferencePending]);

  useEffect(() => () => guidedOpenAbortRef.current?.abort(), []);

  const handleStepClick = (stepId: string) => {
    if (stepId === 'pre-survey') {
      setActiveSurvey('pre');
      return;
    }
    if (stepId === 'post-survey') {
      setActiveSurvey('post');
      return;
    }
    if (stepId === 'model-questionnaire') {
      // If models are still loading, do nothing to avoid treating an empty
      // `pendingModelQuestionnaires` as 'no questionnaires' prematurely.
      if (modelsLoading) {
        return;
      }

      if (pendingModelQuestionnaires.length === 0) {
        const message = hasConfiguredModelQuestionnaires(inferenceAvailableModels)
          ? 'All available model questionnaires have already been completed.'
          : 'No model questionnaires are currently available.';
        showAlert(t(message), 'info');
        markStepCompleted('model-questionnaire');
        return;
      }
      // snapshot the pending list into a stable queue for this modal session.
      setModelQuestionnaireQueue([...pendingModelQuestionnaires]);
      setModelQuestionnaireQueueIndex(0);
      setModelQuestionnaireAnswers({});
      return;
    }
    // run-inference needs an open study: outside the viewer, take the user to
    // the study list, search for a study and walk them into it first.
    if (stepId === 'run-inference' && !isInViewer) {
      startGuidedStudyOpen();
      return;
    }

    startTourForStep(stepId);
  };

  // only show tutorial if user is logged in or user response exists
  if (userLoading || !currentUser || (!currentUser.id && !currentUser.email) || !progressLoaded) {
    return null;
  }
  if (!steps.length) {
    return null;
  }
  // No step is about the report templates, and the card covered the buttons of their panels.
  if (location.pathname.startsWith('/report-templates')) {
    return null;
  }
  // Hide after a page refresh when the stored progress was already 100%
  if (loadedAsCompleted && progress === 100) {
    return null;
  }

  return (
    <>
      {/* Ensure Shepherd buttons use black text regardless of external styles */}
      <style>{`.shepherd-theme-pacsai .shepherd-button { color: #000 !important; } @keyframes progress-fill { 0% { stroke-dashoffset: 56.55; } 100% { stroke-dashoffset: 0; } }`}</style>
      {/* Tutorial progress toggle and card */}
      <div
        className="tutorial-overlay-container pointer-events-none fixed bottom-20 right-5 z-[999] flex flex-col items-end"
        style={{
          transform: `translate(${drag.position.x}px, ${drag.position.y}px)`,
          cursor: drag.isDragging ? 'grabbing' : undefined,
        }}
        onMouseDown={drag.handleMouseDown}
      >
        {expanded && (
          <div className="tutorial-card pointer-events-auto mb-2 w-[360px] max-w-full rounded-2xl bg-[#151815] text-white shadow-2xl">
            <div className="tutorial-card-header relative overflow-hidden rounded-t-2xl bg-gradient-to-r from-[#1F2C1F] to-[#151815] px-5 py-4">
              <img
                src={tutorialProgressHeaderBG}
                alt=""
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 h-full w-full object-cover opacity-60"
              />
              <div className="draggable-header flex cursor-grab items-start justify-between active:cursor-grabbing">
                <div>
                  {progress === 100 ? (
                    <>
                      <h2 className="text-xl font-semibold">
                        {t("You're all set, {{name}}!", { name: currentUser.name })}
                      </h2>
                      <p className="mt-1 pr-5 text-sm text-white/70">
                        {t("You've completed all the tutorial steps and are ready to use PACS AI.")}
                      </p>
                    </>
                  ) : (
                    <>
                      <h2 className="text-xl font-semibold">
                        {t('Keep going, {{name}}!', { name: currentUser.name })}
                      </h2>
                      <p className="mt-1 pr-5 text-sm text-white/70">
                        {t('Follow these steps to get started with PACS AI.')}
                      </p>
                    </>
                  )}
                </div>
                <div className="relative flex h-[60px] w-[60px] items-center justify-center">
                  <svg
                    width="60"
                    height="60"
                    viewBox="0 0 60 60"
                    className="-rotate-90"
                  >
                    <circle
                      cx="30"
                      cy="30"
                      r="25"
                      className="text-gray-700"
                      stroke="currentColor"
                      strokeWidth="7"
                      fill="transparent"
                    />
                    <circle
                      cx="30"
                      cy="30"
                      r="25"
                      stroke="#C8F469"
                      strokeWidth="7"
                      fill="transparent"
                      strokeDasharray={2 * Math.PI * 25}
                      strokeDashoffset={(2 * Math.PI * 25 * (100 - progress)) / 100}
                      strokeLinecap="round"
                    />
                  </svg>
                  <span className="absolute text-xs font-semibold">{progress}%</span>
                </div>
              </div>
              <div className="mt-3 flex gap-2 text-xs">
                {/* TODO: For testing purposes (Reset button) */}
                {/* <button
                  type="button"
                  className="rounded-md bg-white/10 px-3 py-1 font-medium text-white hover:bg-white/20"
                  onClick={resetTutorial}
                >
                  Reset
                </button> */}
                {progress < 100 && (
                  <button
                    type="button"
                    className="flex items-center gap-1 rounded-md bg-white/10 px-3 py-2 text-white"
                    onClick={e => handleSkipClick(e)}
                  >
                    <span>{t('Skip Tutorial')}</span>
                  </button>
                )}
                <button
                  type="button"
                  className="flex items-center gap-1 rounded-md bg-white/10 px-3 py-2 text-white"
                  onClick={() => setExpanded(false)}
                >
                  <img
                    src={arrowShrink}
                    alt="Arrow shrink icon"
                    className="h-4 w-4"
                  />
                  <span>{t('Minimize')}</span>
                </button>
              </div>
            </div>

            <div className="pacs-scroll max-h-[340px] overflow-y-auto px-5 py-4">
              {steps.map((step, index) => {
                const isCompleted = step.completed;
                const isCurrent = step.current || (!step.completed && index === 0);
                // only allow clicking if this step is NOT already completed and
                // all previous steps are completed
                const isClickable = !isCompleted && steps.slice(0, index).every(s => s.completed);

                return (
                  <button
                    key={step.id}
                    type="button"
                    className={`group flex w-full rounded-xl px-3 text-left transition-colors disabled:opacity-100 ${
                      isCompleted ? '' : isCurrent ? 'bg-white/10' : 'bg-transparent'
                    } ${index === 0 ? 'pt-3' : ''} ${index === steps.length - 1 ? 'items-end pb-3' : ''} ${index !== 0 && index !== steps.length - 1 ? 'items-center' : ''} ${!isClickable ? 'cursor-not-allowed opacity-60' : ''}`}
                    onClick={() => isClickable && handleStepClick(step.id)}
                    disabled={!isClickable}
                  >
                    <div className="relative mr-3 flex flex-col items-center">
                      {/* Top line: hidden if current step, but space retained */}
                      {index !== 0 && (
                        <div
                          className={`h-3 w-[4px] ${
                            isCurrent
                              ? 'invisible'
                              : steps[index].completed && steps[index - 1].completed
                                ? 'bg-[#C8F469]'
                                : 'bg-white/30'
                          }`}
                        />
                      )}
                      {isCurrent ? (
                        <svg
                          width="24"
                          height="24"
                          viewBox="0 0 24 24"
                          className="-rotate-90"
                        >
                          <circle
                            cx="12"
                            cy="12"
                            r="9"
                            stroke="rgba(255,255,255,0.2)"
                            strokeWidth="2"
                            fill="transparent"
                          />
                          <circle
                            cx="12"
                            cy="12"
                            r="9"
                            stroke="#C8F469"
                            strokeWidth="2"
                            fill="transparent"
                            strokeDasharray="56.55"
                            strokeLinecap="round"
                            style={{ animation: 'progress-fill 4s ease-in-out infinite' }}
                          />
                        </svg>
                      ) : (
                        <div
                          className={`flex h-6 w-6 items-center justify-center rounded-full border-2 ${
                            isCompleted ? 'border-[#C8F469] bg-transparent' : 'border-white/30'
                          }`}
                        >
                          {isCompleted && (
                            <img
                              src={checkTick}
                              alt="Check tick icon"
                              className="h-3 w-3"
                            />
                          )}
                        </div>
                      )}
                      {/* Bottom line: hidden if current step, but space retained */}
                      {index < steps.length - 1 && (
                        <div
                          className={`h-3 w-[4px] ${
                            isCurrent
                              ? 'invisible'
                              : steps[index].completed && steps[index + 1].completed
                                ? 'bg-[#C8F469]'
                                : 'bg-white/30'
                          }`}
                        />
                      )}
                    </div>

                    <div
                      className={`flex-1 ${index === 0 ? 'pt-1' : ''} ${index === steps.length - 1 ? 'pb-1' : ''}`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-sm font-medium">{t(step.title)}</span>
                      </div>
                    </div>

                    <img
                      src={chevronRightIcon}
                      alt={'Chevron right icon'}
                      className={`h-4 w-5 ${index === 0 ? 'mt-1' : ''} ${index === steps.length - 1 ? 'mb-1' : ''}`}
                    />
                  </button>
                );
              })}
            </div>
          </div>
        )}
        <button
          type="button"
          className="tutorial-toggle draggable-header pointer-events-auto mb-3 flex h-12 cursor-grab items-center rounded-lg border border-white/10 bg-black/70 px-3 py-2 text-sm text-white shadow-lg backdrop-blur active:cursor-grabbing"
          onClick={handleToggleClick}
        >
          <div className="mr-2 flex h-6 w-6 items-center justify-center">
            <svg
              width="22"
              height="22"
              viewBox="0 0 22 22"
              className="-rotate-90"
            >
              <circle
                cx="11"
                cy="11"
                r="9"
                className="text-gray-700"
                stroke="currentColor"
                strokeWidth="3"
                fill="transparent"
              />
              <circle
                cx="11"
                cy="11"
                r="9"
                stroke="#C8F469"
                strokeWidth="3"
                fill="transparent"
                strokeDasharray={2 * Math.PI * 9}
                strokeDashoffset={(2 * Math.PI * 9 * (100 - progress)) / 100}
                strokeLinecap="round"
              />
            </svg>
          </div>
          <span className="mr-4 font-medium">
            {t('Tutorials')} {progress}%
          </span>
          <img
            src={chevronUpIcon}
            alt={'Chevron up icon'}
            className="w-5"
          />
        </button>
      </div>

      {/* Dynamic survey modal for PRE_SURVEY and POST_SURVEY using tenantInfo.onboardingQuestionnaires */}
      {(['pre', 'post'] as const).map(type => {
        const isOpen = activeSurvey === type;
        const questions: Questionnaire[] =
          type === 'pre'
            ? (tenantInfo?.onboardingQuestionnaires?.PRE_SURVEY as Questionnaire[]) || []
            : (tenantInfo?.onboardingQuestionnaires?.POST_SURVEY as Questionnaire[]) || [];
        if (!isOpen || !questions.length) {
          return null;
        }
        return ReactDOM.createPortal(
          <div
            id="modal"
            className="fixed inset-0 z-[99999] overflow-y-auto"
            aria-labelledby="survey-title"
            role="dialog"
            aria-modal="true"
          >
            <div className="flex min-h-screen items-end justify-center px-4 pt-4 pb-20 text-center sm:block sm:p-0">
              <div
                className="fixed inset-0 bg-gray-900 bg-opacity-50 transition-opacity"
                aria-hidden="true"
              ></div>
              <span
                className="hidden sm:inline-block sm:h-screen sm:align-middle"
                aria-hidden="true"
              >
                &#8203;
              </span>
              <div className="relative inline-block w-[520px] max-w-full transform overflow-hidden rounded-xl bg-[#151815] p-5 text-left align-bottom shadow-xl transition-all sm:my-8 sm:align-middle">
                <button
                  onClick={handleSurveyClose}
                  className="absolute top-4 right-4 z-[999999999]"
                >
                  <img
                    src={closeIcon}
                    alt="Close icon"
                  />
                </button>
                <h2
                  id="survey-title"
                  className="mb-1 text-[20px] font-semibold text-white"
                >
                  {type === 'pre' ? t('Pre-Survey Questionnaire') : t('Post-Survey Questionnaire')}
                </h2>
                <form
                  onSubmit={handleSurveySubmit(
                    type === 'pre' ? 'pre-survey' : 'post-survey',
                    questions
                  )}
                  className="space-y-6 text-xs text-white"
                >
                  {questions.map((q: Questionnaire) => {
                    const isFrench = i18n.language?.toLowerCase().startsWith('fr');
                    const questionText = isFrench
                      ? q.questionFr || q.questionEn
                      : q.questionEn || q.questionFr;
                    if (!questionText) {
                      return null;
                    }
                    if (q.type === 'TEXT') {
                      return (
                        <div
                          key={q.id}
                          className="mt-6 space-y-2"
                        >
                          <p className="text-sm font-medium text-white">{questionText}</p>
                          <textarea
                            rows={4}
                            className="w-full rounded-md border border-[#2A2E2A] bg-[#111311] p-2 text-sm text-white outline-none focus:border-green-500"
                            value={
                              typeof surveyAnswers[q.id] === 'string' ? surveyAnswers[q.id] : ''
                            }
                            onChange={e =>
                              setSurveyAnswers(a => ({ ...a, [q.id]: e.target.value }))
                            }
                            placeholder={t('Enter your answer here')}
                          />
                        </div>
                      );
                    }
                    // always iterate over English options so IDs stored in state
                    const enOptions = (q.answerOptionsEn || []) as QuestionnaireAnswerOption[];
                    const frOptions = (q.answerOptionsFr || []) as QuestionnaireAnswerOption[];
                    // returns the localised display label for an option.
                    const getOptionLabel = (opt: QuestionnaireAnswerOption): string => {
                      const enLabel = opt.answer || opt.id;
                      if (!isFrench) {
                        return enLabel;
                      }
                      const frObj = frOptions.find(f => f.id === opt.id);
                      return frObj?.answer ?? enLabel;
                    };
                    if (q.type === 'RADIO') {
                      return (
                        <div
                          key={q.id}
                          className="mt-6 space-y-2"
                        >
                          <p className="text-sm font-medium text-white">{questionText}</p>
                          <div className="space-y-2">
                            {enOptions.map(opt => {
                              const value = opt.id;
                              const label = getOptionLabel(opt);
                              const isSelected = surveyAnswers[q.id] === value;
                              return (
                                <button
                                  key={value}
                                  type="button"
                                  onClick={() => setSurveyAnswers(a => ({ ...a, [q.id]: value }))}
                                  className="flex w-full items-center gap-2 text-left text-sm text-white"
                                >
                                  <img
                                    src={isSelected ? radioSelected : radioUnselect}
                                    alt={isSelected ? 'selected' : 'unselected'}
                                    className="h-[20px] min-w-[20px]"
                                  />
                                  <span className={isSelected ? 'text-green-400' : ''}>
                                    {label}
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      );
                    }
                    if (q.type === 'CHECKBOX') {
                      const checkedArr = Array.isArray(surveyAnswers[q.id])
                        ? (surveyAnswers[q.id] as string[])
                        : [];
                      return (
                        <div
                          key={q.id}
                          className="mt-6 space-y-2"
                        >
                          <p className="text-sm font-medium text-white">{questionText}</p>
                          <div className="space-y-2">
                            {enOptions.map(opt => {
                              const value = opt.id;
                              const label = getOptionLabel(opt);
                              const isChecked = checkedArr.includes(value);
                              return (
                                <button
                                  key={value}
                                  type="button"
                                  onClick={() => {
                                    setSurveyAnswers(a => {
                                      const prevArr = Array.isArray(a[q.id])
                                        ? (a[q.id] as string[])
                                        : [];
                                      const updated = prevArr.includes(value)
                                        ? prevArr.filter((v: string) => v !== value)
                                        : [...prevArr, value];
                                      return { ...a, [q.id]: updated };
                                    });
                                  }}
                                  className="flex w-full items-center gap-2 text-left text-sm text-white"
                                >
                                  <img
                                    src={isChecked ? checkActive : checkInactive}
                                    alt={isChecked ? 'check' : 'uncheck'}
                                    className="h-[18px] min-w-[18px]"
                                  />
                                  <span className={isChecked ? 'text-green-400' : ''}>{label}</span>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      );
                    }
                    return null;
                  })}
                  <div className="mt-6 flex justify-end gap-2">
                    <button
                      type="button"
                      className="h-[41px] rounded-md bg-transparent px-4 py-2 text-[14px] text-white/70 hover:bg-white/10"
                      onClick={handleSurveySkip(type === 'pre' ? 'pre-survey' : 'post-survey')}
                    >
                      {t('Skip')}
                    </button>
                    <button
                      type="submit"
                      className="h-[41px] min-w-[90px] rounded-md bg-gradient-to-r from-[#C8F469] to-[#05905E] px-4 py-2 text-[14px] font-medium text-black"
                      disabled={isSurveySubmitting}
                      aria-busy={isSurveySubmitting}
                    >
                      {isSurveySubmitting ? '...' : t('Submit')}
                    </button>
                  </div>
                </form>
              </div>
            </div>
          </div>,
          document.body
        );
      })}

      {/* Model questionnaire modal */}
      {modelQuestionnaireQueue.length > 0 &&
        (() => {
          const mqModel = modelQuestionnaireQueue[modelQuestionnaireQueueIndex];
          if (!mqModel) {
            return null;
          }
          const mqQuestions = (mqModel.onboardingModelQuestionnaires || []) as Questionnaire[];
          const mqHasScoredQuestions = hasScoredModelQuestionnaire(mqQuestions);
          const mqIsFrench = i18n.language?.toLowerCase().startsWith('fr');
          const mqTotal = modelQuestionnaireQueue.length;
          const mqProgressLabel =
            mqTotal > 1
              ? t('Questionnaire {{current}} of {{total}}', {
                  current: modelQuestionnaireQueueIndex + 1,
                  total: mqTotal,
                })
              : null;
          return ReactDOM.createPortal(
            <div
              id="model-questionnaire-modal"
              className="fixed inset-0 z-[99999] overflow-y-auto"
              aria-labelledby="model-questionnaire-title"
              role="dialog"
              aria-modal="true"
            >
              <div className="flex min-h-screen items-end justify-center px-4 pt-4 pb-20 text-center sm:block sm:p-0">
                <div
                  className="fixed inset-0 bg-gray-900 bg-opacity-50 transition-opacity"
                  aria-hidden="true"
                ></div>
                <span
                  className="hidden sm:inline-block sm:h-screen sm:align-middle"
                  aria-hidden="true"
                >
                  &#8203;
                </span>
                <div className="relative inline-block w-[520px] max-w-full transform overflow-hidden rounded-xl bg-[#151815] p-5 text-left align-bottom shadow-xl transition-all sm:my-8 sm:align-middle">
                  <button
                    onClick={handleModelQuestionnaireClose}
                    className="absolute top-4 right-4 z-[999999999]"
                  >
                    <img
                      src={closeIcon}
                      alt="Close icon"
                    />
                  </button>
                  <h2
                    id="model-questionnaire-title"
                    className="mb-1 text-[20px] font-semibold text-white"
                  >
                    {t('Model Questionnaire')} ({mqModel.modelName})
                  </h2>
                  {mqProgressLabel && (
                    <p className="mb-4 text-[13px] text-white/60">{mqProgressLabel}</p>
                  )}
                  <form
                    onSubmit={handleModelQuestionnaireSubmit}
                    className="space-y-6 text-xs text-white"
                  >
                    {mqQuestions.map((q: Questionnaire) => {
                      const questionText = mqIsFrench
                        ? q.questionFr || q.questionEn
                        : q.questionEn || q.questionFr;
                      if (!questionText) {
                        return null;
                      }

                      if (q.type === 'TEXT') {
                        return (
                          <div
                            key={q.id}
                            className="mt-6 space-y-2"
                          >
                            <p className="text-sm font-medium text-white">{questionText}</p>
                            <textarea
                              rows={4}
                              className="w-full rounded-md border border-[#2A2E2A] bg-[#111311] p-2 text-sm text-white outline-none focus:border-green-500"
                              value={
                                typeof modelQuestionnaireAnswers[q.id] === 'string'
                                  ? (modelQuestionnaireAnswers[q.id] as string)
                                  : ''
                              }
                              onChange={e =>
                                setModelQuestionnaireAnswers(a => ({
                                  ...a,
                                  [q.id]: e.target.value,
                                }))
                              }
                              placeholder={t('Enter your answer here')}
                            />
                          </div>
                        );
                      }

                      // always iterate over English options so IDs stored in state
                      const mqEnOptions = (q.answerOptionsEn || []) as QuestionnaireAnswerOption[];
                      const mqFrOptions = (q.answerOptionsFr || []) as QuestionnaireAnswerOption[];
                      // returns the localised display label for an option.
                      const getMqOptionLabel = (opt: QuestionnaireAnswerOption): string => {
                        const enLabel = opt.answer || opt.id;
                        if (!mqIsFrench) {
                          return enLabel;
                        }
                        const frObj = mqFrOptions.find(f => f.id === opt.id);
                        return frObj?.answer ?? enLabel;
                      };

                      if (q.type === 'RADIO') {
                        return (
                          <div
                            key={q.id}
                            className="mt-6 space-y-2"
                          >
                            <p className="text-sm font-medium text-white">{questionText}</p>
                            <div className="space-y-2">
                              {mqEnOptions.map(opt => {
                                const value = opt.id;
                                const label = getMqOptionLabel(opt);
                                const isSelected = modelQuestionnaireAnswers[q.id] === value;
                                return (
                                  <button
                                    key={value}
                                    type="button"
                                    onClick={() =>
                                      setModelQuestionnaireAnswers(a => ({
                                        ...a,
                                        [q.id]: value,
                                      }))
                                    }
                                    className="flex w-full items-center gap-2 text-left text-sm text-white"
                                  >
                                    <img
                                      src={isSelected ? radioSelected : radioUnselect}
                                      alt={isSelected ? 'selected' : 'unselected'}
                                      className="h-[20px] min-w-[20px]"
                                    />
                                    <span className={isSelected ? 'text-green-400' : ''}>
                                      {label}
                                    </span>
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        );
                      }

                      if (q.type === 'CHECKBOX') {
                        const checkedArr = Array.isArray(modelQuestionnaireAnswers[q.id])
                          ? (modelQuestionnaireAnswers[q.id] as string[])
                          : [];
                        return (
                          <div
                            key={q.id}
                            className="mt-6 space-y-2"
                          >
                            <p className="text-sm font-medium text-white">{questionText}</p>
                            <div className="space-y-2">
                              {mqEnOptions.map(opt => {
                                const value = opt.id;
                                const label = getMqOptionLabel(opt);
                                const isChecked = checkedArr.includes(value);
                                return (
                                  <button
                                    key={value}
                                    type="button"
                                    onClick={() => {
                                      setModelQuestionnaireAnswers(a => {
                                        const prev = Array.isArray(a[q.id])
                                          ? (a[q.id] as string[])
                                          : [];
                                        const next = prev.includes(value)
                                          ? prev.filter((v: string) => v !== value)
                                          : [...prev, value];
                                        return { ...a, [q.id]: next };
                                      });
                                    }}
                                    className="flex w-full items-center gap-2 text-left text-sm text-white"
                                  >
                                    <img
                                      src={isChecked ? checkActive : checkInactive}
                                      alt={isChecked ? 'check' : 'uncheck'}
                                      className="h-[18px] min-w-[18px]"
                                    />
                                    <span className={isChecked ? 'text-green-400' : ''}>
                                      {label}
                                    </span>
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        );
                      }
                      return null;
                    })}

                    <div className="mt-6 flex justify-end gap-2">
                      {!mqHasScoredQuestions && (
                        <button
                          type="button"
                          className="rounded-md bg-transparent px-4 py-2 text-[14px] text-white/70 hover:bg-white/10"
                          onClick={handleModelQuestionnaireSkip}
                        >
                          {t('Skip')}
                        </button>
                      )}
                      <button
                        type="submit"
                        className="h-[41px] min-w-[90px] rounded-md bg-gradient-to-r from-[#C8F469] to-[#05905E] px-4 py-2 text-[14px] font-medium text-black"
                        disabled={isModelQuestionnaireSubmitting}
                        aria-busy={isModelQuestionnaireSubmitting}
                      >
                        {isModelQuestionnaireSubmitting ? '...' : t('Submit')}
                      </button>
                    </div>
                  </form>
                </div>
              </div>
            </div>,
            document.body
          );
        })()}

      {skipModalOpen &&
        ReactDOM.createPortal(
          <div
            id="skip-modal"
            className="fixed inset-0 z-[100000] overflow-y-auto"
            aria-labelledby="skip-modal-title"
            role="dialog"
            aria-modal="true"
          >
            <div className="flex min-h-screen items-end justify-center px-4 pt-4 pb-20 text-center sm:block sm:p-0">
              <div
                className="fixed inset-0 bg-gray-900 bg-opacity-50 transition-opacity"
                aria-hidden="true"
              ></div>
              <span
                className="hidden sm:inline-block sm:h-screen sm:align-middle"
                aria-hidden="true"
              >
                &#8203;
              </span>
              <div className="relative inline-block w-[420px] max-w-full transform overflow-hidden rounded-xl bg-[#151815] p-5 text-left align-bottom shadow-xl transition-all sm:my-8 sm:align-middle">
                <Typography
                  variant="h6"
                  className="font-light text-white"
                >
                  {t('Skip Tutorial')}
                </Typography>
                <Typography
                  variant="body"
                  className="mt-2 font-light text-white text-opacity-70"
                >
                  {t('Do you want to skip the entire tutorial?')}
                </Typography>
                <div className="mt-5 flex justify-end gap-2">
                  <button
                    type="button"
                    className="rounded-md bg-transparent px-4 py-2 text-[14px] text-white/70 hover:bg-white/10 disabled:opacity-50"
                    onClick={cancelSkip}
                    disabled={isSkipping}
                  >
                    {t('Cancel')}
                  </button>
                  <Button
                    disabled={isSkipping}
                    className="h-[41px] min-w-[90px] rounded-lg px-4 text-[14px]"
                    onClick={confirmSkip}
                  >
                    {isSkipping ? '...' : t('Skip')}
                  </Button>
                </div>
              </div>
            </div>
          </div>,
          document.body
        )}
    </>
  );
};

export default TutorialProgressOverlay;
