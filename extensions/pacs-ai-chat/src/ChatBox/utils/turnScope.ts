/**
 * The one owner of what a chat box does for one question of one thread: every step that
 * waits for something checks `current()` before it touches the chat box, and everything
 * it started ends with `signal`.
 */
export interface TurnScope {
  readonly threadId: string;
  readonly turnId: string;
  readonly signal: AbortSignal;
  /** The wait for this question ends here, whatever happens to the connection. */
  readonly deadline: number;
  /** The question is still the one of the chat on screen. */
  current(): boolean;
}

// Longer than a turn can last (cardio-agent CHAT_TURN_TIMEOUT_SECONDS, 480 s).
export const TURN_DEADLINE_MS = 9 * 60 * 1000;

export function newTurnScope(
  threadId: string,
  turnId: string
): { scope: TurnScope; cancel: () => void } {
  const abort = new AbortController();
  const { signal } = abort;
  return {
    scope: {
      threadId,
      turnId,
      signal,
      deadline: Date.now() + TURN_DEADLINE_MS,
      current: () => !signal.aborted,
    },
    cancel: () => abort.abort(),
  };
}

/** Waits; ends at once when the scope does. */
export function sleep(ms: number, { signal }: Pick<TurnScope, 'signal'>): Promise<void> {
  return new Promise(resolve => {
    if (signal.aborted) {
      resolve();
      return;
    }
    const over = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', over);
      resolve();
    };
    const timer = setTimeout(over, ms);
    signal.addEventListener('abort', over);
  });
}

// The gateway gives up on the chat service after 10 s.
export const REQUEST_TIMEOUT_MS = 15_000;

/**
 * The answer to a request, or `otherwise` when it takes too long or the scope ends. Once
 * the scope has ended, nothing is sent.
 */
export function within<T, U>(
  request: () => Promise<T>,
  otherwise: U,
  { signal }: Pick<TurnScope, 'signal'>
): Promise<T | U> {
  if (signal.aborted) {
    return Promise.resolve(otherwise);
  }
  return new Promise((resolve, reject) => {
    const over = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', late);
    };
    const late = () => {
      over();
      resolve(otherwise);
    };
    const timer = setTimeout(late, REQUEST_TIMEOUT_MS);
    signal.addEventListener('abort', late);
    request().then(
      value => {
        over();
        resolve(value);
      },
      failure => {
        over();
        reject(failure);
      }
    );
  });
}

/** The answer to a request that belongs to no turn; it fails when it takes too long. */
export async function withinTime<T>(request: () => Promise<T>): Promise<T> {
  const late = Symbol('late');
  const answer = await within<T, typeof late>(request, late, new AbortController());
  if (answer === late) {
    throw new Error('Timed out');
  }
  return answer as T;
}
