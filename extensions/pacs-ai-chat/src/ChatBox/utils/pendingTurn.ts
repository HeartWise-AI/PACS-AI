/**
 * The question of this tab that is being answered in a thread, so that a reload, or coming
 * back to the thread, goes on following it. Ids only: never the question.
 */
export interface PendingTurn {
  turnId: string;
  /** Id of the stored question, once the server has given it. */
  questionId?: string;
}

const KEY = 'pacsAiChat.turn.';

export function rememberTurn(threadId: string, turn: PendingTurn): void {
  try {
    window.sessionStorage.setItem(KEY + threadId, JSON.stringify(turn));
  } catch {
    // Storage blocked: the stored conversation is looked at after a reload.
  }
}

export function pendingTurn(threadId: string): PendingTurn | null {
  try {
    const turn = JSON.parse(window.sessionStorage.getItem(KEY + threadId) ?? 'null');
    return typeof turn?.turnId === 'string' ? turn : null;
  } catch {
    return null;
  }
}

/** Only this turn: a newer question of the thread keeps its own. */
export function forgetTurn(threadId: string, turnId: string): void {
  try {
    if (pendingTurn(threadId)?.turnId === turnId) {
      window.sessionStorage.removeItem(KEY + threadId);
    }
  } catch {
    // Nothing was stored.
  }
}

/** A lowercase UUID (v4). `randomUUID` is missing on a page without HTTPS. */
export function newTurnId(): string {
  const { crypto } = window;
  if (typeof crypto?.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  const bytes = crypto?.getRandomValues
    ? crypto.getRandomValues(new Uint8Array(16))
    : Uint8Array.from({ length: 16 }, () => Math.floor(Math.random() * 256));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
  return hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
}
