import CustomizationService from './CustomizationService';
import ServicesManager from '../ServicesManager';
import ServiceProvidersManager from '../ServiceProvidersManager';
import ExtensionManager from '../../extensions/ExtensionManager';
import { CommandsManager } from '../../classes/CommandsManager';
import { HotkeysManager } from '../../classes/HotkeysManager';

const PACS_AI_CONFIG = '../../../../../pacs-ai/config/pacs-ai.js';
const DEFAULT_CONFIG = '../../../../../platform/app/public/config/default.js';

const ATTACKER_VALUE = 'rejected-customization';

const ATTACKER_URLS = [
  `/viewer?StudyInstanceUIDs=1.2.3&customization=${ATTACKER_VALUE}`,
  `/viewer?StudyInstanceUIDs=1.2.3&customization=${ATTACKER_VALUE},second`,
  `/open-study?StudyInstanceUIDs=1.2.3&customization=/remote/overlay`,
  '/viewer/dicomweb?StudyInstanceUIDs=1.2.3&Customization=Alpha',
  '/viewer?StudyInstanceUIDs=1.2.3&customization=https%3A%2F%2Fevil.example%2Fx',
  '/viewer?StudyInstanceUIDs=1.2.3&customization=..%2Fescape',
  '/open-study?StudyInstanceUIDs=1.2.3&customization=a&customization=b',
];

type ShippedConfig = {
  name?: string;
  customizationUrlPrefixes?: unknown;
  customizationService?: unknown;
  dangerouslyUseDynamicConfig?: unknown;
  [key: string]: unknown;
};

type ConfigHost = Window & {
  config?: ShippedConfig;
  _env_?: { APP_PUBLIC_API_URL: string };
};

function loadWindowConfig(relativePath: string): ShippedConfig {
  const host = window as ConfigHost;
  const previousConfig = host.config;
  const previousEnv = host._env_;
  host._env_ = { APP_PUBLIC_API_URL: 'https://api.invalid' };
  let loaded: ShippedConfig;
  jest.isolateModules(() => {
    require(relativePath);
    loaded = host.config;
  });
  host.config = previousConfig;
  host._env_ = previousEnv;
  return loaded;
}

function boot(appConfig: ShippedConfig, configuration = appConfig.customizationService) {
  const commandsManager = new CommandsManager();
  const servicesManager = new ServicesManager(commandsManager);
  const serviceProvidersManager = new ServiceProvidersManager();
  const hotkeysManager = new HotkeysManager(
    commandsManager,
    servicesManager as unknown as ConstructorParameters<typeof HotkeysManager>[1]
  );
  const extensionManager = new ExtensionManager({
    commandsManager,
    servicesManager,
    serviceProvidersManager,
    hotkeysManager,
    appConfig,
  });
  servicesManager.setExtensionManager(extensionManager);
  servicesManager.registerServices([[CustomizationService.REGISTRATION, configuration]]);
  return {
    extensionManager,
    customizationService: servicesManager.services.customizationService as CustomizationService,
  };
}

function setLocation(url: string) {
  window.history.pushState({}, '', url);
}

describe('customization query during viewer startup', () => {
  const fetchSpy = jest.fn();

  beforeEach(() => {
    fetchSpy.mockReset();
    fetchSpy.mockRejectedValue(new Error('customization fetch must not run'));
    global.fetch = fetchSpy;
    setLocation('/viewer?StudyInstanceUIDs=1.2.3');
  });

  afterEach(() => {
    delete (global as { fetch?: typeof fetch }).fetch;
  });

  it('loads the shipped PACS-AI config with URL customization prefixes unset', () => {
    const shipped = loadWindowConfig(PACS_AI_CONFIG);
    expect(shipped.name).toBe('config/pacs-ai.js');
    expect(shipped.customizationUrlPrefixes).toBeUndefined();
    expect(shipped.dangerouslyUseDynamicConfig).toBeUndefined();
  });

  it.each(ATTACKER_URLS)(
    'continues bootstrap for %s when no customization prefixes are configured',
    async url => {
      const shipped = loadWindowConfig(PACS_AI_CONFIG);
      const appConfig = {
        ...shipped,
        customizationService: {
          bootstrap: { shellReady: { $set: true } },
        },
      };
      const { extensionManager, customizationService } = boot(appConfig);
      setLocation(url);

      await expect(
        customizationService.loadAndApplyBootstrapCustomizations(extensionManager)
      ).resolves.toBeUndefined();

      expect(customizationService.getCustomization('shellReady')).toBe(true);
      expect(fetchSpy).not.toHaveBeenCalled();
    }
  );

  it('ignores a customization query when the shipped PACS-AI service list is registered', async () => {
    const shipped = loadWindowConfig(PACS_AI_CONFIG);
    const { extensionManager, customizationService } = boot(shipped);
    setLocation(`/viewer?StudyInstanceUIDs=1.2.3&customization=${ATTACKER_VALUE}`);

    await expect(
      customizationService.loadAndApplyBootstrapCustomizations(extensionManager)
    ).resolves.toBeUndefined();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('ignores a customization query when the prefix map is present but empty', async () => {
    const shipped = loadWindowConfig(PACS_AI_CONFIG);
    const appConfig = {
      ...shipped,
      customizationUrlPrefixes: {},
      customizationService: {
        bootstrap: { shellReady: { $set: true } },
      },
    };
    const { extensionManager, customizationService } = boot(appConfig);
    setLocation(`/open-study?StudyInstanceUIDs=1.2.3&customization=${ATTACKER_VALUE}`);

    await expect(
      customizationService.loadAndApplyBootstrapCustomizations(extensionManager)
    ).resolves.toBeUndefined();
    expect(customizationService.getCustomization('shellReady')).toBe(true);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('ignores a customization query for the locked-down default config', async () => {
    const shipped = loadWindowConfig(DEFAULT_CONFIG);
    expect(shipped.customizationUrlPrefixes).toBeUndefined();
    const appConfig = {
      ...shipped,
      customizationService: {
        bootstrap: { shellReady: { $set: true } },
      },
    };
    const { extensionManager, customizationService } = boot(appConfig);
    setLocation(`/viewer?StudyInstanceUIDs=1.2.3&customization=${ATTACKER_VALUE}`);

    await expect(
      customizationService.loadAndApplyBootstrapCustomizations(extensionManager)
    ).resolves.toBeUndefined();
    expect(customizationService.getCustomization('shellReady')).toBe(true);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('still starts when the customization parameter is empty', async () => {
    const shipped = loadWindowConfig(PACS_AI_CONFIG);
    const appConfig = {
      ...shipped,
      customizationService: {
        bootstrap: { shellReady: { $set: true } },
      },
    };
    const { extensionManager, customizationService } = boot(appConfig);
    setLocation('/viewer?StudyInstanceUIDs=1.2.3&customization=,,,');

    await customizationService.loadAndApplyBootstrapCustomizations(extensionManager);
    expect(customizationService.getCustomization('shellReady')).toBe(true);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it.each([
    [
      'requires',
      (service: CustomizationService) => service.requires([ATTACKER_VALUE]),
      [],
    ],
    [
      'loadCustomizationModules',
      (service: CustomizationService) => service.loadCustomizationModules([ATTACKER_VALUE]),
      [],
    ],
    [
      'applyCustomizationUrlSearchParams',
      (service: CustomizationService) =>
        service.applyCustomizationUrlSearchParams(
          new URLSearchParams(`customization=${ATTACKER_VALUE}`)
        ),
      undefined,
    ],
    [
      'applyWindowUrlCustomizations',
      (service: CustomizationService) => {
        setLocation(`/viewer?StudyInstanceUIDs=1.2.3&customization=${ATTACKER_VALUE}`);
        return service.applyWindowUrlCustomizations();
      },
      undefined,
    ],
  ])(
    '%s ignores the value when the app config has no customization prefixes',
    async (_name, run, expected) => {
      const shipped = loadWindowConfig(PACS_AI_CONFIG);
      const { extensionManager, customizationService } = boot(shipped);
      customizationService.extensionManager = extensionManager;

      await expect(run(customizationService)).resolves.toEqual(expected);
      expect(fetchSpy).not.toHaveBeenCalled();
    }
  );

  it('still loads an allowlisted customization when prefixes are configured', async () => {
    const shipped = loadWindowConfig(PACS_AI_CONFIG);
    const appConfig = {
      ...shipped,
      customizationUrlPrefixes: { default: './customizations/' },
      customizationService: {},
    };
    const { extensionManager, customizationService } = boot(appConfig);
    setLocation('/viewer?StudyInstanceUIDs=1.2.3&customization=tools/ct');
    fetchSpy.mockResolvedValue({
      ok: true,
      status: 200,
      statusText: 'OK',
      text: async () => '{ "bootstrap": { "fromUrl": { "$set": "loaded" } } }',
    });

    await customizationService.loadAndApplyBootstrapCustomizations(extensionManager);

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const fetched = String(fetchSpy.mock.calls[0][0]);
    expect(fetched).toContain('tools/ct.jsonc');
    expect(fetched).not.toContain(ATTACKER_VALUE);
    expect(customizationService.getCustomization('fromUrl')).toBe('loaded');
  });

  it('does not include the rejected customization value in the startup error', async () => {
    const token = 'payload-token-9f3c';
    const raw = `https://evil.example/${token}`;
    const shipped = loadWindowConfig(PACS_AI_CONFIG);
    const appConfig = {
      ...shipped,
      customizationUrlPrefixes: { default: './customizations/' },
      customizationService: {
        bootstrap: { shellReady: { $set: true } },
      },
    };
    const { extensionManager, customizationService } = boot(appConfig);
    setLocation(
      `/viewer?StudyInstanceUIDs=1.2.3&customization=${encodeURIComponent(raw)}`
    );

    await expect(
      customizationService.loadAndApplyBootstrapCustomizations(extensionManager)
    ).rejects.toThrow(/refusing to load customization/);

    try {
      await customizationService.loadAndApplyBootstrapCustomizations(extensionManager);
    } catch (error) {
      const message = (error as Error).message;
      expect(message).not.toContain(token);
      expect(message).not.toContain(raw);
      expect(message).not.toContain('evil.example');
    }
  });
});
