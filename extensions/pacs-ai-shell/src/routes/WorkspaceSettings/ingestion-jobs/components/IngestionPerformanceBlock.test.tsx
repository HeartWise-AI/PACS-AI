import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { fireEvent } from '@testing-library/react';
import type {
  IngestionSettings,
  IngestionSettingsRepository,
} from '@pacs-ai/extension-core/src/api/ingestionSettingsRepository';
import locales from '@pacs-ai/extension-core/src/locales';
import { AlertContext } from '../../../../alerts';
import IngestionPerformanceBlock, { parseSettingInput } from './IngestionPerformanceBlock';
import IngestionJobsSection from '../../sections/IngestionJobsSection';

/* eslint-disable react/prop-types -- minimal stand-ins for the UI kit */
jest.mock('@pacs-ai/ui', () => {
  const React = jest.requireActual('react');
  return {
    Button: ({ children, ...props }) => React.createElement('button', props, children),
  };
});
jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options: Record<string, unknown> = {}) =>
      key.replace(/\{\{(\w+)\}\}/g, (_match, name) => String(options[name] ?? '')),
    i18n: { language: 'en-US' },
  }),
}));
jest.mock('@pacs-ai/extension-core/src/api/ingestionSettingsRepository', () => ({
  __esModule: true,
  default: { Get: jest.fn(), Save: jest.fn() },
}));
jest.mock('../../ingestion-jobs/components/IngestionJobsTable', () => () => null);
jest.mock('../../ingestion-jobs/components/AddEditIngestionJobModal', () => () => null);
jest.mock('../../ingestion-jobs/components/RemoveIngestionJobModal', () => () => null);
jest.mock('../../ingestion-jobs/components/UpgradeIngestionJobModal', () => () => null);
jest.mock('../../../../assets/pacs/icons/refresh.png', () => 'refresh.png', { virtual: true });

const field = (
  setting: number | null,
  effective: number,
  serverDefault: number,
  limitedBy?: string,
  max = 8
) => ({
  setting,
  effective,
  source: setting === null ? 'serverDefault' : 'setting',
  serverDefault,
  min: 1,
  max,
  ...(limitedBy ? { limitedBy } : {}),
});
/** Background transfers: at most 3, Orthanc's 4 jobs less the viewer's. */
const transfers = (setting: number | null, effective: number, serverDefault = 3) =>
  field(setting, effective, serverDefault, undefined, 3);

const settings = (overrides: Partial<IngestionSettings> = {}): IngestionSettings =>
  ({
    retrievalWorkers: field(null, 2, 2),
    backgroundTransfers: transfers(null, 3),
    storageReady: true,
    appliesWithinSeconds: 30,
    ...overrides,
  }) as IngestionSettings;

function makeRepository(initial = settings()): jest.Mocked<IngestionSettingsRepository> {
  return {
    Get: jest.fn().mockResolvedValue(initial),
    Save: jest.fn().mockResolvedValue(initial),
  } as unknown as jest.Mocked<IngestionSettingsRepository>;
}

describe('IngestionPerformanceBlock', () => {
  let container: HTMLDivElement;
  let root: Root;
  let showAlert: jest.Mock;

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    showAlert = jest.fn();
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    (window as unknown as { config?: unknown }).config = undefined;
  });

  async function render(repository: IngestionSettingsRepository, canManage = true) {
    await act(async () => {
      root.render(
        <AlertContext.Provider value={showAlert}>
          <IngestionPerformanceBlock
            canManage={canManage}
            repository={repository}
          />
        </AlertContext.Provider>
      );
    });
  }

  const input = (name: string) =>
    document.querySelector(`[data-testid="ingestion-performance-${name}"]`) as HTMLInputElement;
  const inUse = (name: string) =>
    document.querySelector(`[data-testid="ingestion-performance-${name}-in-use"]`)?.textContent;
  const saveButton = () =>
    document.querySelector('[data-testid="ingestion-performance-save"]') as HTMLButtonElement;
  const type = (name: string, value: string) =>
    act(async () => fireEvent.change(input(name), { target: { value } }));
  const submit = () => act(async () => fireEvent.submit(document.querySelector('form')!));

  it('shows nothing and asks nothing without the permission', async () => {
    const repository = makeRepository();
    await render(repository, false);
    expect(container.textContent).toBe('');
    expect(repository.Get).not.toHaveBeenCalled();
  });

  it.each([403, 404])('shows nothing when the gateway answers %d', async status => {
    const repository = makeRepository();
    repository.Get.mockRejectedValue({ status, errorCode: 'SITE_SETTINGS_TENANT_ONLY' });
    await render(repository);
    expect(container.textContent).toBe('');
  });

  it('shows nothing when the answer is not the settings', async () => {
    const repository = makeRepository();
    repository.Get.mockResolvedValue({} as IngestionSettings);
    await render(repository);
    expect(container.textContent).toBe('');
  });

  it('offers to try again when the settings cannot be loaded', async () => {
    const repository = makeRepository();
    repository.Get.mockRejectedValueOnce({
      status: 503,
      errorCode: 'INGESTION_SETTINGS_UNAVAILABLE',
    });
    await render(repository);
    expect(container.textContent).toContain('The ingestion settings could not be loaded.');
    expect(input('retrievalWorkers')).toBeNull();
    const retry = [...document.querySelectorAll('button')].find(
      item => item.textContent === 'Try again'
    )!;
    await act(async () => fireEvent.click(retry));
    expect(repository.Get).toHaveBeenCalledTimes(2);
    expect(input('retrievalWorkers')).not.toBeNull();
  });

  it('shows the range, the value in use and that it is the server default', async () => {
    await render(makeRepository());
    expect(container.textContent).toContain('Ingestion performance');
    expect(container.textContent).toContain('Exams retrieved at once (1 to 8)');
    expect(container.textContent).toContain('Transfers from the PACS at once (1 to 3)');
    expect(container.textContent).toContain('kept for an exam opened in the viewer');
    expect(container.textContent).toContain('within 30 seconds');
    expect(input('retrievalWorkers').value).toBe('');
    expect(input('retrievalWorkers').placeholder).toBe('Server default (2)');
    expect(input('backgroundTransfers').placeholder).toBe('Server default (3)');
    expect(inUse('retrievalWorkers')).toBe('In use 2 (server default)');
    expect(inUse('backgroundTransfers')).toBe('In use 3 (server default)');
    expect(document.querySelector('[data-testid="ingestion-performance-last-change"]')).toBeNull();
    expect(saveButton().disabled).toBe(true);
  });

  it('shows a saved setting, what limits it, and who changed it last and when', async () => {
    await render(
      makeRepository(
        settings({
          retrievalWorkers: field(6, 2, 2, 'backgroundTransfers') as never,
          backgroundTransfers: transfers(2, 2) as never,
          lastChange: { changedBy: 'user-0042', changedAt: '2026-12-29T15:04:00Z' },
        })
      )
    );
    expect(input('retrievalWorkers').value).toBe('6');
    expect(input('backgroundTransfers').value).toBe('2');
    expect(inUse('retrievalWorkers')).toBe(
      'In use 2 (saved setting) Limited to the transfers at once.'
    );
    expect(inUse('backgroundTransfers')).toBe('In use 2 (saved setting)');
    const last = document.querySelector('[data-testid="ingestion-performance-last-change"]');
    expect(last?.textContent).toMatch(/^Last changed .*2026.* by user-0042$/);
    // Under the fields and the Save button.
    expect(
      saveButton().compareDocumentPosition(last!) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
  });

  it('shows the date alone when the change names no user', async () => {
    await render(
      makeRepository(settings({ lastChange: { changedBy: '', changedAt: '2026-12-29T15:04:00Z' } }))
    );
    const last = document.querySelector('[data-testid="ingestion-performance-last-change"]');
    expect(last?.textContent).toMatch(/^Last changed .*2026/);
    expect(last?.textContent).not.toContain(' by ');
  });

  it('says exams are retrieved one at a time while the completeness check is off', async () => {
    await render(
      makeRepository(settings({ retrievalWorkers: field(3, 1, 2, 'examCompleteGateOff') as never }))
    );
    expect(inUse('retrievalWorkers')).toContain('In use 1 (saved setting)');
    expect(inUse('retrievalWorkers')).toContain('one at a time');
  });

  it('saves both values and shows what the gateway answered', async () => {
    const repository = makeRepository();
    repository.Save.mockResolvedValue(
      settings({
        retrievalWorkers: field(2, 2, 2) as never,
        backgroundTransfers: transfers(2, 2) as never,
        lastChange: { changedBy: 'user-0042', changedAt: '2026-12-29T15:04:00Z' },
      })
    );
    await render(repository);
    await type('retrievalWorkers', '2');
    await type('backgroundTransfers', ' 2 ');
    expect(saveButton().disabled).toBe(false);
    await submit();
    expect(repository.Save).toHaveBeenCalledWith({ retrievalWorkers: 2, backgroundTransfers: 2 });
    expect(showAlert).toHaveBeenCalledWith('Ingestion settings saved.', 'success');
    expect(inUse('retrievalWorkers')).toBe('In use 2 (saved setting)');
    expect(input('backgroundTransfers').value).toBe('2');
    expect(container.textContent).toContain('by user-0042');
    expect(saveButton().disabled).toBe(true);
  });

  it('sends null for an emptied field: the server default applies again', async () => {
    const repository = makeRepository(
      settings({
        retrievalWorkers: field(4, 3, 2) as never,
        backgroundTransfers: transfers(3, 3) as never,
      })
    );
    repository.Save.mockResolvedValue(settings({ backgroundTransfers: transfers(3, 3) as never }));
    await render(repository);
    await type('retrievalWorkers', '');
    await submit();
    expect(repository.Save).toHaveBeenCalledWith({
      retrievalWorkers: null,
      backgroundTransfers: 3,
    });
    expect(inUse('retrievalWorkers')).toBe('In use 2 (server default)');
  });

  it('tells the administrator when the exams at once were lowered to the transfers', async () => {
    const repository = makeRepository();
    repository.Save.mockResolvedValue(
      settings({
        retrievalWorkers: field(3, 3, 2) as never,
        clamped: { retrievalWorkers: { requested: 6, saved: 3 } },
      })
    );
    await render(repository);
    await type('retrievalWorkers', '6');
    await submit();
    expect(showAlert).toHaveBeenCalledWith(
      'Ingestion settings saved. Exams retrieved at once was lowered from 6 to 3, the number of transfers at once.',
      'success'
    );
    expect(input('retrievalWorkers').value).toBe('3');
  });

  // 4 and above: Orthanc runs 4 jobs at once and one is the viewer's.
  it.each(['0', '4', '8', '2.5', '-1', 'abc', '1e1'])(
    'does not send %s background transfers',
    async value => {
      const repository = makeRepository();
      await render(repository);
      await type('backgroundTransfers', value);
      expect(saveButton().disabled).toBe(true);
      expect(
        document.querySelector('[data-testid="ingestion-performance-backgroundTransfers-error"]')
          ?.textContent
      ).toBe('Enter a whole number from 1 to 3, or leave the field empty.');
      expect(input('backgroundTransfers').getAttribute('aria-invalid')).toBe('true');
      await submit();
      expect(repository.Save).not.toHaveBeenCalled();
    }
  );

  it.each([
    ['8', true],
    ['9', false],
    ['0', false],
  ])('exams at once: %s is accepted: %s', async (value, accepted) => {
    const repository = makeRepository();
    await render(repository);
    await type('retrievalWorkers', value);
    expect(saveButton().disabled).toBe(!accepted);
    expect(
      document.querySelector('[data-testid="ingestion-performance-retrievalWorkers-error"]')
        ?.textContent
    ).toBe(accepted ? undefined : 'Enter a whole number from 1 to 8, or leave the field empty.');
  });

  it('names the range the gateway gave when it refuses a value', async () => {
    const repository = makeRepository();
    repository.Save.mockRejectedValue({
      errorCode: 'INGESTION_SETTINGS_INVALID',
      data: { field: 'backgroundTransfers', min: 1, max: 3 },
    });
    await render(repository);
    await type('backgroundTransfers', '3');
    await submit();
    expect(showAlert).toHaveBeenCalledWith(
      'Enter a whole number from 1 to 3, or leave the field empty.',
      'error'
    );
    expect(input('backgroundTransfers').getAttribute('aria-invalid')).toBe('true');
  });

  it.each([
    [
      {
        errorCode: 'INGESTION_SETTINGS_INVALID',
        data: { field: 'retrievalWorkers', min: 1, max: 8 },
      },
      'Enter a whole number from 1 to 8, or leave the field empty.',
    ],
    [
      { errorCode: 'INGESTION_SETTINGS_UNAVAILABLE' },
      'The ingestion settings could not be saved. Try again in a moment.',
    ],
    [
      { errorCode: 'SITE_SETTINGS_TENANT_ONLY' },
      'Your role does not allow changing these settings.',
    ],
    [{ errorCode: 'FORBIDDEN_ACCESS' }, 'Your role does not allow changing these settings.'],
    [{ errorCode: 'SERVER_ERROR' }, 'The ingestion settings could not be saved.'],
    [undefined, 'The ingestion settings could not be saved.'],
  ])('says why a save was refused: %j', async (error, message) => {
    const repository = makeRepository();
    repository.Save.mockRejectedValue(error);
    await render(repository);
    await type('retrievalWorkers', '3');
    await submit();
    expect(showAlert).toHaveBeenCalledWith(message, 'error');
    // What was typed stays, to be corrected, and can be sent again.
    expect(input('retrievalWorkers').value).toBe('3');
    expect(inUse('retrievalWorkers')).toBe('In use 2 (server default)');
    if (error?.errorCode === 'INGESTION_SETTINGS_INVALID') {
      expect(input('retrievalWorkers').getAttribute('aria-invalid')).toBe('true');
      await type('retrievalWorkers', '2');
      expect(input('retrievalWorkers').getAttribute('aria-invalid')).toBe('false');
    } else {
      expect(saveButton().disabled).toBe(false);
    }
  });

  it('does not save twice while a save is under way', async () => {
    const repository = makeRepository();
    let finish: (value: IngestionSettings) => void = () => undefined;
    repository.Save.mockReturnValue(new Promise<IngestionSettings>(resolve => (finish = resolve)));
    await render(repository);
    await type('retrievalWorkers', '3');
    await submit();
    expect(saveButton().textContent).toBe('Saving…');
    expect(saveButton().disabled).toBe(true);
    expect(input('retrievalWorkers').disabled).toBe(true);
    await submit();
    expect(repository.Save).toHaveBeenCalledTimes(1);
    await act(async () => finish(settings({ retrievalWorkers: field(3, 3, 2) as never })));
    expect(saveButton().textContent).toBe('Save');
  });

  it('cannot save while the server database is not updated', async () => {
    const repository = makeRepository(settings({ storageReady: false }));
    await render(repository);
    expect(
      document.querySelector('[data-testid="ingestion-performance-not-ready"]')?.textContent
    ).toBe("The server's database must be updated before these settings can be saved.");
    expect(input('retrievalWorkers').disabled).toBe(true);
    expect(inUse('backgroundTransfers')).toBe('In use 3 (server default)');
    await submit();
    expect(repository.Save).not.toHaveBeenCalled();
  });

  describe('in the Ingestion Jobs section', () => {
    const ingestion = {
      jobs: [],
      ingestionJobUpgradeTargets: new Map(),
      ingestionJobsCsvInputRef: { current: null },
    };
    const section = (canManageProcessing: boolean) =>
      act(async () => {
        root.render(
          <AlertContext.Provider value={showAlert}>
            <IngestionJobsSection
              ingestion={ingestion as never}
              dicomModalities={[]}
              availableModels={[]}
              canManageProcessing={canManageProcessing}
            />
          </AlertContext.Provider>
        );
      });
    const shared = jest.requireMock('@pacs-ai/extension-core/src/api/ingestionSettingsRepository')
      .default as { Get: jest.Mock; Save: jest.Mock };

    beforeEach(() => {
      shared.Get.mockReset().mockResolvedValue(settings());
    });

    it('is absent while the configuration switch is off', async () => {
      await section(true);
      expect(document.querySelector('[data-testid="ingestion-performance"]')).toBeNull();
      expect(shared.Get).not.toHaveBeenCalled();
    });

    it('is shown with the switch on and the permission', async () => {
      (window as unknown as { config?: unknown }).config = { ingestionSettings: { enabled: true } };
      await section(true);
      expect(document.querySelector('[data-testid="ingestion-performance"]')).not.toBeNull();
      expect(shared.Get).toHaveBeenCalledTimes(1);
    });

    it('is absent with the switch on and without the permission', async () => {
      (window as unknown as { config?: unknown }).config = { ingestionSettings: { enabled: true } };
      await section(false);
      expect(document.querySelector('[data-testid="ingestion-performance"]')).toBeNull();
      expect(shared.Get).not.toHaveBeenCalled();
    });
  });
});

describe('parseSettingInput', () => {
  const range = { min: 1, max: 8 };
  it.each([
    ['', { value: null, valid: true }],
    ['  ', { value: null, valid: true }],
    ['1', { value: 1, valid: true }],
    [' 8 ', { value: 8, valid: true }],
    ['0', { value: 0, valid: false }],
    ['9', { value: 9, valid: false }],
    ['2.0', { value: null, valid: false }],
    ['+2', { value: null, valid: false }],
    ['two', { value: null, valid: false }],
  ])('%j', (text, expected) => {
    expect(parseSettingInput(text, range)).toEqual(expected);
  });
});

describe('IngestionSettings strings', () => {
  const english = locales['en-US'].IngestionSettings as Record<string, string>;
  const french = locales.fr.IngestionSettings as Record<string, string>;
  const names = (text: string) => (text.match(/\{\{\w+\}\}/g) ?? []).sort();

  it('has every string in French and in English, with the same values to fill', () => {
    expect(Object.keys(french).sort()).toEqual(Object.keys(english).sort());
    for (const [key, text] of Object.entries(english)) {
      expect(text).toBe(key);
      expect(french[key]).toBeTruthy();
      expect(names(french[key])).toEqual(names(key));
    }
    expect(french['Ingestion performance']).toBe('Performance de l’ingestion');
  });

  it('has a translation for every string the block shows', () => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const source: string = require('fs').readFileSync(
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      require('path').resolve(__dirname, 'IngestionPerformanceBlock.tsx'),
      'utf-8'
    );
    const used = [...source.matchAll(/\bt\(\s*(['"])((?:\\.|(?!\1).)+)\1/g)].map(match =>
      match[2].replace(/\\'/g, "'")
    );
    expect(used.length).toBeGreaterThan(15);
    for (const key of used) {
      expect(english).toHaveProperty([key]);
    }
    expect(Object.keys(english).sort()).toEqual([...new Set(used)].sort());
  });

  it('keeps colons out of the keys: i18next would read one as a namespace', () => {
    for (const key of Object.keys(english)) {
      expect(key).not.toContain(':');
    }
  });
});
