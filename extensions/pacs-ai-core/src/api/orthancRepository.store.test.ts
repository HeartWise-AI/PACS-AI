import Api from '../pacsAPIAxios';
import orthancRepository from './orthancRepository';

jest.mock('../pacsAPIAxios');

const target = {
  studyInstanceUID: '2.25.2',
  runId: 'run-2',
  executionId: 'exec-3',
  modalityID: 'QA STORE',
};
const post = jest.fn();

beforeEach(() => {
  post.mockReset();
  jest.mocked(Api).mockReturnValue({ post } as never);
});

test('sends only the registered run and execution to the selected PACS', async () => {
  post.mockResolvedValue({ status: 201, data: { success: true } });
  await orthancRepository.StoreStudyCustomSeries(target);
  expect(post).toHaveBeenCalledTimes(1);
  const [url, body] = post.mock.calls[0];
  expect(url).toBe('/v1/orthanc/modality/QA%20STORE/study/2.25.2/series/store');
  expect(Array.from(body.entries())).toEqual([['executionID', 'run-2:exec-3']]);
});

test('does not retry a duplicate report as a file', async () => {
  const error = { errorCode: 'DUPLICATE_RECORD' };
  post.mockRejectedValue({ response: { status: 409, data: error } });
  await expect(orthancRepository.StoreStudyCustomSeries(target)).rejects.toEqual(error);
  expect(post).toHaveBeenCalledTimes(1);
});

test.each([{ runId: '' }, { executionId: ' ' }, { executionId: 'a:b' }])(
  'rejects incomplete or ambiguous execution references before the request',
  async invalid => {
    await expect(
      orthancRepository.StoreStudyCustomSeries({ ...target, ...invalid })
    ).rejects.toThrow();
    expect(post).not.toHaveBeenCalled();
  }
);

test.each([
  { status: 200, data: '<html>Login</html>' },
  { status: 201, data: { success: false } },
  { status: 202, data: { success: true } },
])('requires an explicit creation acknowledgement', async response => {
  post.mockResolvedValue(response);
  await expect(orthancRepository.StoreStudyCustomSeries(target)).rejects.toThrow();
});
