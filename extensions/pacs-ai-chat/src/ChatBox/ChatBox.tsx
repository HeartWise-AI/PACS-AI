import React, { useRef, useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import useStudyContext from '@pacs-ai/extension-core/src/hooks/useStudyContext';
import SelectSeriesModal from '../seriesSelection/SelectSeriesModal';

// Hooks
import { CHAT_TURN_IN_PROGRESS, useChatBox } from './hooks/useChatBox';
import type { RestoredChat } from './hooks/useChatBox';
import { turnErrorText } from './hooks/useChatTurn';
import type { SendMessageResponse, UnansweredTurn } from './utils/chatAnswer';
import { answerTo } from './utils/chatHistory';
import { useSeriesSelection } from './hooks/useSeriesSelection';
import { useDraggable } from './hooks/useDraggable';
import { useResizable } from './hooks/useResizable';
import { useChatFeedback } from './hooks/useChatFeedback';
import { useReports } from './hooks/useReports';
import { chatStreamingEnabled } from '@pacs-ai/extension-core/src/api/chatStream';
import { reportTemplatesEnabled } from '@pacs-ai/extension-core/src/reportTemplates/flag';
import type { ReportTemplate } from '@pacs-ai/extension-core/src/reportTemplates/types';
import { isHeld, isInterrupted, lastQuestion, readQuestionCard } from './utils/questionCard';
import type { QuestionAnswer } from './utils/questionCard';
import { getOpenStudyContext, openStudyMetadata } from './utils/getOpenStudyContext';
import {
  mayNamePatient,
  questionSubject,
  relation,
  rememberTurn,
  setQuestionSubject,
  subjectOf,
  type Turn,
} from './utils/turnSubject';

// Components
import { ChatHeader } from './components/ChatHeader';
import { ChatHistoryPanel } from './components/ChatHistoryPanel';
import { SeriesCarousel } from './components/SeriesCarousel';
import { MessageList, OPEN_CARD } from './components/MessageList';
import { InputArea } from './components/InputArea';
import { ReportCard } from './components/ReportCard';

// Styles & Types
import { chatBoxStyles } from './ChatBox.styles';
import type { TurnScope } from './utils/turnScope';
import { isolateChatKeyEvent } from './utils/keyboardIsolation';
import type { ChatBoxProps, Message, ModalityData } from './types';

/** The message shown for an answer of the chat backend. */
function answerMessage(
  answer: SendMessageResponse,
  threadId: string,
  question: string,
  mark?: QuestionAnswer
): Message {
  return {
    id: answer.response_id || (Date.now() + 2).toString(),
    ...(answer.assistant_message_id
      ? { backendMessageId: answer.assistant_message_id, backendThreadId: threadId }
      : {}),
    text: answer.content.trim(),
    sender: 'assistant',
    // A turn the chat backend answered with a timeout or an error:
    // stored (it can be voted on) and the question can be asked again.
    ...(answer.status === 'timeout' || answer.status === 'error'
      ? { status: 'error' as const, retryText: question, retryAnswer: mark }
      : {}),
    timestamp: answer.completed_at ? new Date(answer.completed_at) : new Date(),
    ...(answer.activity?.steps?.length ? { activity: answer.activity } : {}),
    ...(answer.citations?.length ? { citations: answer.citations } : {}),
    ...(answer.response_language
      ? {
          responseLanguage: answer.response_language,
          responseLanguageSource: answer.response_language_source,
        }
      : {}),
  };
}

/** The message shown for a turn without an answer. Without its question, it cannot be sent again. */
function noAnswerMessage(
  { text, stopped, final, turnId, mayBeStored, questionId, cut }: UnansweredTurn,
  t: (key: string) => string,
  question?: string,
  mark?: QuestionAnswer
): Message {
  return {
    id: (Date.now() + 2).toString(),
    text: t(text),
    sender: 'assistant',
    timestamp: new Date(),
    ...(stopped ? { stopped } : { status: 'error' as const }),
    ...(cut ? { stoppedQuestionId: questionId } : {}),
    ...(question && !stopped && !final
      ? { retryText: question, retryAnswer: mark, retryTurnId: turnId, replyStored: mayBeStored }
      : {}),
  };
}

/** The chat without a failed message and the question above it. */
function withoutQuestionOf(messages: Message[], failed: Message): Message[] {
  const at = messages.findIndex(message => message.id === failed.id);
  if (at < 0) {
    return messages;
  }
  const question = messages
    .slice(0, at)
    .filter(message => !message.reportId)
    .pop();
  return messages.filter(
    message => message !== messages[at] && !(message === question && question.sender === 'user')
  );
}

const ChatBox: React.FC<ChatBoxProps> = ({
  servicesManager,
  getViewportGrid,
  isOpen,
  onClose,
  messages,
  onMessagesChange,
  onClearChat,
}) => {
  const { t } = useTranslation('ChatBox');
  const { selectedModalities = {} } = useStudyContext();
  const chatboxRef = useRef<HTMLDivElement>(null);

  // Study open in the viewer, read fresh at thread creation and on every message.
  const getOpenStudy = useCallback(
    () => getOpenStudyContext(servicesManager, getViewportGrid?.()),
    [servicesManager, getViewportGrid]
  );

  // A stored thread restored (latest of the study on open, or picked in the history):
  // its messages replace the chat box content and its thumbs show as selected.
  const restoreFeedback = useRef<(entries: RestoredChat['feedback']) => void>(() => {});
  // The latest messages, also those set since the last render.
  const messagesRef = useRef(messages);
  messagesRef.current = messages;
  const handleRestore = useCallback(
    ({ messages: restored, feedback }: RestoredChat) => {
      messagesRef.current = restored;
      onMessagesChange(restored);
      restoreFeedback.current(feedback);
    },
    [onMessagesChange]
  );

  // A question of another tab has been answered: the stored chat is shown. What only this
  // tab has stays under it: reports, and messages that were not sent.
  const handleOtherTab = useCallback(
    (chat: RestoredChat) => {
      // The questions stored since: one asked before may have had the same words.
      const shown = new Set(
        messagesRef.current.flatMap(({ id, backendMessageId, stoppedQuestionId }) => [
          id,
          backendMessageId,
          stoppedQuestionId,
        ])
      );
      const stored = new Set(
        chat.messages
          .filter(
            ({ id, sender }) =>
              sender === 'user' && !shown.has(id) && !shown.has(answerTo(chat.messages, id)?.id)
          )
          .map(message => message.text.trim())
      );
      const local = messagesRef.current.filter((message, i, all) => {
        const failed = message.sender === 'user' ? all[i + 1] : message;
        const question = message.sender === 'user' ? message : all[i - 1];
        return (
          message.reportId ||
          (failed?.status === 'error' &&
            !failed.backendMessageId &&
            question?.sender === 'user' &&
            !stored.has(question.text.trim()))
        );
      });
      handleRestore({ ...chat, messages: [...chat.messages, ...local] });
    },
    [handleRestore]
  );

  // An answer stored after the chat was restored goes right after its question.
  const [lateAnswerId, setLateAnswerId] = useState<string | null>(null);
  const isShown = (answer: Message) =>
    messagesRef.current.find(
      message =>
        message.id === answer.id ||
        (!!answer.backendMessageId && message.backendMessageId === answer.backendMessageId)
    );
  const handleAnswer = useCallback(
    (question: Message, answer: Message) => {
      const current = messagesRef.current;
      const at = current.findIndex(message => message.id === question.id);
      if (at >= 0 && !isShown(answer)) {
        onMessagesChange([...current.slice(0, at + 1), answer, ...current.slice(at + 1)]);
        setLateAnswerId(answer.id);
      }
    },
    [onMessagesChange]
  );
  // A question sent as a turn before the chat was restored has ended.
  const handleTurnEnd = useCallback(
    (
      question: Message | null,
      end: SendMessageResponse,
      threadId: string,
      chat?: RestoredChat | null
    ) => {
      if (chat) {
        handleRestore(chat);
      }
      const message = end.noAnswer
        ? noAnswerMessage(end.noAnswer, t, question?.text)
        : answerMessage(end, threadId, question?.text ?? '');
      const at = messagesRef.current.findIndex(shown => shown.id === question?.id);
      const next = at < 0 ? undefined : messagesRef.current[at + 1];
      // The stored chat may say itself that the turn was stopped or failed.
      const said = !!end.noAnswer && (next?.stopped || next?.status === 'error');
      const shown = isShown(message) ?? (said ? next : undefined);
      if (shown) {
        setLateAnswerId(shown.id); // it came with the stored chat
      } else if (question) {
        handleAnswer(question, message);
      } else if (end.noAnswer) {
        // An answer without its question is never shown: it would read as that of the last one.
        onMessagesChange([...messagesRef.current, message]);
        setLateAnswerId(message.id);
      }
    },
    [handleAnswer, handleRestore, onMessagesChange, t]
  );

  // Custom hooks
  const chat = useChatBox(
    isOpen,
    messages.length,
    getOpenStudy,
    handleRestore,
    handleAnswer,
    handleTurnEnd,
    handleOtherTab
  );
  // Thumbs up/down on answers, saved in the chat backend (PACS-448).
  const chatFeedback = useChatFeedback(chat.threadId);
  restoreFeedback.current = chatFeedback.restore;
  const [historyOpen, setHistoryOpen] = useState(false);
  const getOpenStudyUID = useCallback(
    () => getOpenStudy()?.studyInstanceUID ?? null,
    [getOpenStudy]
  );
  const reports = useReports(getOpenStudyUID);
  const series = useSeriesSelection();
  const drag = useDraggable(isOpen);
  const resize = useResizable(isOpen, {
    minWidth: 320,
    minHeight: 400,
    maxWidth: 800,
    maxHeight: 900,
    defaultWidth: 400,
    defaultHeight: 650,
  });

  // The exam a message is about. Explicitly selected series define it; otherwise the open one.
  const { selectedSeries, currentStudyInstanceUID } = series;
  const getStudyMetadata = useCallback(
    () =>
      selectedSeries.length > 0 && currentStudyInstanceUID
        ? { studyInstanceUID: currentStudyInstanceUID }
        : openStudyMetadata(getOpenStudy()),
    [selectedSeries, currentStudyInstanceUID, getOpenStudy]
  );
  const getSubject = useCallback(
    () => subjectOf(servicesManager, getStudyMetadata()?.studyInstanceUID),
    [servicesManager, getStudyMetadata]
  );

  // Handle message submission
  const shownBefore = messages;
  const handleSubmit = useCallback(
    // `again`: the message of a question whose turn the server may have. The same turn is
    // sent, so its question is shown once.
    // `failedId`: the message whose "Try again" was pressed; it has none any more.
    async (inputValue: string, mark?: QuestionAnswer, again?: Message, failedId?: string) => {
      if (
        inputValue.trim() === '' ||
        chat.isProcessing ||
        chat.resuming ||
        chat.historyLoading ||
        // Known at once, unlike the state above: a second click of a double click.
        chat.turnInFlight() ||
        !chat.threadId
      ) {
        return;
      }
      const messages = again
        ? withoutQuestionOf(shownBefore, again)
        : shownBefore.map(message =>
            message.id === failedId ? { ...message, retryText: undefined } : message
          );

      const savedInput = inputValue.trim();
      // The stored chat has no report: they stay when it replaces the messages shown.
      const reportMessages = messages.filter(message => message.reportId);

      const studyContext = getStudyMetadata();
      const about = getSubject();
      // A reply is of the patient of its question, whatever is open.
      const whose = mark ? questionSubject(mark.question_id) : null;
      const turn: Turn = mark
        ? { subject: whose?.patientID ? whose : null, repliesTo: mark.question_id }
        : { subject: mayNamePatient(messages, savedInput) ? null : about };

      // Add user message
      const userMessage: Message = {
        id: Date.now().toString(),
        text: savedInput,
        sender: 'user',
        timestamp: new Date(),
        turn,
      };

      // Create a thinking message
      const thinkingId = (Date.now() + 1).toString();
      const thinkingMessage: Message = {
        id: thinkingId,
        text: 'Thinking...',
        sender: 'assistant',
        timestamp: new Date(),
        isThinking: true,
      };

      // Add the user message and thinking message to the chat
      const messagesWithThinking = [...messages, userMessage, thinkingMessage];
      onMessagesChange(messagesWithThinking);

      const threadAtSend = chat.threadId;
      let scope: TurnScope | null = null;
      try {
        // Send the message to the backend
        const sending = chat.sendMessage(
          threadAtSend,
          savedInput,
          series.selectedSeries,
          studyContext,
          mark,
          messages,
          again?.retryTurnId,
          about
        );

        scope = chat.turnInFlight();
        const responseData = await sending;

        // The user started a new chat (or opened another one) meanwhile: this
        // answer stays stored in its own thread and is not shown here.
        if (responseData?.superseded || !scope?.current()) {
          return;
        }

        // A question sent as a turn has no answer. Refused because of another question, it is
        // shown after that one's answer, in the stored chat.
        if (responseData?.noAnswer) {
          const { storedChat, noAnswer } = responseData;
          if (storedChat) {
            restoreFeedback.current(storedChat.feedback);
          }
          // Held up by a card, it is sent again after the reply: a new question by then.
          const waiting = storedChat && lastQuestion(storedChat.messages);
          const held = !!waiting?.open && relation(questionSubject(waiting.id), about) !== 'other';
          onMessagesChange([
            ...(storedChat ? [...storedChat.messages, ...reportMessages] : messages),
            userMessage,
            noAnswerMessage(
              held ? { ...noAnswer, turnId: undefined } : noAnswer,
              t,
              savedInput,
              mark
            ),
          ]);
          return;
        }

        // The question already has a reply: nothing was sent, the stored chat is shown.
        if (responseData?.storedChat) {
          const { messages: storedMessages, feedback } = responseData.storedChat;
          restoreFeedback.current(feedback);
          const answerPending = storedMessages[storedMessages.length - 1]?.sender === 'user';
          onMessagesChange(
            answerPending
              ? [
                  ...storedMessages,
                  ...reportMessages,
                  {
                    id: thinkingId,
                    text: t('AnswerStillWriting'),
                    sender: 'assistant',
                    timestamp: new Date(),
                    status: 'error',
                    retryText: savedInput,
                    retryAnswer: mark,
                    replyStored: true,
                  },
                ]
              : [...storedMessages, ...reportMessages]
          );
          return;
        }

        // Remove thinking message and add the assistant's response
        if (responseData && responseData.content) {
          const assistantMessage = answerMessage(responseData, threadAtSend, savedInput, mark);
          // Known only as held on another exam: with this message the backend may have changed that.
          const waiting = lastQuestion(messages);
          const heldOn = waiting && questionSubject(waiting.id);
          if (heldOn && !heldOn.patientID && relation(heldOn, about) !== 'same') {
            setQuestionSubject(waiting.id, null);
          }
          const asked = readQuestionCard(assistantMessage.text);
          if (asked) {
            setQuestionSubject(asked.id, turn.subject);
          }
          if (assistantMessage.backendMessageId && assistantMessage.status !== 'error') {
            rememberTurn(assistantMessage.backendMessageId, turn);
          }

          // Filter out the thinking message and add the real response
          const updatedMessages = messages
            .concat(userMessage)
            .filter(msg => msg.id !== thinkingId)
            .concat(assistantMessage);

          onMessagesChange(updatedMessages);
        } else {
          if (responseData && responseData.error) {
            throw new Error(responseData.error);
          } else if (responseData && responseData.status === 'error') {
            throw new Error('Request failed with error status');
          } else {
            throw new Error('No response content received');
          }
        }
      } catch (error: any) {
        if (scope && !scope.current()) {
          return;
        }
        // Never the error itself: it can hold the stored chat.
        console.error('Error handling message submission:', error?.status, error?.errorCode);

        let errorText: string;
        // The backend waits for a reply to its question. One this chat box never received
        // comes with the stored messages; they then replace the ones shown.
        const known = lastQuestion(messages);
        const stored: RestoredChat | null = (error?.questionWaiting && error.storedChat) || null;
        const storedChat =
          stored && lastQuestion(stored.messages)?.id !== known?.id ? stored : null;
        const questionWaiting = !!error?.questionWaiting && !!(known || storedChat);
        if (storedChat) {
          restoreFeedback.current(storedChat.feedback);
        }
        const waiting = lastQuestion(storedChat?.messages ?? messages);
        if (
          questionWaiting &&
          error.confirmed &&
          waiting &&
          !mark &&
          relation(questionSubject(waiting.id), about) !== 'same'
        ) {
          // The question holds on this exam. Whose it is was not said: it can be that of a
          // patient named in the chat, not the exam's.
          setQuestionSubject(waiting.id, about && { ...about, patientID: '' });
        }
        if (questionWaiting) {
          // A reply refused too: this chat service is too old to receive it.
          errorText = t(mark && !storedChat ? 'QuestionRefused' : 'QuestionWaiting');
        } else if (error?.errorCode === CHAT_TURN_IN_PROGRESS) {
          errorText = t('AnswerStillWriting');
        } else if (error?.turnId) {
          errorText = t(turnErrorText(error.status));
        } else {
          let errorMessage = 'Unknown error';
          if (error.message) {
            errorMessage = error.message;
          } else if (error.response?.data?.message) {
            errorMessage = error.response.data.message;
          } else if (error.response?.data?.error) {
            errorMessage = error.response.data.error;
          }
          errorText = /try again/i.test(errorMessage)
            ? `Error: ${errorMessage}`
            : `Error: ${errorMessage.replace(/\.$/, '')}. Please try again.`;
        }

        // Add error message, replacing the thinking message. Nothing was stored
        // for it in the chat backend, so it offers "Try again" instead of thumbs.
        const errorMessageObj: Message = {
          id: (Date.now() + 2).toString(),
          text: errorText,
          sender: 'assistant',
          timestamp: new Date(),
          status: 'error',
          // Sending again is pointless when the conversation is not available.
          retryText:
            error?.turnId &&
            error.errorCode !== CHAT_TURN_IN_PROGRESS &&
            [403, 404, 409].includes(error.status)
              ? undefined
              : savedInput,
          // A reply to a question replaced by a newer one is not sent again as a reply.
          retryAnswer: storedChat ? undefined : mark,
          // Held up by a card, it is sent again after the reply: a new question by then.
          ...(error?.turnId && !questionWaiting ? { retryTurnId: error.turnId } : {}),
          ...(questionWaiting ? { questionWaiting } : {}),
        };

        // Filter out the thinking message and add the error message
        const updatedMessages = (
          storedChat ? [...storedChat.messages, ...reportMessages] : messages
        )
          .concat(userMessage)
          .filter(msg => msg.id !== thinkingId)
          .concat(errorMessageObj);

        onMessagesChange(updatedMessages);
      }
    },
    [chat, shownBefore, onMessagesChange, series.selectedSeries, getStudyMetadata, getSubject, t]
  );
  const handleSubmitRef = useRef(handleSubmit);
  handleSubmitRef.current = handleSubmit;

  // Under the unanswered question of a restored chat: the progress of its turn or, when no
  // answer came, "Try again". Never part of the chat's messages.
  const { unanswered } = chat;
  const turnStartedAt = chat.progress?.started_at;
  const shownMessages = useMemo(() => {
    const at = messages.findIndex(message => message.id === unanswered?.question.id);
    if (!unanswered || at < 0 || chat.isProcessing) {
      return messages;
    }
    const { question, phase, unreadable } = unanswered;
    const expired = phase === 'expired';
    if (expired && messages.slice(at + 1).some(message => !message.reportId)) {
      return messages; // the chat went on without that answer
    }
    const status: Message = {
      id: `${question.id}-unanswered`,
      sender: 'assistant',
      ...(expired
        ? {
            text: t(unreadable ? 'AnswerUnknown' : 'AnswerNotReceived'),
            timestamp: new Date(),
            status: 'error' as const,
            retryText: question.text,
            replyStored: true,
          }
        : {
            text: '',
            timestamp: turnStartedAt ? new Date(turnStartedAt) : question.timestamp,
            isThinking: true,
          }),
    };
    return [...messages.slice(0, at + 1), status, ...messages.slice(at + 1)];
  }, [messages, unanswered, turnStartedAt, chat.isProcessing, t]);

  // For screen readers: the answer came, or none did.
  const noAnswer = shownMessages.find(
    message => message.id === `${unanswered?.question.id}-unanswered` && !message.isThinking
  );
  const lateAnswer = messages.find(message => message.id === lateAnswerId);
  const cameLate =
    lateAnswer &&
    (lateAnswer.stopped
      ? isInterrupted(lateAnswer.text)
        ? lateAnswer.text
        : t('AnswerStopped')
      : lateAnswer.backendMessageId && lateAnswer.status !== 'error'
        ? t('AnswerArrived')
        : lateAnswer.text || t('ChatErrorService'));
  const notice = chat.turnNotice ? t(chat.turnNotice) : undefined;
  const elsewhere = chat.runningElsewhere ? t('OtherQuestionRunning') : undefined;
  const announcement = noAnswer ? noAnswer.text : (notice ?? elsewhere ?? cameLate ?? '');

  // While "Try again" looks for the answer, a typed message waits: it would be mixed up with
  // the answer found or the question sent again.
  const busy =
    chat.isProcessing ||
    chat.resuming ||
    chat.historyLoading ||
    !chat.threadId ||
    unanswered?.phase === 'checking';
  const send = busy ? undefined : handleSubmit;

  const focusInput = () =>
    chatboxRef.current?.querySelector<HTMLElement>('[data-cy="chat-input"]')?.focus();

  // A dot phrase makes a report in this browser. The chat backend is not told: its thread,
  // and a question it may be waiting on, stay as they are.
  const startReport = (template: ReportTemplate) => {
    const reportId = reports.start(template);
    const timestamp = new Date();
    onMessagesChange([
      ...messages,
      { id: `${reportId}-phrase`, text: template.dotPhrase, sender: 'user', timestamp, reportId },
      { id: reportId, text: '', sender: 'assistant', timestamp, reportId },
    ]);
  };

  const renderReport = (reportId: string) => {
    const state = reports.reports[reportId];
    return (
      state && (
        <ReportCard
          state={state}
          onAnswer={(responses, skipRest) => reports.answer(state, responses, skipRest)}
          onChange={(change, seen) => reports.update(reportId, change, seen)}
          onRetry={() => reports.retry(state)}
          onGenerate={fieldId => reports.generate(state, fieldId)}
          onButtonLeaves={focusInput}
        />
      )
    );
  };

  // Send, Skip and Try again leave the screen with the click. The focus goes to the text
  // field: left on the page, the next keys typed would act on the image.
  const sendFromButton =
    send &&
    ((message: string, mark?: QuestionAnswer, failedId?: string) => {
      focusInput();
      return send(message, mark, undefined, failedId);
    });

  // The unanswered question is sent again only if its answer has not come meanwhile.
  const retryMessage =
    sendFromButton &&
    (async (message: string, mark: QuestionAnswer | undefined, failedId: string) => {
      const failed = messages.find(shown => shown.id === failedId);
      if (failed?.retryTurnId) {
        focusInput();
        return handleSubmit(message, mark, failed);
      }
      if (unanswered?.phase !== 'expired' || failedId !== `${unanswered.question.id}-unanswered`) {
        return sendFromButton(message, mark, failedId);
      }
      focusInput();
      if (await chat.retryUnanswered()) {
        await handleSubmitRef.current(message);
      }
    });

  // A typed message is held while a question waits: bring its card into view.
  const showQuestion = () => {
    const cards = chatboxRef.current?.querySelectorAll(OPEN_CARD);
    cards?.[cards.length - 1]?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
  };
  const subject = getSubject();
  const held = isHeld(messages, subject);

  // New chat: the current one stays stored and listed in the history.
  const handleClearChat = useCallback(async () => {
    setHistoryOpen(false);
    series.resetSelection();
    chat.resetThread();
    chatFeedback.reset();
    onClearChat();
  }, [series, chat, chatFeedback, onClearChat]);

  const handleToggleHistory = useCallback(() => {
    if (!historyOpen) {
      chat.refreshThreads();
    }
    setHistoryOpen(!historyOpen);
  }, [chat, historyOpen]);

  const handleSelectThread = useCallback(
    async (storedThreadId: string) => {
      // The restore replaces the feedback; on failure the current thread keeps its own.
      if (await chat.openThread(storedThreadId)) {
        series.resetSelection();
        setHistoryOpen(false);
      }
    },
    [chat, series]
  );

  // Handle series selection from modal
  const handleSeriesSelected = useCallback(
    async (seriesInstanceUIDs: string[], studyInstanceUID?: string) => {
      await series.handleSeriesSelected(
        seriesInstanceUIDs,
        studyInstanceUID,
        selectedModalities as Record<string, ModalityData>,
        chat.threadId,
        async (threadId, studyUID, seriesUIDs) => {
          await chat.uploadDicomPayload(
            threadId,
            studyUID,
            seriesUIDs,
            selectedModalities as Record<string, ModalityData>
          );
        }
      );
    },
    [series, chat, selectedModalities]
  );

  // Handle series removal
  const handleRemoveSeries = useCallback(
    (seriesInstanceUID: string) => {
      series.removeSeries(
        seriesInstanceUID,
        chat.threadId,
        async (threadId, studyUID, seriesUIDs) => {
          await chat.uploadDicomPayload(
            threadId,
            studyUID,
            seriesUIDs,
            selectedModalities as Record<string, ModalityData>
          );
        }
      );
    },
    [series, chat, selectedModalities]
  );

  return (
    <div
      className={`fixed z-50 flex flex-col rounded-lg bg-[#1E211F] text-white shadow-xl outline-none transition-opacity duration-300 ease-in-out ${
        isOpen ? 'opacity-100' : 'pointer-events-none h-0 w-0 opacity-0'
      }`}
      ref={chatboxRef}
      style={{
        boxShadow: '0 10px 25px rgba(0, 0, 0, 0.3)',
        border: '1px solid rgba(255, 255, 255, 0.1)',
        maxHeight: 'calc(100vh - 100px)',
        // 32 px on its right, 8 px on its left: in a narrow window it stays in sight.
        maxWidth: 'calc(100vw - 40px)',
        top: 'auto',
        left: 'auto',
        bottom: '24px',
        right: '32px',
        width: isOpen ? `${resize.size.width}px` : 0,
        height: isOpen ? `${resize.size.height}px` : 0,
        transform: isOpen ? `translate(${drag.position.x}px, ${drag.position.y}px)` : 'none',
        cursor: drag.isDragging ? 'grabbing' : resize.isResizing ? 'nwse-resize' : 'auto',
      }}
      onMouseDown={drag.handleMouseDown}
      // A click on plain text keeps the focus, and so the keys, in the chat box.
      tabIndex={-1}
      // Keys typed in any chat field stay in the chat box (no viewer hotkeys).
      onKeyDown={isolateChatKeyEvent}
      onKeyUp={isolateChatKeyEvent}
      onKeyPress={isolateChatKeyEvent}
    >
      {isOpen && (
        <>
          <style>{chatBoxStyles}</style>

          {/* Resize handle - top-left corner */}
          <div
            className="resize-handle group absolute left-0 top-0 z-10 h-8 w-8 cursor-nwse-resize"
            onMouseDown={resize.handleResizeMouseDown}
            title={t('ChatResize')}
          >
            {/* Visual indicator - diagonal lines */}
            <div
              className="absolute left-1.5 top-1.5 transition-all duration-200 group-hover:scale-110"
              style={{
                width: '14px',
                height: '14px',
                opacity: 0.6,
              }}
            >
              <svg
                viewBox="0 0 14 14"
                fill="none"
                xmlns="http://www.w3.org/2000/svg"
              >
                <path
                  d="M1 13L13 1"
                  stroke="#C8F469"
                  strokeWidth="2"
                  strokeLinecap="round"
                />
                <path
                  d="M5 13L13 5"
                  stroke="#C8F469"
                  strokeWidth="2"
                  strokeLinecap="round"
                />
                <path
                  d="M9 13L13 9"
                  stroke="#C8F469"
                  strokeWidth="2"
                  strokeLinecap="round"
                />
              </svg>
            </div>
          </div>

          <ChatHeader
            onAddSeries={() => series.setIsSeriesModalOpen(true)}
            onClearChat={handleClearChat}
            onClose={onClose}
            onToggleHistory={getOpenStudy() ? handleToggleHistory : undefined}
            historyOpen={historyOpen}
          />

          {historyOpen && (
            <ChatHistoryPanel
              threads={chat.threads}
              currentThreadId={chat.threadId}
              loading={chat.historyLoading || chat.threadsLoading}
              // A question sent as a turn goes on in the server: another chat can be opened.
              disabled={
                (chat.isProcessing && !chatStreamingEnabled()) ||
                chat.historyLoading ||
                chat.threadCreationPending
              }
              onSelect={handleSelectThread}
              onNewChat={handleClearChat}
              onClose={() => setHistoryOpen(false)}
            />
          )}

          <SeriesCarousel
            selectedSeries={series.selectedSeries}
            selectedSeriesDetails={series.selectedSeriesDetails}
            carouselPage={series.carouselPage}
            seriesPerPage={series.seriesPerPage}
            getCurrentPageItems={series.getCurrentPageItems}
            goToPrevPage={series.goToPrevPage}
            goToNextPage={series.goToNextPage}
            onRemoveSeries={handleRemoveSeries}
          />

          <MessageList
            messages={shownMessages}
            isLoading={chat.isLoading}
            errorDetails={chat.errorDetails}
            progress={chat.progress}
            notice={notice}
            onRetry={chat.handleRetryThreadCreation}
            messageFeedback={chatFeedback.feedback}
            onFeedback={chatFeedback.toggle}
            onFeedbackDetails={chatFeedback.saveDetails}
            onRetryMessage={retryMessage}
            onQuestionReply={sendFromButton}
            subject={subject}
            renderReport={renderReport}
          />

          <div
            className="sr-only"
            role="status"
            aria-live="polite"
            data-cy="chat-announcement"
          >
            {announcement}
          </div>

          {elsewhere && (
            <div
              className="px-3 pb-1 text-xs opacity-70"
              data-cy="chat-running-elsewhere"
            >
              {elsewhere}
            </div>
          )}

          <InputArea
            onSubmit={message => handleSubmit(message)}
            onStop={
              chat.canStop
                ? () => {
                    focusInput();
                    chat.stopTurn();
                  }
                : undefined
            }
            disabled={busy}
            isProcessing={chat.isProcessing || chat.resuming}
            threadId={chat.threadId}
            threadCreationPending={chat.threadCreationPending}
            heldHint={held ? t('QuestionHint') : undefined}
            onHeld={showQuestion}
            onDotPhrase={
              reportTemplatesEnabled() &&
              !chat.isProcessing &&
              !chat.resuming &&
              !chat.historyLoading &&
              unanswered?.phase !== 'checking' &&
              !held
                ? startReport
                : undefined
            }
          />

          {series.isSeriesModalOpen && (
            <SelectSeriesModal
              isOpen={series.isSeriesModalOpen}
              onClose={() => series.setIsSeriesModalOpen(false)}
              onSelect={handleSeriesSelected}
              maxSeries={99}
              loading={chat.isLoading}
              initialSeriesSelection={{
                selectedSeries: series.selectedSeries,
                studyInstanceUID: series.currentStudyInstanceUID,
              }}
            />
          )}
        </>
      )}
    </div>
  );
};

export default ChatBox;
