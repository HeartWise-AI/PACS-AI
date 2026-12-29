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

// The Save button is the real Button of @pacs-ai/ui, loaded from its own
// file: a stand-in would accept props the real one drops. (The index of the
// kit pulls in all of @ohif/ui-next, which jest cannot load; the Button needs
// only its tooltip parts, replaced here as in the Button's own test.)
jest.mock('@ohif/ui-next', () => ({
  Tooltip: ({ children }) => children,
  TooltipTrigger: ({ children }) => children,
  TooltipContent: ({ children }) => children,
}));
jest.mock('@pacs-ai/theme', () => ({ primaryGradient: 'rgb(200, 244, 105)' }));
jest.mock('@pacs-ai/ui', () => ({
  Button: jest.requireActual('../../../../../../pacs-ai-ui/src/components/Button/Button').default,
}));
// The strings come from the English file of the namespace the block asks for:
// another namespace, or a key the file lacks, shows as "[no … text]".
jest.mock('react-i18next', () => ({
  useTranslation: (namespace: string) => ({
    t: (key: string, options: Record<string, unknown> = {}) => {
      const texts = jest.requireActual('@pacs-ai/extension-core/src/locales').default['en-US'];
      const text: string | undefined = texts[namespace]?.[key];
      return (text ?? `[no ${namespace} text] ${key}`).replace(/\{\{(\w+)\}\}/g, (_match, name) =>
        String(options[name] ?? '')
      );
    },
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

  async function render(repository: IngestionSettingsRepository, canManage = true, active = true) {
    await act(async () => {
      root.render(
        <AlertContext.Provider value={showAlert}>
          <IngestionPerformanceBlock
            canManage={canManage}
            active={active}
            repository={repository}
          />
        </AlertContext.Provider>
      );
    });
  }
  /** An answer the test gives when it chooses. */
  function later<T>() {
    let resolve: (value: T) => void = () => undefined;
    let reject: (reason: unknown) => void = () => undefined;
    const promise = new Promise<T>((yes, no) => {
      resolve = yes;
      reject = no;
    });
    return {
      promise,
      resolve: (value: T) => act(async () => resolve(value)),
      reject: (reason: unknown) => act(async () => reject(reason)),
    };
  }

  const input = (name: string) =>
    document.querySelector(`[data-testid="ingestion-performance-${name}"]`) as HTMLInputElement;
  const inUse = (name: string) =>
    document.querySelector(`[data-testid="ingestion-performance-${name}-in-use"]`)?.textContent;
  // data-cy is the attribute the real Button writes (its dataCY prop).
  const saveButton = () =>
    document.querySelector('[data-cy="ingestion-performance-save"]') as HTMLButtonElement;
  const clickSave = () => act(async () => fireEvent.click(saveButton()));
  const errorOf = (name: string) =>
    document.querySelector(`[data-testid="ingestion-performance-${name}-error"]`);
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
    const answer = later<IngestionSettings>();
    repository.Get.mockReturnValue(answer.promise);
    await render(repository);
    // Nothing before the answer: no heading that appears and goes.
    expect(container.textContent).toBe('');
    await answer.reject({ status, errorCode: 'SITE_SETTINGS_TENANT_ONLY' });
    expect(container.textContent).toBe('');
  });

  it('draws nothing before the first answer, then the block', async () => {
    const repository = makeRepository();
    const answer = later<IngestionSettings>();
    repository.Get.mockReturnValue(answer.promise);
    await render(repository);
    expect(container.innerHTML).toBe('');
    await answer.resolve(settings());
    expect(container.textContent).toContain('Ingestion performance');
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
    expect(document.querySelector('[role="alert"]')?.textContent).toContain(
      'The ingestion settings could not be loaded.'
    );
    expect(input('retrievalWorkers')).toBeNull();
    const retry = [...document.querySelectorAll('button')].find(
      item => item.textContent === 'Try again'
    )!;
    const second = later<IngestionSettings>();
    repository.Get.mockReturnValue(second.promise);
    await act(async () => fireEvent.click(retry));
    expect(repository.Get).toHaveBeenCalledTimes(2);
    // The user saw the block: it says it is loading, to assistive technology too.
    expect(document.querySelector('[role="status"]')?.textContent).toBe('Loading…');
    await second.resolve(settings());
    expect(document.querySelector('[role="status"]')).toBeNull();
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
    await clickSave();
    expect(repository.Save).toHaveBeenCalledTimes(1);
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
      expect(errorOf('backgroundTransfers')?.textContent).toBe(
        'Enter a whole number from 1 to 3, or leave the field empty.'
      );
      expect(input('backgroundTransfers').getAttribute('aria-invalid')).toBe('true');
      await submit();
      await clickSave();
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
    expect(errorOf('retrievalWorkers')?.textContent).toBe(
      accepted ? undefined : 'Enter a whole number from 1 to 8, or leave the field empty.'
    );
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
    // A 403 with a code this viewer does not know, or with none.
    [{ status: 403 }, 'Your role does not allow changing these settings.'],
    [
      { status: 403, errorCode: 'ACCESS_SUSPENDED' },
      'Your role does not allow changing these settings.',
    ],
    // Refused as invalid without naming one of the two fields.
    [{ errorCode: 'INGESTION_SETTINGS_INVALID' }, 'The ingestion settings could not be saved.'],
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
    if ((error as { data?: { field?: string } } | undefined)?.data?.field === 'retrievalWorkers') {
      expect(input('retrievalWorkers').getAttribute('aria-invalid')).toBe('true');
      // The value the gateway refused is not offered for saving again.
      expect(saveButton().disabled).toBe(true);
      await submit();
      expect(repository.Save).toHaveBeenCalledTimes(1);
      await type('retrievalWorkers', '4');
      expect(input('retrievalWorkers').getAttribute('aria-invalid')).toBe('false');
      expect(saveButton().disabled).toBe(false);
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

  // --- review of 2026-12-29 ---

  describe('the Save button (review blocker 1)', () => {
    it('is the real Button, with its look, and submits the form when clicked', async () => {
      const repository = makeRepository();
      await render(repository);
      await type('retrievalWorkers', '3');
      const button = saveButton();
      expect(button).not.toBeNull();
      expect(button.tagName).toBe('BUTTON');
      // No attribute the real Button would drop is relied on.
      expect(document.querySelector('[data-testid="ingestion-performance-save"]')).toBeNull();
      // "type" is the Button's look: "submit" names none and loses these.
      expect(button.className).toContain('font-medium');
      expect(button.className).toContain('text-black');
      // In a form, a button without a type attribute submits it.
      expect(button.getAttribute('type')).toBeNull();
      expect(button.form).toBe(document.querySelector('form'));
      await clickSave();
      expect(repository.Save).toHaveBeenCalledTimes(1);
    });

    it('does nothing when clicked while there is nothing to save', async () => {
      const repository = makeRepository();
      await render(repository);
      expect(saveButton().disabled).toBe(true);
      await clickSave();
      expect(repository.Save).not.toHaveBeenCalled();
    });
  });

  describe('answers that come late or out of order (review blocker 2)', () => {
    it('sends one request for two submits in the same tick', async () => {
      const repository = makeRepository();
      const answer = later<IngestionSettings>();
      repository.Save.mockImplementation(() => {
        if (repository.Save.mock.calls.length === 1) {
          // A second submit before React has drawn "Saving…".
          fireEvent.submit(document.querySelector('form')!);
        }
        return answer.promise;
      });
      await render(repository);
      await type('retrievalWorkers', '3');
      await submit();
      expect(repository.Save).toHaveBeenCalledTimes(1);
      await answer.resolve(settings({ retrievalWorkers: field(3, 3, 2) as never }));
      expect(showAlert).toHaveBeenCalledTimes(1);
      // And the next change can be saved.
      await type('retrievalWorkers', '4');
      await clickSave();
      expect(repository.Save).toHaveBeenCalledTimes(2);
    });

    it('ignores the answer of an older read that comes after a save', async () => {
      const repository = makeRepository();
      await render(repository);
      // The tab is left and opened again: the values are read again, slowly.
      const slow = later<IngestionSettings>();
      repository.Get.mockReturnValue(slow.promise);
      await render(repository, true, false);
      await render(repository, true, true);
      expect(repository.Get).toHaveBeenCalledTimes(2);
      repository.Save.mockResolvedValue(settings({ retrievalWorkers: field(5, 3, 2) as never }));
      await type('retrievalWorkers', '5');
      await clickSave();
      expect(input('retrievalWorkers').value).toBe('5');
      // The read started before the save answers with the values of before it.
      await slow.resolve(settings());
      expect(input('retrievalWorkers').value).toBe('5');
      expect(inUse('retrievalWorkers')).toBe('In use 3 (saved setting)');
    });

    it('ignores the failure of an older read that comes after a save', async () => {
      const repository = makeRepository();
      await render(repository);
      const slow = later<IngestionSettings>();
      repository.Get.mockReturnValue(slow.promise);
      await render(repository, true, false);
      await render(repository, true, true);
      repository.Save.mockResolvedValue(settings({ retrievalWorkers: field(5, 3, 2) as never }));
      await type('retrievalWorkers', '5');
      await clickSave();
      await slow.reject({ status: 403 });
      expect(input('retrievalWorkers').value).toBe('5');
    });

    it.each(['answer', 'failure'])(
      'shows the newer of two reads when the %s of the older comes last',
      async how => {
        const repository = makeRepository();
        const first = later<IngestionSettings>();
        const second = later<IngestionSettings>();
        repository.Get.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
        await render(repository);
        // The permission goes and comes back while the first read is under way.
        await render(repository, false);
        await render(repository, true);
        expect(repository.Get).toHaveBeenCalledTimes(2);
        await second.resolve(settings({ retrievalWorkers: field(4, 3, 2) as never }));
        expect(input('retrievalWorkers').value).toBe('4');
        // The first read is still unanswered: its answer, or its failure, comes now.
        if (how === 'answer') {
          await first.resolve(settings({ retrievalWorkers: field(7, 3, 2) as never }));
        } else {
          await first.reject({ status: 403 });
        }
        expect(input('retrievalWorkers')).not.toBeNull();
        expect(input('retrievalWorkers').value).toBe('4');
      }
    );

    it('drops a read still under way when the permission goes', async () => {
      const repository = makeRepository();
      const answer = later<IngestionSettings>();
      repository.Get.mockReturnValue(answer.promise);
      await render(repository);
      await render(repository, false);
      await answer.resolve(settings());
      expect(container.innerHTML).toBe('');
    });

    it('drops a save still under way when the permission goes, and keeps nothing', async () => {
      const repository = makeRepository(settings({ retrievalWorkers: field(6, 3, 2) as never }));
      const answer = later<IngestionSettings>();
      repository.Save.mockReturnValue(answer.promise);
      await render(repository);
      await type('retrievalWorkers', '3');
      await clickSave();
      await render(repository, false);
      expect(container.innerHTML).toBe('');
      await answer.resolve(settings({ retrievalWorkers: field(3, 3, 2) as never }));
      expect(showAlert).not.toHaveBeenCalled();
      expect(container.innerHTML).toBe('');

      // The permission comes back: nothing read before is shown, the values
      // are asked again, and the form is not left "saving".
      const again = later<IngestionSettings>();
      repository.Get.mockReturnValue(again.promise);
      await render(repository, true);
      expect(container.innerHTML).toBe('');
      expect(repository.Get).toHaveBeenCalledTimes(2);
      await again.resolve(settings({ retrievalWorkers: field(3, 3, 2) as never }));
      expect(input('retrievalWorkers').value).toBe('3');
      expect(input('retrievalWorkers').disabled).toBe(false);
      expect(saveButton().textContent).toBe('Save');
    });

    it.each(['answer', 'refusal'])(
      'says nothing about the %s of a save after it is closed',
      async how => {
        const repository = makeRepository();
        const answer = later<IngestionSettings>();
        repository.Save.mockReturnValue(answer.promise);
        await render(repository);
        await type('retrievalWorkers', '3');
        await clickSave();
        act(() => root.unmount());
        if (how === 'answer') {
          await answer.resolve(settings());
        } else {
          await answer.reject({ errorCode: 'SERVER_ERROR' });
        }
        expect(showAlert).not.toHaveBeenCalled();
        root = createRoot(container);
      }
    );
  });

  describe('a value the gateway refuses (review major 3)', () => {
    const refuse = async (data: Record<string, unknown>, typed = '3') => {
      const repository = makeRepository();
      repository.Save.mockRejectedValue({ errorCode: 'INGESTION_SETTINGS_INVALID', data });
      await render(repository);
      await type('backgroundTransfers', typed);
      await clickSave();
      return repository;
    };

    it('names 1 to 3 for the transfers when the gateway names no range', async () => {
      await refuse({ field: 'backgroundTransfers' });
      expect(showAlert).toHaveBeenCalledWith(
        'Enter a whole number from 1 to 3, or leave the field empty.',
        'error'
      );
      expect(errorOf('backgroundTransfers')?.textContent).toBe(
        'Enter a whole number from 1 to 3, or leave the field empty.'
      );
    });

    it.each([
      [{ min: null, max: 3 }],
      [{ min: 3, max: 1 }],
      [{ min: '1', max: '2' }],
      [{ min: 1.5, max: 2 }],
      [{ min: 0, max: 2 }],
      [{ min: -1, max: 2 }],
    ])('keeps the range shown when the one the gateway names is unusable: %j', async range => {
      await refuse({ field: 'backgroundTransfers', ...range });
      expect(showAlert).toHaveBeenCalledWith(
        'Enter a whole number from 1 to 3, or leave the field empty.',
        'error'
      );
    });

    it('says one range in the alert, under the field and in the label', async () => {
      const repository = await refuse({ field: 'backgroundTransfers', min: 1, max: 2 });
      const message = 'Enter a whole number from 1 to 2, or leave the field empty.';
      expect(showAlert).toHaveBeenCalledWith(message, 'error');
      expect(errorOf('backgroundTransfers')?.textContent).toBe(message);
      expect(container.textContent).toContain('Transfers from the PACS at once (1 to 2)');
      expect(container.textContent).not.toContain('1 to 3');
      // The other field keeps its own.
      expect(container.textContent).toContain('Exams retrieved at once (1 to 8)');

      // Save is not offered for the refused value, nor once it is typed again.
      expect(saveButton().disabled).toBe(true);
      await type('backgroundTransfers', '2');
      expect(saveButton().disabled).toBe(false);
      await type('backgroundTransfers', '3');
      expect(errorOf('backgroundTransfers')?.textContent).toBe(message);
      expect(saveButton().disabled).toBe(true);
      await submit();
      expect(repository.Save).toHaveBeenCalledTimes(1);

      // The next answer of the gateway is the range again.
      repository.Save.mockResolvedValue(
        settings({ backgroundTransfers: transfers(2, 2) as never })
      );
      await type('backgroundTransfers', '2');
      await clickSave();
      expect(container.textContent).toContain('Transfers from the PACS at once (1 to 3)');
    });

    it.each([
      [{ min: null, max: 3 }],
      [{ min: undefined, max: undefined }],
      [{ min: 5, max: 2 }],
      [{ min: 0, max: 3 }],
      [{ min: -1, max: 3 }],
    ])('does not trust a range the settings name wrongly: %j', async range => {
      const repository = makeRepository(
        settings({ backgroundTransfers: { ...transfers(null, 3), ...range } as never })
      );
      await render(repository);
      expect(container.textContent).toContain('Transfers from the PACS at once (1 to 3)');
      expect(container.textContent).not.toContain('null');
      expect(container.textContent).not.toContain('-1 to');
      expect(container.textContent).not.toContain('(0 to');
      await type('backgroundTransfers', '0');
      expect(saveButton().disabled).toBe(true);
      await type('backgroundTransfers', '4');
      expect(saveButton().disabled).toBe(true);
    });
  });

  describe('an answer to a save that is not the settings (review major 4)', () => {
    it.each([[{}], [undefined], [null], [{ retrievalWorkers: {}, backgroundTransfers: {} }]])(
      'keeps the form, calls nothing saved and reads the values again: %j',
      async answer => {
        const repository = makeRepository();
        repository.Save.mockResolvedValue(answer as never);
        await render(repository);
        repository.Get.mockResolvedValue(settings({ retrievalWorkers: field(3, 3, 2) as never }));
        await type('retrievalWorkers', '3');
        await clickSave();
        expect(showAlert).toHaveBeenCalledTimes(1);
        expect(showAlert).toHaveBeenCalledWith(
          "The server's answer could not be read. Check the values shown before saving again.",
          'error'
        );
        // Both fields are still there, and no warning about the database.
        expect(input('retrievalWorkers')).not.toBeNull();
        expect(input('backgroundTransfers')).not.toBeNull();
        expect(
          document.querySelector('[data-testid="ingestion-performance-not-ready"]')
        ).toBeNull();
        // What the server holds now is read and shown.
        expect(repository.Get).toHaveBeenCalledTimes(2);
        expect(inUse('retrievalWorkers')).toBe('In use 3 (saved setting)');
        expect(input('retrievalWorkers').disabled).toBe(false);
        expect(saveButton().textContent).toBe('Save');
      }
    );

    it('keeps what was typed when the values cannot be read again either', async () => {
      const repository = makeRepository();
      repository.Save.mockResolvedValue({} as never);
      await render(repository);
      repository.Get.mockRejectedValue({ status: 503 });
      await type('retrievalWorkers', '3');
      await clickSave();
      expect(input('retrievalWorkers').value).toBe('3');
      expect(inUse('retrievalWorkers')).toBe('In use 2 (server default)');
      expect(saveButton().disabled).toBe(false);
    });
  });

  describe('a tab that is not the open one (review major 5)', () => {
    it('asks nothing until it is shown, then reads the values again each time', async () => {
      const repository = makeRepository();
      await render(repository, true, false);
      expect(repository.Get).not.toHaveBeenCalled();
      expect(container.innerHTML).toBe('');

      await render(repository, true, true);
      expect(repository.Get).toHaveBeenCalledTimes(1);
      expect(inUse('backgroundTransfers')).toBe('In use 3 (server default)');

      // Another administrator lowers the transfers while this tab is closed.
      await render(repository, true, false);
      expect(repository.Get).toHaveBeenCalledTimes(1);
      repository.Get.mockResolvedValue(settings({ backgroundTransfers: transfers(1, 1) as never }));
      await render(repository, true, true);
      expect(repository.Get).toHaveBeenCalledTimes(2);
      expect(input('backgroundTransfers').value).toBe('1');

      // So a change of the other field sends the transfers of now, not of then.
      await type('retrievalWorkers', '4');
      await clickSave();
      expect(repository.Save).toHaveBeenCalledWith({ retrievalWorkers: 4, backgroundTransfers: 1 });
    });

    it('keeps the form on screen while the values are read again', async () => {
      const repository = makeRepository();
      await render(repository);
      const slow = later<IngestionSettings>();
      repository.Get.mockReturnValue(slow.promise);
      await render(repository, true, false);
      await render(repository, true, true);
      expect(input('retrievalWorkers')).not.toBeNull();
      await slow.reject({ status: 503 });
      // The values read before stay: no error in place of the form.
      expect(input('retrievalWorkers')).not.toBeNull();
      expect(container.textContent).not.toContain('could not be loaded');
    });

    it('does not replace values typed and not saved', async () => {
      const repository = makeRepository();
      await render(repository);
      await type('retrievalWorkers', '5');
      await render(repository, true, false);
      await render(repository, true, true);
      expect(repository.Get).toHaveBeenCalledTimes(1);
      expect(input('retrievalWorkers').value).toBe('5');
    });

    it('does not replace values typed while the values were read again', async () => {
      const repository = makeRepository();
      await render(repository);
      const slow = later<IngestionSettings>();
      repository.Get.mockReturnValue(slow.promise);
      await render(repository, true, false);
      await render(repository, true, true);
      await type('retrievalWorkers', '5');
      await slow.resolve(settings({ retrievalWorkers: field(7, 3, 2) as never }));
      expect(input('retrievalWorkers').value).toBe('5');
    });

    // Second review. Once the gateway has said the settings are not for this
    // user or that it has none, coming back to the tab asks nothing and draws
    // nothing: no block that appears with "Loading…" and goes.
    it.each([
      ['403', () => Promise.reject({ status: 403, errorCode: 'SITE_SETTINGS_TENANT_ONLY' })],
      ['404', () => Promise.reject({ status: 404 })],
      ['an answer that is not the settings', () => Promise.resolve({} as IngestionSettings)],
    ])(
      'asks once and stays absent after %s, however often the tab is opened',
      async (_, answer) => {
        const repository = makeRepository();
        repository.Get.mockImplementation(answer as never);
        await render(repository);
        expect(repository.Get).toHaveBeenCalledTimes(1);
        expect(container.innerHTML).toBe('');

        // A later request would fail for a passing reason and show an error
        // card to a user who must see nothing: none is made.
        repository.Get.mockImplementation(() => Promise.reject({ status: 503 }));
        for (let visit = 0; visit < 3; visit++) {
          await render(repository, true, false);
          await render(repository, true, true);
          expect(container.innerHTML).toBe('');
        }
        expect(repository.Get).toHaveBeenCalledTimes(1);
      }
    );

    it('asks again after a refusal once the permission has gone and come back', async () => {
      const repository = makeRepository();
      repository.Get.mockRejectedValueOnce({ status: 403 });
      await render(repository);
      expect(container.innerHTML).toBe('');
      await render(repository, false);
      await render(repository, true);
      expect(repository.Get).toHaveBeenCalledTimes(2);
      expect(input('retrievalWorkers')).not.toBeNull();
    });

    it('stays absent after a refusal on a later read, and asks no more', async () => {
      const repository = makeRepository();
      await render(repository);
      repository.Get.mockRejectedValue({ status: 403 });
      await render(repository, true, false);
      await render(repository, true, true);
      expect(container.innerHTML).toBe('');
      expect(repository.Get).toHaveBeenCalledTimes(2);
      await render(repository, true, false);
      await render(repository, true, true);
      expect(container.innerHTML).toBe('');
      expect(repository.Get).toHaveBeenCalledTimes(2);
    });

    it('hides the block when the gateway refuses the user on a later read', async () => {
      const repository = makeRepository();
      await render(repository);
      repository.Get.mockRejectedValue({ status: 403 });
      await render(repository, true, false);
      await render(repository, true, true);
      expect(container.innerHTML).toBe('');
    });
  });

  describe('for assistive technology (review major 6)', () => {
    const described = (name: string) =>
      (input(name).getAttribute('aria-describedby') ?? '').split(' ').filter(Boolean);

    it('names each field by its label', async () => {
      await render(makeRepository());
      for (const name of ['retrievalWorkers', 'backgroundTransfers']) {
        const label = document.querySelector(`label[for="${input(name).id}"]`);
        expect(label).not.toBeNull();
        expect(input(name).id).toBe(`ingestion-performance-${name}`);
      }
      expect(
        document.querySelector('label[for="ingestion-performance-backgroundTransfers"]')
          ?.textContent
      ).toBe('Transfers from the PACS at once (1 to 3)');
    });

    it('describes the fields by the value in use and the note on the viewer', async () => {
      await render(makeRepository());
      expect(described('retrievalWorkers')).toEqual([
        'ingestion-performance-retrievalWorkers-in-use',
      ]);
      expect(described('backgroundTransfers')).toEqual([
        'ingestion-performance-backgroundTransfers-in-use',
        'ingestion-performance-backgroundTransfers-hint',
      ]);
      expect(
        document.getElementById('ingestion-performance-backgroundTransfers-hint')?.textContent
      ).toBe("One of the image server's transfers is kept for an exam opened in the viewer.");
      expect(input('backgroundTransfers').getAttribute('aria-invalid')).toBe('false');
    });

    it('describes a wrong field by its error first, announced when it appears', async () => {
      await render(makeRepository());
      await type('backgroundTransfers', '4');
      expect(described('backgroundTransfers')).toEqual([
        'ingestion-performance-backgroundTransfers-error',
        'ingestion-performance-backgroundTransfers-in-use',
        'ingestion-performance-backgroundTransfers-hint',
      ]);
      const error = document.getElementById('ingestion-performance-backgroundTransfers-error');
      expect(error?.getAttribute('role')).toBe('alert');
      expect(error?.textContent).toBe(
        'Enter a whole number from 1 to 3, or leave the field empty.'
      );
      // Every id named exists, once.
      for (const id of [...described('backgroundTransfers'), ...described('retrievalWorkers')]) {
        expect(document.querySelectorAll(`[id="${id}"]`)).toHaveLength(1);
      }
      await type('backgroundTransfers', '2');
      expect(described('backgroundTransfers')).not.toContain(
        'ingestion-performance-backgroundTransfers-error'
      );
    });

    it('announces that the database is not updated', async () => {
      await render(makeRepository(settings({ storageReady: false })));
      expect(
        document
          .querySelector('[data-testid="ingestion-performance-not-ready"]')
          ?.getAttribute('role')
      ).toBe('status');
    });
  });

  describe('smaller points of the review', () => {
    it.each(['02', ' 2', '002 '])('has nothing to save for %j when 2 is saved', async typed => {
      const repository = makeRepository(settings({ retrievalWorkers: field(2, 2, 2) as never }));
      await render(repository);
      await type('retrievalWorkers', typed);
      expect(saveButton().disabled).toBe(true);
      await submit();
      expect(repository.Save).not.toHaveBeenCalled();
    });

    it('shows the date alone when the user of the last change is white space', async () => {
      await render(
        makeRepository(
          settings({ lastChange: { changedBy: '   ', changedAt: '2026-12-29T15:04:00Z' } })
        )
      );
      const last = document.querySelector('[data-testid="ingestion-performance-last-change"]');
      expect(last?.textContent).toMatch(/^Last changed .*2026\S*.*\S$/);
      expect(last?.textContent).not.toContain(' by');
    });

    it('trims the user of the last change', async () => {
      await render(
        makeRepository(
          settings({ lastChange: { changedBy: ' user-0042 ', changedAt: '2026-12-29T15:04:00Z' } })
        )
      );
      expect(
        document.querySelector('[data-testid="ingestion-performance-last-change"]')?.textContent
      ).toMatch(/ by user-0042$/);
    });

    it('asks the IngestionSettings strings, and has each one it shows', async () => {
      const repository = makeRepository(
        settings({
          storageReady: false,
          retrievalWorkers: field(6, 2, 2, 'backgroundTransfers') as never,
          lastChange: { changedBy: 'user-0042', changedAt: '2026-12-29T15:04:00Z' },
        })
      );
      await render(repository);
      await type('backgroundTransfers', '9');
      expect(container.textContent).toContain('Ingestion performance');
      expect(container.textContent).not.toContain('[no ');
      expect(input('retrievalWorkers').placeholder).not.toContain('[no ');
    });
  });

  describe('in the Ingestion Jobs section', () => {
    const ingestion = {
      jobs: [],
      ingestionJobUpgradeTargets: new Map(),
      ingestionJobsCsvInputRef: { current: null },
    };
    const section = (canManageProcessing: boolean, active?: boolean) =>
      act(async () => {
        root.render(
          <AlertContext.Provider value={showAlert}>
            <IngestionJobsSection
              ingestion={ingestion as never}
              dicomModalities={[]}
              availableModels={[]}
              canManageProcessing={canManageProcessing}
              {...(active === undefined ? {} : { active })}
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

    // Review major 5. Workspace Settings mounts every tab, hidden, when it
    // opens: the settings are asked for when the Ingestion Jobs tab is shown.
    it('asks nothing while its tab is not the open one', async () => {
      (window as unknown as { config?: unknown }).config = { ingestionSettings: { enabled: true } };
      await section(true, false);
      expect(shared.Get).not.toHaveBeenCalled();
      expect(document.querySelector('[data-testid="ingestion-performance"]')).toBeNull();
      await section(true, true);
      expect(shared.Get).toHaveBeenCalledTimes(1);
      expect(document.querySelector('[data-testid="ingestion-performance"]')).not.toBeNull();
    });

    it('is told by Workspace Settings whether its tab is the open one', () => {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const page: string = require('fs').readFileSync(
        // eslint-disable-next-line @typescript-eslint/no-var-requires
        require('path').resolve(__dirname, '../../WorkspaceSettings.tsx'),
        'utf-8'
      );
      expect(page).toMatch(
        /<IngestionJobsSection\b[^>]*\bactive=\{activeTab === 'ingestion'\}[^>]*\/>/
      );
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
