import { newTurnScope, REQUEST_TIMEOUT_MS, within } from './turnScope';

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

describe('within', () => {
  it('sends nothing and keeps no timer once the scope has ended', async () => {
    const { scope, cancel } = newTurnScope('thread-1', 'turn-1');
    cancel();
    const request = jest.fn(() => new Promise(() => undefined));
    await expect(within(request, 'otherwise', scope)).resolves.toBe('otherwise');
    expect(request).not.toHaveBeenCalled();
    expect(jest.getTimerCount()).toBe(0);
  });

  it('gives up when the scope ends, or after 15 s', async () => {
    const { scope, cancel } = newTurnScope('thread-1', 'turn-1');
    const hanging = () => new Promise(() => undefined);
    const slow = within(hanging, 'late', scope);
    await jest.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS);
    await expect(slow).resolves.toBe('late');
    const left = within(hanging, 'left', scope);
    cancel();
    await expect(left).resolves.toBe('left');
    expect(jest.getTimerCount()).toBe(0);
  });

  it('passes the answer or the failure on', async () => {
    const { scope } = newTurnScope('thread-1', 'turn-1');
    await expect(within(async () => 'answer', null, scope)).resolves.toBe('answer');
    await expect(within(() => Promise.reject('failure'), null, scope)).rejects.toBe('failure');
    expect(jest.getTimerCount()).toBe(0);
  });
});
