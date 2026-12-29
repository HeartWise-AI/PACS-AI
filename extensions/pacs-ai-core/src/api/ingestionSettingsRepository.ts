import Api from '../pacsAPIAxios';

/** One of the two values, as the gateway reports it. */
export interface IngestionSettingField {
  /** The saved value; null when none is saved. */
  setting: number | null;
  /** The value in use. */
  effective: number;
  source: 'setting' | 'serverDefault';
  /** What applies without a saved value. */
  serverDefault: number;
  min: number;
  max: number;
  /** Why the value in use is lower than asked; retrieval workers only. */
  limitedBy?: 'backgroundTransfers' | 'examCompleteGateOff';
}

export interface IngestionSettings {
  retrievalWorkers: IngestionSettingField;
  backgroundTransfers: IngestionSettingField;
  /** Only in the answer of a save: values saved lower than asked. */
  clamped?: { retrievalWorkers?: { requested: number; saved: number } };
  /** The latest save: the id of the user and when. Absent before the first. */
  lastChange?: { changedBy: string; changedAt: string };
  /** False while the server's database cannot hold the settings yet. */
  storageReady: boolean;
  appliesWithinSeconds: number;
}

/** null removes the setting: the server's value applies again. */
export interface IngestionSettingsChange {
  retrievalWorkers: number | null;
  backgroundTransfers: number | null;
}

/** What the gateway said about a refused request. */
export interface IngestionSettingsError {
  status?: number;
  errorCode?: string;
  data?: { field?: string; min?: number; max?: number };
}

function call<T>(request: Promise<{ data?: { data?: T } } | undefined>): Promise<T> {
  return request.then(
    // An answer without the data is undefined, for the caller to refuse.
    response => response?.data?.data as T,
    (
      error: {
        response?: {
          status?: number;
          data?: { errorCode?: string; data?: IngestionSettingsError['data'] };
        };
      } | null
    ) => {
      const response = error?.response;
      const refused: IngestionSettingsError = {
        status: response?.status,
        errorCode: response?.data?.errorCode,
        data: response?.data?.data,
      };
      // As the other repositories: what the gateway said, not an Error.
      // eslint-disable-next-line no-throw-literal
      throw refused;
    }
  );
}

const path = '/v1/inference/ingestion/settings';

/** Every method rejects with an IngestionSettingsError. */
const ingestionSettingsRepository = {
  Get: () => call<IngestionSettings>(Api().get(path)),
  Save: (change: IngestionSettingsChange) => call<IngestionSettings>(Api().put(path, change)),
};

export type IngestionSettingsRepository = typeof ingestionSettingsRepository;

export default ingestionSettingsRepository;
