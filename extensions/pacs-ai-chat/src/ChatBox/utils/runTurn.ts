import orchestratorRepository from '@pacs-ai/extension-core/src/api/orchestratorRepository';
import { chatStreamURL } from '@pacs-ai/extension-core/src/api/chatStream';
import type {
  ChatTurnError,
  ChatTurnFailure,
  ChatTurnState,
  MessageResponse,
  StartChatTurnRequest,
} from '@pacs-ai/extension-core/src/api/orchestratorDTO';
import { getRequestToken } from '@pacs-ai/extension-core/src/service/pageSession';
import type { ChatActivity, ChatActivityStep } from '../types';
import { closeEvent, failureEvent, isEnd, tableRow } from './turnMachine';
import type { EndState, Shown, TurnEvent, TurnState } from './turnMachine';
import { within } from './turnScope';
import type { TurnScope } from './turnScope';

export const TURN_RETRY_BASE_MS = 500;
export const TURN_RETRY_MAX_MS = 10_000;
export const TURN_POLL_MS = 3000;
// Sockets in a row that gave nothing before the state is polled instead (a proxy blocks
// them, or the user has too many).
export const SOCKET_MAX_BLOCKED = 2;
export const SOCKET_OPEN_MS = 10_000;
// The server sends something every 15 s.
export const SOCKET_SILENCE_MS = 40_000;
// Looks at a turn the server does not know, just after a reload.
export const TURN_UNKNOWN_LOOKS = 4;
// A question normally gets its 202 at once. Later, an older server is writing the answer
// itself (its steps are polled), or the request hangs (the turn is looked up).
export const SLOW_START_MS = 3000;
export const START_PROBE_MS = 20_000;

/** Delay before attempt number `failures` + 1: 0.5 s, 1 s, 2 s ... at most 10 s, 50-100 % jitter. */
export function turnRetryDelay(failures: number, random: () => number = Math.random): number {
  const capped = Math.min(TURN_RETRY_MAX_MS, TURN_RETRY_BASE_MS * 2 ** failures);
  return Math.round(capped * (0.5 + 0.5 * random()));
}

/** What an event brings to the end of a turn. */
interface Payload {
  // The answer of the chat service, as it gives it to a question without a turn_id.
  response?: MessageResponse;
  // Without `response`, the answer is in the stored conversation.
  messageId?: string;
  questionId?: string;
  // The server said that the turn was cut short.
  cancelled?: boolean;
  // And this page had not asked for it.
  elsewhere?: boolean;
  error?: ChatTurnError;
  // Why the POST was refused.
  refusal?: ChatTurnFailure;
}

export interface TurnEnd extends Payload {
  // left: the page stopped following; the turn goes on.
  state: EndState | 'left';
  shown?: Shown;
}

export interface TurnView {
  state: TurnState;
  // The server holds the turn.
  accepted: boolean;
  // No answer of the server since the last failure.
  lost: boolean;
}

export interface RunTurnOptions {
  scope: TurnScope;
  /** The turn followed: that of the scope, or the one that keeps it waiting. */
  turnId?: string;
  /** The question to send. Without it, a turn sent before is followed. */
  request?: Omit<StartChatTurnRequest, 'turnId'>;
  /** The server has said that it holds the turn. */
  accepted?: boolean;
  /** The question may still be on its way to the server. */
  patient?: boolean;
  onAccepted?: (questionId?: string) => void;
  onActivity?: (activity: ChatActivity) => void;
  onView?: (view: TurnView) => void;
  /** The steps do not come from here: an older server, or no socket can be used. */
  onNoSteps?: () => void;
}

export interface RunningTurn {
  end: Promise<TurnEnd>;
  /** Asks the server to stop the turn; its end comes like any other. Rejects when it could not. */
  stop: () => Promise<void>;
}

/** Without a status, or with one of these, the server may have received the question. */
const mayBeReceived = (status?: number) => status === undefined || status === 408 || status >= 500;

const isTurnState = (data: unknown): data is ChatTurnState =>
  !!(data as ChatTurnState | undefined)?.turn_id;

/** Runs the table of turnMachine.ts for one turn. */
export function runTurn(options: RunTurnOptions): RunningTurn {
  const { scope, request, patient, onAccepted, onActivity, onView, onNoSteps } = options;
  const { threadId, signal } = scope;
  const turnId = options.turnId ?? scope.turnId;

  let state: TurnState = request ? 'sending' : options.accepted ? 'socket' : 'checking';
  let accepted = !!options.accepted;
  let question: string | undefined; // id of the stored question
  let lost = false;
  let stopping = false;
  let late = false;
  let noSocket = false;
  let blocked = 0; // sockets in a row without a single event
  let failures = 0; // looks in a row that failed, for the delay
  let cuts = 0; // sockets cut since the last event of the turn, for the delay
  let unknownLooks = 0;
  let after = 0; // seq of the last event received
  let startedAt: string | undefined;
  const steps = new Map<number, ChatActivityStep>();

  let over = false;
  const requests = new AbortController(); // no answer to a request is waited for after the end
  let resolveEnd: (end: TurnEnd) => void;
  const end = new Promise<TurnEnd>(resolve => (resolveEnd = resolve));
  let socket: WebSocket | null = null;
  let heard = false;
  let timer: ReturnType<typeof setTimeout> | undefined; // the next act of this state
  let slow: ReturnType<typeof setTimeout> | undefined;
  let probe: ReturnType<typeof setInterval> | undefined;
  let lookNumber = 0; // the answer to an older look counts for nothing

  const later = (action: () => void, ms: number) => {
    clearTimeout(timer);
    timer = setTimeout(action, ms);
  };
  const closeSocket = () => {
    const old = socket;
    socket = null;
    if (old) {
      old.onopen = old.onmessage = old.onclose = old.onerror = null;
      old.close();
    }
  };
  const stopSending = () => {
    clearTimeout(slow);
    clearInterval(probe);
  };
  const finish = (result: TurnEnd) => {
    over = true;
    requests.abort();
    clearTimeout(timer);
    clearTimeout(overdue);
    stopSending();
    closeSocket();
    signal.removeEventListener('abort', leave);
    resolveEnd(result);
  };
  const leave = () => {
    if (!over) {
      finish({ state: 'left' });
    }
  };

  /** The only place where the state changes. */
  const on = (event: TurnEvent, payload: Payload = {}) => {
    if (over) {
      return;
    }
    const row = tableRow(event);
    const next = isEnd(state) ? null : row[state];
    if (!next) {
      return;
    }
    const before = state;
    state = next;
    if (isEnd(next)) {
      onView?.({ state, accepted, lost });
      const questionId = payload.questionId ?? question;
      finish({ state: next, shown: row.shown, ...payload, questionId });
      return;
    }
    if (before === 'sending') {
      stopSending();
    }
    if (next !== 'socket') {
      closeSocket();
    }
    if (next === 'poll' && before !== 'poll') {
      onNoSteps?.();
    }
    if (next === 'socket') {
      if (before !== 'socket') {
        connect();
      }
    } else {
      lookNumber += 1;
      const delay =
        row.wait === 'backoff'
          ? turnRetryDelay(before === 'socket' ? cuts++ : failures++)
          : row.wait === 'interval'
            ? TURN_POLL_MS
            : 0;
      if (delay) {
        later(look, delay);
      } else {
        clearTimeout(timer);
        look();
      }
    }
    if (!over) {
      onView?.({ state, accepted, lost });
    }
  };

  const accept = (questionId?: string) => {
    const news = !accepted || (!!questionId && questionId !== question);
    accepted = true;
    question = questionId ?? question;
    if (news) {
      onAccepted?.(question);
    }
  };

  /** Asks for the state of the turn. */
  const look = () => {
    const number = ++lookNumber;
    const mine = () => !over && number === lookNumber;
    within(() => orchestratorRepository.GetChatTurn({ threadId, turnId }), null, requests).then(
      answer => mine() && looked(answer?.data),
      (failure: ChatTurnFailure) => {
        if (mine()) {
          const event = failureEvent(failure ?? {}, accepted);
          if (event === 'noAnswer') {
            noAnswer();
          } else {
            on(event);
          }
        }
      }
    );
  };
  const noAnswer = () => {
    if (state !== 'sending') {
      lost = true;
    }
    on(late ? 'tooLate' : 'noAnswer');
  };
  const unknown = (): TurnEvent => {
    if (stopping) {
      return 'stopEnded';
    }
    return patient && !accepted && !late && ++unknownLooks < TURN_UNKNOWN_LOOKS
      ? 'unknownYet'
      : 'unknown';
  };
  const looked = (turn?: ChatTurnState) => {
    if (!turn?.status) {
      noAnswer();
      return;
    }
    if (turn.status === 'unknown') {
      if (state !== 'sending') {
        lost = false;
        on(unknown());
      }
      return;
    }
    lost = false;
    failures = 0;
    accept(turn.user_message_id);
    if (over) {
      return;
    }
    const payload = { messageId: turn.message_id, questionId: turn.user_message_id };
    if (turn.cancelled) {
      on(stopping ? 'stopEnded' : 'cutElsewhere', {
        ...payload,
        cancelled: true,
        elsewhere: !stopping,
      });
    } else if (turn.status === 'done') {
      on(stopping ? 'stopEnded' : 'done', payload);
    } else if (turn.status === 'error') {
      on(stopping ? 'stopEnded' : 'error', {
        ...payload,
        cancelled: true,
        error: turn.error ?? {},
      });
    } else if (late) {
      on('tooLate');
    } else {
      on(noSocket || blocked >= SOCKET_MAX_BLOCKED ? 'runningNoSocket' : 'running');
    }
  };

  /** Reads one frame; false for anything that is not an event of this turn. */
  const receive = (data: unknown): boolean => {
    let event: any;
    try {
      event = JSON.parse(data as string);
    } catch {
      return false;
    }
    if (event?.type === 'ping') {
      on('event');
      return true;
    }
    if (event?.turn_id !== turnId || !Number.isSafeInteger(event.seq)) {
      return false;
    }
    if (event.seq <= after) {
      return true; // it came before the cut
    }
    after = event.seq;
    cuts = 0;
    if (event.type === 'accepted') {
      startedAt = event.at;
      accept(event.user_message_id);
    } else if (event.type === 'step' && event.step) {
      steps.set(event.step.id, event.step);
      startedAt = startedAt ?? event.step.started_at;
      onActivity?.({ status: 'running', started_at: startedAt, steps: [...steps.values()] });
    } else if (event.type === 'done') {
      const cancelled = event.cancelled === true;
      on(!cancelled ? 'eventDone' : stopping ? 'stopEnded' : 'cutElsewhere', {
        response: event.response,
        messageId: event.message_id,
        questionId: event.user_message_id ?? event.response?.user_message_id,
        cancelled,
        elsewhere: cancelled && !stopping,
      });
    } else if (event.type === 'error') {
      const { status, detail, retryable } = event;
      const error = { status, detail, retryable };
      on(stopping ? 'stopEnded' : 'eventError', { cancelled: true, error });
    }
    on('event');
    return true;
  };

  const closed = (code: number) => {
    closeSocket();
    lost = true;
    blocked = heard ? 0 : blocked + 1;
    const event = closeEvent(code);
    noSocket = noSocket || event === 'closeFinal';
    on(event);
  };
  const connect = () => {
    closeSocket();
    const token = getRequestToken();
    if (!token) {
      on('signedOut');
      return;
    }
    heard = false;
    // Not open, then silent, for too long.
    const watch = (ms: number) => later(() => closed(1006), ms);
    let opened: WebSocket;
    try {
      opened = new WebSocket(chatStreamURL(threadId));
    } catch {
      closed(1006);
      return;
    }
    socket = opened;
    watch(SOCKET_OPEN_MS);
    opened.onopen = () => {
      opened.send(JSON.stringify({ type: 'auth', token }));
      opened.send(JSON.stringify({ type: 'resume', turn_id: turnId, after }));
      watch(SOCKET_SILENCE_MS);
    };
    opened.onmessage = ({ data }) => {
      watch(SOCKET_SILENCE_MS);
      const wasLost = lost;
      lost = false;
      if (receive(data)) {
        heard = true;
      } else {
        lost = wasLost;
      }
      if (over) {
        clearTimeout(timer);
      }
    };
    opened.onclose = ({ code }) => closed(code);
  };

  const send = (question: Omit<StartChatTurnRequest, 'turnId'>) => {
    slow = setTimeout(() => onNoSteps?.(), SLOW_START_MS);
    probe = setInterval(look, START_PROBE_MS);
    orchestratorRepository.StartChatTurn({ ...question, turnId }).then(
      ({ success, data }) => {
        if (over) {
          return;
        }
        if (isTurnState(data)) {
          if (state === 'sending') {
            accept(data.user_message_id);
          }
          on('posted');
        } else if (success && data) {
          on('answered', { response: data });
        } else {
          lost = lost || state === 'sending';
          on('postLost');
        }
      },
      (failure: ChatTurnFailure) => {
        if (mayBeReceived(failure?.status)) {
          lost = lost || state === 'sending';
          on('postLost');
        } else {
          on('refused', { refusal: failure });
        }
      }
    );
  };

  const overdue = setTimeout(
    () => {
      late = true;
      on('deadline');
    },
    Math.max(0, scope.deadline - Date.now())
  );
  signal.addEventListener('abort', leave);
  if (signal.aborted) {
    leave();
  } else if (state === 'sending') {
    onView?.({ state, accepted, lost });
    send(request!);
  } else {
    lost = !accepted && !patient;
    onView?.({ state, accepted, lost });
    if (state === 'socket') {
      connect();
    } else {
      look();
    }
  }

  return {
    end,
    stop: async () => {
      if (over) {
        return;
      }
      stopping = true;
      try {
        const taken = await within(
          () => orchestratorRepository.CancelChatTurn({ threadId, turnId }),
          null,
          requests
        );
        if (!taken) {
          throw { status: undefined };
        }
        on('stopTaken');
      } catch (failure) {
        stopping = false;
        throw failure;
      }
    },
  };
}
