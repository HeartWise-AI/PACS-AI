import orchestratorRepository from '@pacs-ai/extension-core/src/api/orchestratorRepository';
import { chatStreamURL } from '@pacs-ai/extension-core/src/api/chatStream';
import type {
  ChatTurnError,
  ChatTurnFailure,
  ChatTurnState,
  MessageResponse,
} from '@pacs-ai/extension-core/src/api/orchestratorDTO';
import { getRequestToken } from '@pacs-ai/extension-core/src/service/pageSession';
import type { ChatActivity, ChatActivityStep } from '../types';

// The turn belongs to the server: nothing here starts one or can make it run twice.

export const TURN_RETRY_BASE_MS = 500;
export const TURN_RETRY_MAX_MS = 10_000;
export const TURN_POLL_MS = 3000;
// Sockets in a row that gave nothing before the state is polled instead (a proxy blocks them).
export const SOCKET_MAX_BLOCKED = 2;
export const SOCKET_OPEN_MS = 10_000;
// The server sends something every 15 s.
export const SOCKET_SILENCE_MS = 40_000;
// Without any answer of the server for longer than a turn can last, the wait ends.
export const TURN_UNREACHABLE_MS = 9 * 60 * 1000;
// After a reload the question may still be on its way: "unknown" is asked again.
export const TURN_UNKNOWN_DELAYS_MS = [1000, 3000];

/** Delay before attempt number `failures` + 1: 0.5 s, 1 s, 2 s ... at most 10 s, 50-100 % jitter. */
export function turnRetryDelay(failures: number, random: () => number = Math.random): number {
  const capped = Math.min(TURN_RETRY_MAX_MS, TURN_RETRY_BASE_MS * 2 ** failures);
  return Math.round(capped * (0.5 + 0.5 * random()));
}

/** How the following of a turn ended. */
export type TurnEnd =
  // The answer of the chat service, as it gives it to a question without a turn_id.
  | { kind: 'answer'; response: MessageResponse }
  // The answer is in the stored conversation.
  | { kind: 'stored'; messageId?: string; questionId?: string; cancelled?: boolean }
  | { kind: 'error'; error: ChatTurnError }
  // The server never received the question.
  | { kind: 'unknown' }
  // The conversation is not this user's, or is gone.
  | { kind: 'unavailable'; caseEnded?: boolean }
  | { kind: 'signedOut' }
  // The server could not be asked.
  | { kind: 'unreachable' }
  // The page stopped following; the turn goes on.
  | { kind: 'left' };

export interface FollowTurnOptions {
  threadId: string;
  turnId: string;
  signal: AbortSignal;
  /** The server has said that it holds the turn. Otherwise its state is asked first. */
  accepted: boolean;
  /** The question may still be on its way to the server. */
  patient?: boolean;
  onAccepted?: (questionId?: string) => void;
  onActivity?: (activity: ChatActivity) => void;
  onConnection?: (lost: boolean) => void;
  /** No socket can be used: the state is polled, without the steps. */
  onPolling?: () => void;
}

export function followTurn(options: FollowTurnOptions): Promise<TurnEnd> {
  const { threadId, turnId, signal, patient, onAccepted, onActivity, onConnection, onPolling } =
    options;
  return new Promise(resolve => {
    let { accepted } = options;
    let ended = false;
    let socket: WebSocket | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let polling = false;
    let after = 0; // seq of the last event received
    let startedAt: string | undefined;
    const steps = new Map<number, ChatActivityStep>();
    let failures = 0; // in a row, for the delay
    let blocked = 0; // sockets in a row without a single event
    let refusedTokens = 0; // in a row
    let unknownLooks = 0;
    let failingSince: number | null = null;

    const closeSocket = () => {
      const old = socket;
      socket = null;
      if (old) {
        old.onopen = old.onmessage = old.onclose = old.onerror = null;
        old.close();
      }
    };
    const end = (result: TurnEnd) => {
      if (ended) {
        return;
      }
      ended = true;
      clearTimeout(timer);
      signal.removeEventListener('abort', leave);
      closeSocket();
      resolve(result);
    };
    const leave = () => end({ kind: 'left' });
    const later = (action: () => void, ms: number) => {
      clearTimeout(timer);
      timer = setTimeout(action, ms);
    };
    const tryAgain = (action: () => void) => {
      failingSince = failingSince ?? Date.now();
      if (Date.now() - failingSince > TURN_UNREACHABLE_MS) {
        end({ kind: 'unreachable' });
        return;
      }
      later(action, turnRetryDelay(failures++));
    };
    const accept = (questionId?: string) => {
      accepted = true;
      onAccepted?.(questionId);
    };

    /** Asks for the state of the turn, then goes on with a socket or, without one, by asking again. */
    const look = async () => {
      let state: ChatTurnState | undefined;
      try {
        state = (await orchestratorRepository.GetChatTurn({ threadId, turnId })).data;
      } catch (error) {
        if (!ended) {
          lookFailed(error as ChatTurnFailure);
        }
        return;
      }
      if (ended) {
        return;
      }
      failingSince = null;
      onConnection?.(false);
      if (state?.status === 'unknown') {
        const delay = patient ? TURN_UNKNOWN_DELAYS_MS[unknownLooks++] : undefined;
        if (delay === undefined) {
          end({ kind: 'unknown' });
        } else {
          later(look, delay);
        }
        return;
      }
      if (!accepted) {
        accept(state?.user_message_id);
      }
      if (!polling) {
        connect(); // also for a turn that has ended: its last event has the whole answer
        return;
      }
      failures = 0;
      if (state?.status === 'done') {
        end({ kind: 'stored', messageId: state.message_id, questionId: state.user_message_id });
      } else if (state?.status === 'error') {
        end({ kind: 'error', error: state.error ?? {} });
      } else {
        later(look, TURN_POLL_MS);
      }
    };
    const lookFailed = ({ status, errorCode }: ChatTurnFailure) => {
      if (status === 401) {
        end({ kind: 'signedOut' }); // pacsAPIAxios has started the sign-in
      } else if (status === 403) {
        end({ kind: 'unavailable' });
      } else if (status === 409) {
        end({ kind: 'unavailable', caseEnded: true });
      } else if (status === 404) {
        // Without its own code, the route is missing: this server has no turns, and cannot
        // tell what became of the question.
        const known = errorCode === 'chat_turn_not_found';
        end({ kind: accepted ? 'unavailable' : known ? 'unknown' : 'unreachable' });
      } else {
        onConnection?.(true);
        tryAgain(look);
      }
    };
    const poll = () => {
      if (!polling) {
        polling = true;
        onPolling?.();
      }
      look();
    };

    const receive = (data: unknown) => {
      let event: any;
      try {
        event = JSON.parse(data as string);
      } catch {
        return false;
      }
      if (!event || typeof event !== 'object' || (event.turn_id && event.turn_id !== turnId)) {
        return false;
      }
      if (typeof event.seq !== 'number' || event.seq <= after) {
        return true; // a ping, or an event that came before the cut
      }
      after = event.seq;
      if (event.type === 'accepted') {
        startedAt = event.at;
        accept(event.user_message_id);
      } else if (event.type === 'step' && event.step) {
        steps.set(event.step.id, event.step);
        startedAt = startedAt ?? event.step.started_at;
        onActivity?.({ status: 'running', started_at: startedAt, steps: [...steps.values()] });
      } else if (event.type === 'done') {
        end(
          event.response
            ? { kind: 'answer', response: event.response }
            : {
                kind: 'stored',
                messageId: event.message_id,
                questionId: event.user_message_id,
                cancelled: event.cancelled === true,
              }
        );
      } else if (event.type === 'error') {
        const { status, detail, retryable } = event;
        end({ kind: 'error', error: { status, detail, retryable } });
      }
      return true;
    };

    /** A socket is over without the end of the turn. */
    const dropped = (code: number, heard: boolean) => {
      closeSocket();
      clearTimeout(timer);
      if (code === 4401) {
        // Once more with the token stored now; then a request that signs the user out if it must.
        if (refusedTokens++ === 0) {
          connect();
        } else {
          poll();
        }
      } else if (code === 4403) {
        end({ kind: 'unavailable' });
      } else if (code === 4409) {
        end({ kind: 'unavailable', caseEnded: true });
      } else if (code === 4404) {
        look404();
      } else if (code === 4429) {
        tryAgain(connect);
      } else if (code === 1012) {
        onConnection?.(true);
        tryAgain(look);
      } else if (code === 1000 || code === 1009 || code === 4400) {
        poll(); // another socket would end the same way
      } else {
        onConnection?.(true);
        if (!heard && ++blocked >= SOCKET_MAX_BLOCKED) {
          poll();
        } else {
          tryAgain(connect);
        }
      }
    };
    /** The chat service says "not found" for the conversation and for the turn alike. */
    const look404 = async () => {
      const known = await orchestratorRepository.GetChatTurn({ threadId, turnId }).then(
        ({ data }) => data?.status === 'unknown',
        () => false
      );
      end({ kind: known ? 'unknown' : 'unavailable' });
    };

    // One socket for one turn, and never two at a time: the gateway counts them.
    const connect = () => {
      closeSocket();
      const token = getRequestToken();
      if (!token) {
        end({ kind: 'signedOut' });
        return;
      }
      let opened: WebSocket;
      try {
        opened = new WebSocket(chatStreamURL(threadId));
      } catch {
        dropped(1006, false);
        return;
      }
      socket = opened;
      let heard = false;
      later(() => dropped(1006, heard), SOCKET_OPEN_MS);
      opened.onopen = () => {
        opened.send(JSON.stringify({ type: 'auth', token }));
        opened.send(JSON.stringify({ type: 'resume', turn_id: turnId, after }));
        later(() => dropped(1006, heard), SOCKET_SILENCE_MS);
      };
      opened.onmessage = ({ data }) => {
        later(() => dropped(1006, heard), SOCKET_SILENCE_MS);
        if (receive(data) && !ended) {
          heard = true;
          failures = blocked = refusedTokens = 0;
          failingSince = null;
          onConnection?.(false);
        }
        if (ended) {
          clearTimeout(timer);
        }
      };
      opened.onclose = ({ code }) => dropped(code, heard);
    };

    if (signal.aborted) {
      leave();
      return;
    }
    signal.addEventListener('abort', leave);
    if (accepted) {
      connect();
    } else {
      look();
    }
  });
}
