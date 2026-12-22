import { loadCurrentUser } from './currentUserLoad';
import { storeSession } from './pageSession';
import { checkSessionOnServer } from './sessionCheck';

jest.mock('../api/userRepository', () => ({ __esModule: true, default: {} }));
jest.mock('./currentUserLoad', () => ({ loadCurrentUser: jest.fn() }));

/** Not in the installed jest types. */
const timers = jest as unknown as { advanceTimersByTimeAsync: (ms: number) => Promise<void> };

test('a check that fails unexpectedly does not keep the later ones from running', async () => {
  jest.useFakeTimers();
  const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  const load = (loadCurrentUser as jest.Mock).mockRejectedValueOnce(new Error('unexpected'));
  load.mockResolvedValue({ outcome: 'loaded' });
  storeSession('synthetic-token');

  checkSessionOnServer();
  checkSessionOnServer();
  await timers.advanceTimersByTimeAsync(9_999);
  expect(load).toHaveBeenCalledTimes(1);
  // The one asked for meanwhile.
  await timers.advanceTimersByTimeAsync(1);
  expect(load).toHaveBeenCalledTimes(2);
  expect(warn).toHaveBeenCalledTimes(1);

  await timers.advanceTimersByTimeAsync(10_000);
  warn.mockRestore();
  jest.useRealTimers();
  localStorage.clear();
});
