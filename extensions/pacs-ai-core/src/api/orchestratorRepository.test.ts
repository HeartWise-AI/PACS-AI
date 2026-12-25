import Api from '../pacsAPIAxios';
import orchestratorRepository from './orchestratorRepository';

jest.mock('../pacsAPIAxios');

const post = (failure: unknown) =>
  (Api as unknown as jest.Mock).mockReturnValue({ post: () => Promise.reject(failure) });
const send = () => orchestratorRepository.CreateMessage({ threadId: 't', message: 'Invented' });

describe('CreateMessage failures', () => {
  it('tells a request without any HTTP answer apart', async () => {
    post({ code: 'ERR_NETWORK', message: 'Network Error' });
    await expect(send()).rejects.toEqual({ networkError: true, message: 'Network Error' });
  });

  it('keeps the body of an HTTP error as it is', async () => {
    const data = { status: 500, success: false, message: 'Invented.', errorCode: 'x' };
    post({ message: 'Request failed with status code 500', response: { status: 500, data } });
    await expect(send()).rejects.toBe(data);
  });

  it.each(['<html>504</html>', '', undefined])(
    'gives the HTTP status when there is no JSON body (%s)',
    async data => {
      post({ response: { status: 504, data } });
      await expect(send()).rejects.toEqual({ status: 504 });
    }
  );
});
