import Api from '../pacsAPIAxios';
import ingestionSettingsRepository from './ingestionSettingsRepository';

jest.mock('../pacsAPIAxios');

const mockedApi = Api as jest.MockedFunction<typeof Api>;

describe('ingestion settings repository', () => {
  const get = jest.fn();
  const put = jest.fn();
  const settings = {
    retrievalWorkers: { setting: null, effective: 2, source: 'serverDefault', serverDefault: 2 },
    backgroundTransfers: { setting: 2, effective: 2, source: 'setting', serverDefault: 3 },
    storageReady: true,
    appliesWithinSeconds: 30,
  };

  beforeEach(() => {
    jest.clearAllMocks();
    mockedApi.mockReturnValue({ get, put } as never);
  });

  test('reads the settings under the ingestion routes and returns the data of the answer', async () => {
    get.mockResolvedValue({ data: { success: true, data: settings } });

    await expect(ingestionSettingsRepository.Get()).resolves.toEqual(settings);
    expect(get).toHaveBeenCalledTimes(1);
    expect(get).toHaveBeenCalledWith('/v1/inference/ingestion/settings');
    expect(put).not.toHaveBeenCalled();
  });

  test('saves both values, null included, with one PUT', async () => {
    put.mockResolvedValue({ data: { success: true, data: settings } });
    const change = { retrievalWorkers: null, backgroundTransfers: 2 };

    await expect(ingestionSettingsRepository.Save(change)).resolves.toEqual(settings);
    expect(put).toHaveBeenCalledTimes(1);
    expect(put).toHaveBeenCalledWith('/v1/inference/ingestion/settings', change);
    expect(get).not.toHaveBeenCalled();
  });

  test.each([[{}], [{ data: undefined }], [{ data: {} }], [undefined]])(
    'returns undefined, not an error, for an answer without data: %j',
    async response => {
      get.mockResolvedValue(response);
      await expect(ingestionSettingsRepository.Get()).resolves.toBeUndefined();
    }
  );

  test('rejects with the status, the code and the data the gateway gave', async () => {
    put.mockRejectedValue({
      response: {
        status: 422,
        data: {
          success: false,
          message: 'backgroundTransfers must be a whole number from 1 to 3.',
          errorCode: 'INGESTION_SETTINGS_INVALID',
          data: { field: 'backgroundTransfers', min: 1, max: 3 },
        },
      },
    });

    await expect(
      ingestionSettingsRepository.Save({ retrievalWorkers: 2, backgroundTransfers: 9 })
    ).rejects.toEqual({
      status: 422,
      errorCode: 'INGESTION_SETTINGS_INVALID',
      data: { field: 'backgroundTransfers', min: 1, max: 3 },
    });
  });

  test('rejects with the status alone when the answer has no body', async () => {
    get.mockRejectedValue({ response: { status: 403 } });
    await expect(ingestionSettingsRepository.Get()).rejects.toEqual({
      status: 403,
      errorCode: undefined,
      data: undefined,
    });
  });

  test.each([[new Error('Network Error')], [null], [undefined]])(
    'rejects with an empty refusal when no answer came: %p',
    async failure => {
      get.mockRejectedValue(failure);
      await expect(ingestionSettingsRepository.Get()).rejects.toEqual({
        status: undefined,
        errorCode: undefined,
        data: undefined,
      });
    }
  );
});
