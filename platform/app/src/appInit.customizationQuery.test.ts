jest.mock(
  './pluginImports',
  () => {
    async function loadModule(module) {
      if (module && typeof module === 'object') {
        return module;
      }
      return { id: module, routeName: 'viewer' };
    }
    return {
      __esModule: true,
      default: modules => Promise.all(modules.map(loadModule)),
      loadModule,
      modes: [],
      extensions: [],
    };
  },
  { virtual: true }
);

// eslint-disable-next-line import/first -- jest.mock is hoisted ahead of this import
import appInit from './appInit.js';

const ATTACKER_VALUE = 'rejected-customization';

const themeExtension = {
  id: '@pacs-ai/theme',
  getCustomizationModule() {
    return [{ name: 'pacsAiTheme', value: { themeMarker: 'applied' } }];
  },
};

type ShippedConfig = {
  name?: string;
  customizationUrlPrefixes?: unknown;
  customizationService: unknown[];
  modes: unknown[];
  extensions?: unknown[];
  [key: string]: unknown;
};

type ConfigHost = Window & {
  config?: ShippedConfig;
  _env_?: { APP_PUBLIC_API_URL: string };
};

function loadPacsAiConfig(): ShippedConfig {
  const host = window as ConfigHost;
  const previousConfig = host.config;
  const previousEnv = host._env_;
  host._env_ = { APP_PUBLIC_API_URL: 'https://api.invalid' };
  let loaded: ShippedConfig;
  jest.isolateModules(() => {
    require('../../../pacs-ai/config/pacs-ai.js');
    loaded = host.config;
  });
  host.config = previousConfig;
  host._env_ = previousEnv;
  return {
    ...loaded,
    customizationService: [...loaded.customizationService],
    modes: [...loaded.modes],
    extensions: [...(loaded.extensions || [])],
  };
}

describe('appInit customization query', () => {
  const fetchSpy = jest.fn();

  beforeEach(() => {
    fetchSpy.mockReset();
    fetchSpy.mockRejectedValue(new Error('customization fetch must not run'));
    global.fetch = fetchSpy;
  });

  afterEach(() => {
    delete (global as { fetch?: typeof fetch }).fetch;
  });

  it('finishes startup for a viewer link whose customization query is not allowlisted', async () => {
    const appConfig = loadPacsAiConfig();
    expect(appConfig.name).toBe('config/pacs-ai.js');
    expect(appConfig.customizationUrlPrefixes).toBeUndefined();
    window.history.pushState(
      {},
      '',
      `/viewer?StudyInstanceUIDs=1.2.3&customization=${ATTACKER_VALUE}`
    );

    const started = await appInit(appConfig, [themeExtension], []);

    expect(started.appConfig.loadedModes.map(mode => mode.id)).toContain('@pacs-ai/mode-viewer');
    expect(started.servicesManager.services.customizationService.getCustomization('themeMarker')).toBe(
      'applied'
    );
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('finishes startup for an open-study link with a repeated customization query', async () => {
    const appConfig = loadPacsAiConfig();
    window.history.pushState(
      {},
      '',
      `/open-study?StudyInstanceUIDs=1.2.3&customization=${ATTACKER_VALUE}&customization=/remote/overlay`
    );

    const started = await appInit(appConfig, [themeExtension], []);

    expect(started.servicesManager.services.customizationService.getCustomization('themeMarker')).toBe(
      'applied'
    );
    expect(started.appConfig.loadedModes.map(mode => mode.id)).toContain('@pacs-ai/mode-viewer');
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
