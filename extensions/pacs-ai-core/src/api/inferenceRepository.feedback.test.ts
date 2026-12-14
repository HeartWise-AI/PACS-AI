import Api from '../pacsAPIAxios';
import inferenceRepository from './inferenceRepository';

jest.mock('../pacsAPIAxios');

const scope = { modelId: 'model-1.0', executionId: 'exec-1' };
const read = () => inferenceRepository.GetModelFeedbackByModelID(scope);
const get = jest.fn();

beforeEach(() => {
  jest.mocked(Api).mockReturnValue({ get } as never);
});

test('a missing feedback record allows the first vote on this execution', async () => {
  const data = { success: false, errorCode: 'MISSING_RECORD', message: 'Model feedback not found.' };
  get.mockRejectedValueOnce({ response: { status: 404, data } });

  await expect(read()).resolves.toMatchObject({ success: true, data: null });
  expect(get).toHaveBeenCalledWith('/v1/inference/model/model-1.0/feedback', {
    params: { executionId: 'exec-1' },
  });
});

test.each([
  [404, undefined],
  [404, 'MODEL_NOT_FOUND'],
  [401, 'UNAUTHORIZED_ACCESS'],
  [503, 'MISSING_RECORD'],
])('a failed lookup (%s, %s) must not be treated as an empty vote', async (status, errorCode) => {
  const data = { success: false, errorCode };
  get.mockRejectedValueOnce({ response: { status, data } });

  await expect(read()).rejects.toEqual(data);
});
