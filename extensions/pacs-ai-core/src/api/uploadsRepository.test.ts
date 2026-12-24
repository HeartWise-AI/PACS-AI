import Api from '../pacsAPIAxios';
import uploadsRepository from './uploadsRepository';

jest.mock('../pacsAPIAxios');

const answer = (get: () => Promise<unknown>) =>
  (Api as unknown as jest.Mock).mockReturnValue({ get });

describe('GetUploadedStudyUIDs', () => {
  it('lists the study UIDs, none on a gateway without uploads', async () => {
    answer(async () => ({ data: { data: [{ studyInstanceUID: '1.2' }, null, {}] } }));
    expect(await uploadsRepository.GetUploadedStudyUIDs()).toEqual(new Set(['1.2']));
    answer(() => Promise.reject({ response: { status: 404 } }));
    expect(await uploadsRepository.GetUploadedStudyUIDs()).toEqual(new Set());
  });

  it('rejects when the gateway cannot tell', async () => {
    answer(() => Promise.reject({ response: { status: 503 } }));
    await expect(uploadsRepository.GetUploadedStudyUIDs()).rejects.toEqual({
      response: { status: 503 },
    });
  });
});
