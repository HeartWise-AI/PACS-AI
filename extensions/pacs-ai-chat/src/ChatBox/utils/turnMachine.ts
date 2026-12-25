/**
 * What happens to a question sent as a turn, as one table: for each event and each state,
 * the next state, when it acts, and what the user reads at the end. Nothing else decides
 * (turnMachine.test.ts goes through every cell).
 *
 * The turn belongs to the server: no state here starts one or can make it run twice.
 */

/**
 * sending: the POST has no answer yet. checking: the state of the turn is asked, before
 * anything else is tried. socket: its events come on a WebSocket. poll: its state is asked
 * every 3 s, no socket can be used. The others are ends.
 */
export type ActiveState = 'sending' | 'checking' | 'socket' | 'poll';
export type EndState = 'done' | 'stopped' | 'failed' | 'unavailable';
export type TurnState = ActiveState | EndState;

/** When the next state acts. `backoff`: 0.5 s, 1 s, 2 s ... at most 10 s. */
type Wait = 'now' | 'backoff' | 'interval';

/** What the user reads at the end, a key of the ChatBox translations. */
export interface Shown {
  // Absent: by the status of the error.
  text?: string;
  // "Try again": with the same id when the server did not say that the turn is over; with
  // a new one when it did; none when the conversation cannot be used.
  again: 'same' | 'new' | 'none';
  // The question may be stored, and the page finds its turn again after a reload.
  open?: boolean;
}

interface Row {
  sending: TurnState | null;
  checking: TurnState | null;
  socket: TurnState | null;
  poll: TurnState | null;
  wait?: Wait;
  shown?: Shown;
}

const NOT_STORED: Shown = { text: 'MessageNotStored', again: 'same' };
const NOT_KNOWN: Shown = { text: 'AnswerUnknown', again: 'same', open: true };
const SIGNED_OUT: Shown = { text: 'ChatErrorSignedOut', again: 'same', open: true };
const NO_CONVERSATION: Shown = { text: 'ChatErrorConversation', again: 'none' };
const CASE_ENDED: Shown = { text: 'ChatErrorCaseEnded', again: 'none' };
const BY_STATUS: Shown = { again: 'new' };

// null: cannot happen in that state, or changes nothing.
const row = (
  sending: TurnState | null,
  checking: TurnState | null,
  socket: TurnState | null,
  poll: TurnState | null,
  rest: Pick<Row, 'wait' | 'shown'> = {}
): Row => ({ sending, checking, socket, poll, ...rest });

export const TURN_TABLE = {
  // The answer to the POST. Late ones, after the turn was found otherwise, change nothing.
  posted: row('socket', null, null, null),
  // An older server wrote the answer itself.
  answered: row('done', 'done', 'done', 'done'),
  // No answer, 408 or 5xx: the server may have the question.
  postLost: row('checking', null, null, null, { wait: 'now' }),
  // Any other status: nothing was started. The chat box reads the refusal.
  refused: row('failed', null, null, null, { shown: { again: 'same' } }),

  // The answer to GET turns/{id}. While the POST is pending only a turn that exists counts.
  running: row('socket', 'socket', null, null),
  // The same, after two sockets in a row without an event, or one that cannot work.
  runningNoSocket: row(null, 'poll', null, 'poll', { wait: 'interval' }),
  done: row('done', 'done', null, 'done'),
  error: row('failed', 'failed', null, 'failed', { shown: BY_STATUS }),
  unknown: row(null, 'failed', null, 'failed', { shown: NOT_STORED }),
  // Just after a reload, the question may still be on its way.
  unknownYet: row(null, 'checking', null, null, { wait: 'backoff' }),
  // 404 of a server without turns: it cannot tell what became of the question.
  noTurns: row(null, 'failed', null, null, { shown: NOT_KNOWN }),
  // 403, or 404: the conversation cannot be read. (A turn the server never had is `unknown`.)
  gone: row(null, 'unavailable', null, 'unavailable', { shown: NO_CONVERSATION }),
  // 409.
  caseEnded: row(null, 'unavailable', null, 'unavailable', { shown: CASE_ENDED }),
  // 401, or no token: pacsAPIAxios starts the sign-in.
  signedOut: row(null, 'failed', 'failed', 'failed', { shown: SIGNED_OUT }),
  // 403 for policies to accept or a suspended account: pacsAPIAxios leaves the page.
  redirected: row(null, 'failed', null, 'failed', { shown: NOT_KNOWN }),
  // Anything else: 5xx, 429, no answer.
  noAnswer: row(null, 'checking', null, 'poll', { wait: 'backoff' }),
  // Still no end after the deadline.
  tooLate: row(null, 'failed', null, null, { shown: NOT_KNOWN }),

  // The socket.
  event: row(null, null, 'socket', null),
  eventDone: row(null, null, 'done', null),
  eventError: row(null, null, 'failed', null, { shown: BY_STATUS }),
  // Every close leads to the question "what is the state?": it finds an answer that is
  // stored, and lets pacsAPIAxios see a 401 or policies to accept.
  close4401: row(null, null, 'checking', null, { wait: 'now' }),
  close4403: row(null, null, 'checking', null, { wait: 'now' }),
  close4404: row(null, null, 'checking', null, { wait: 'now' }),
  close4409: row(null, null, 'unavailable', null, { shown: CASE_ENDED }),
  close4429: row(null, null, 'checking', null, { wait: 'backoff' }),
  close1012: row(null, null, 'checking', null, { wait: 'backoff' }),
  // 1000 without an end, 1009, 4400: another socket would end the same way.
  closeFinal: row(null, null, 'checking', null, { wait: 'now' }),
  // 1006, 1011, 1013 ..., not open after 10 s, or silent for 40 s.
  closeLost: row(null, null, 'checking', null, { wait: 'backoff' }),

  // Stop: the server took it; then the turn ended in any way but with an answer it sent.
  stopTaken: row(null, null, null, 'poll', { wait: 'now' }),
  stopEnded: row('stopped', 'stopped', 'stopped', 'stopped', {
    shown: { text: 'AnswerStopped', again: 'none' },
  }),
  // Stopped, but not by this page: in another tab, before a reload, or by a restart, which
  // only the stored answer tells.
  cutElsewhere: row('stopped', 'stopped', 'stopped', 'stopped', {
    shown: { text: 'AnswerStopped', again: 'none' },
  }),
  // One look more, for a page that slept past its deadline.
  deadline: row('checking', 'checking', 'checking', 'checking', { wait: 'now' }),
} satisfies Record<string, Row>;

export type TurnEvent = keyof typeof TURN_TABLE;

export const isEnd = (state: TurnState): state is EndState =>
  state === 'done' || state === 'stopped' || state === 'failed' || state === 'unavailable';

export const tableRow = (event: TurnEvent): Row => TURN_TABLE[event];

/** The event of a close code. */
export function closeEvent(code: number): TurnEvent {
  switch (code) {
    case 4401:
      return 'close4401';
    case 4403:
      return 'close4403';
    case 4404:
      return 'close4404';
    case 4409:
      return 'close4409';
    case 4429:
      return 'close4429';
    case 1012:
      return 'close1012';
    case 1000:
    case 1009:
    case 4400:
      return 'closeFinal';
    default:
      return 'closeLost';
  }
}

/** The event of a refused GET turns/{id}. */
export function failureEvent(
  { status, errorCode }: { status?: number; errorCode?: string },
  accepted: boolean
): TurnEvent {
  switch (status) {
    case 401:
      return 'signedOut';
    case 403:
      return errorCode === 'POLICY_ACCEPTANCE_REQUIRED' || errorCode === 'ACCOUNT_SUSPENDED'
        ? 'redirected'
        : 'gone';
    case 404:
      return accepted || errorCode === 'chat_turn_not_found' ? 'gone' : 'noTurns';
    case 409:
      return 'caseEnded';
    default:
      return 'noAnswer';
  }
}
