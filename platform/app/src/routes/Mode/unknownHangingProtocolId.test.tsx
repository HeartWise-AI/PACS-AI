import React from 'react';
import { cleanup, render, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { DicomMetadataStore, utils } from '@ohif/core';
import HangingProtocolService from '../../../../core/src/services/HangingProtocolService/HangingProtocolService';
import { AppConfigProvider } from '@state';
import OpenStudy from '../../../../../extensions/pacs-ai-shell/src/routes/OpenStudy/OpenStudy';
import type { OpenStudyRepository } from '@pacs-ai/extension-inference/src/studyRefresh/openStudyRetrieve';
import ModeRoute from './Mode';
import { ErrorBoundary } from '../../../../ui-next/src/components/Errorboundary/ErrorBoundary';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

jest.mock('@ohif/ui-next', () => ({
  ImageViewerProvider: ({ children }) => children,
  DragAndDropProvider: ({ children }) => children,
}));

jest.mock('../../hooks', () => ({
  useSearchParams: jest.requireActual('../../hooks/useSearchParams').default,
}));

jest.mock('../../../../ui-next/src/contextProviders', () => ({
  useNotification: () => ({ show: () => undefined }),
}));

jest.mock('../../../../ui-next/src/components/Dialog/Dialog', () => ({
  Dialog: ({ children }) => children,
  DialogContent: ({ children }) => children,
  DialogTitle: ({ children }) => children,
}));

jest.mock('../../../../ui-next/src/components/ScrollArea/ScrollArea', () => ({
  ScrollArea: ({ children }) => children,
}));

jest.mock('../../../../ui-next/src/components/Button/Button', () => ({
  Button: ({ children }) => children,
}));

jest.mock(
  '../../pluginImports',
  () => ({
    __esModule: true,
    default: (modules: unknown[]) => Promise.all(modules.map(module => Promise.resolve(module))),
  }),
  { virtual: true }
);

const { splitComma } = utils;

const MODE_PROTOCOL_ID = 'default';
const KNOWN_PROTOCOL_ID = 'known-layout';
const UNKNOWN_PROTOCOL_ID = 'not-a-registered-layout';

/**
 * Same shape the hanging-protocol service tests hang a CT series with.
 * Each call returns a new object because addProtocol mutates the definition.
 */
function ctProtocol(id: string) {
  return {
    id,
    name: id,
    protocolMatchingRules: [],
    displaySetSelectors: {
      displaySetSelector: {
        seriesMatchingRules: [
          {
            weight: 1,
            attribute: 'Modality',
            constraint: { equals: 'CT' },
            required: true,
          },
          {
            weight: 1,
            attribute: 'numImageFrames',
            constraint: { greaterThan: 10 },
          },
        ],
        studyMatchingRules: [],
      },
    },
    stages: [
      {
        id: 'stage-1',
        name: 'default',
        viewportStructure: {
          layoutType: 'grid',
          properties: { rows: 1, columns: 1 },
        },
        viewports: [
          {
            viewportOptions: { viewportId: 'ctAXIAL' },
            displaySets: [{ id: 'displaySetSelector' }],
          },
        ],
      },
    ],
    numberOfPriorsReferenced: -1,
  };
}

function studyInstanceUIDsFromQuery({ params, query }: { params; query: URLSearchParams }) {
  const paramsStudyInstanceUIDs = params.StudyInstanceUIDs || params.studyInstanceUIDs;
  const queryStudyInstanceUIDs = splitComma(
    query.getAll('StudyInstanceUIDs').concat(query.getAll('studyInstanceUIDs'))
  );
  const studyInstanceUIDs =
    (queryStudyInstanceUIDs.length && queryStudyInstanceUIDs) || paramsStudyInstanceUIDs;
  return studyInstanceUIDs && Array.isArray(studyInstanceUIDs)
    ? studyInstanceUIDs
    : [studyInstanceUIDs];
}

function instancesFor(studyInstanceUID: string) {
  const seriesInstanceUID = `${studyInstanceUID}.4`;
  return Array.from({ length: 11 }, (_, index) => ({
    StudyInstanceUID: studyInstanceUID,
    SeriesInstanceUID: seriesInstanceUID,
    SOPInstanceUID: `${seriesInstanceUID}.${index + 1}`,
    Modality: 'CT',
    StudyDescription: 'Synthetic',
  }));
}

type MountedViewer = {
  hangingProtocolService: HangingProtocolService;
  metadata: jest.Mock;
  rejections: unknown[];
};

function mountViewer(initialEntry: string): MountedViewer {
  const studyLoads: string[] = [];
  const metadata = jest.fn(async ({ StudyInstanceUID }: { StudyInstanceUID: string }) => {
    const instances = instancesFor(StudyInstanceUID);
    return [
      {
        start: () => {
          studyLoads.push(StudyInstanceUID);
          DicomMetadataStore.addInstances(instances);
          return Promise.resolve();
        },
      },
    ];
  });

  const dataSource = {
    initialize: jest.fn(async () => undefined),
    getStudyInstanceUIDs: studyInstanceUIDsFromQuery,
    query: {
      studies: {
        search: jest.fn(async () => [{ StudyInstanceUID: 'present' }]),
      },
    },
    retrieve: { series: { metadata } },
  };

  const displaySets = [];
  const servicesManager = {
    services: {
      displaySetService: {
        init: jest.fn(),
        makeDisplaySets: jest.fn(instances => {
          const first = instances[0];
          displaySets.push({
            StudyInstanceUID: first.StudyInstanceUID,
            SeriesInstanceUID: first.SeriesInstanceUID,
            displaySetInstanceUID: `ds-${first.SeriesInstanceUID}`,
            Modality: first.Modality,
            numImageFrames: instances.length,
            StudyDescription: first.StudyDescription,
            instances,
          });
        }),
        getActiveDisplaySets: () => displaySets,
      },
      panelService: {
        PanelPosition: { Left: 'left', Right: 'right' },
        reset: jest.fn(),
        addPanels: jest.fn(),
      },
      userAuthenticationService: {},
      customizationService: {
        init: jest.fn(),
        setCustomizations: jest.fn(),
        getCustomization: (key: string) => {
          if (key === 'ohif.hotkeyBindings') {
            return [];
          }
          if (key === 'sortingCriteria') {
            return () => 0;
          }
          return undefined;
        },
        applyModeCustomizations: jest.fn(),
        getValue: () => [],
      },
      uiNotificationService: { show: jest.fn() },
      hangingProtocolService: null as HangingProtocolService,
    },
  };

  const commandsManager = { run: jest.fn(), runCommand: jest.fn() };
  const hangingProtocolService = new HangingProtocolService(commandsManager, servicesManager);
  hangingProtocolService.addProtocol(MODE_PROTOCOL_ID, ctProtocol(MODE_PROTOCOL_ID));
  hangingProtocolService.addProtocol(KNOWN_PROTOCOL_ID, ctProtocol(KNOWN_PROTOCOL_ID));
  servicesManager.services.hangingProtocolService = hangingProtocolService;

  class ExtensionManager {
    static MODULE_TYPES = { CONTEXT: 'context' };
    registeredExtensionIds: string[] = [];
    registerExtension = jest.fn(async () => undefined);
    setActiveDataSource = jest.fn();
    getActiveDataSourceOrNull = () => dataSource;
    onModeEnter = jest.fn();
    onModeExit = jest.fn();
    getModuleEntry = () => ({ component: () => null });
    getModulesByType = () => [];
  }

  const mode = {
    id: 'viewer',
    routeName: 'viewer',
    hangingProtocol: MODE_PROTOCOL_ID,
    extensions: {},
    sopClassHandlers: [],
    routes: [
      {
        layoutTemplate: async () => ({
          id: 'layout',
          props: { leftPanels: [], rightPanels: [] },
        }),
      },
    ],
    onModeEnter: jest.fn(),
    onModeExit: jest.fn(),
    onSetupRouteComplete: jest.fn(),
  };

  const rejections: unknown[] = [];
  const onWindowRejection = (event: PromiseRejectionEvent) => {
    rejections.push(event.reason);
  };
  const onProcessRejection = (reason: unknown) => {
    rejections.push(reason);
  };
  window.addEventListener('unhandledrejection', onWindowRejection);
  process.on('unhandledRejection', onProcessRejection);

  render(
    <AppConfigProvider value={{ showErrorDetails: 'always' }}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <ErrorBoundary
          context="Route viewer"
          fallbackComponent={({ error }) => (
            <div data-testid="route-error">{error?.message || String(error)}</div>
          )}
        >
          <ModeRoute
            mode={mode}
            extensionManager={new ExtensionManager()}
            servicesManager={servicesManager}
            commandsManager={commandsManager}
            hotkeysManager={{ setDefaultHotKeys: jest.fn(), destroy: jest.fn() }}
          />
        </ErrorBoundary>
      </MemoryRouter>
    </AppConfigProvider>
  );

  return {
    hangingProtocolService,
    metadata,
    rejections,
    studyLoads,
    onSetupRouteComplete: mode.onSetupRouteComplete,
    removeRejectionListeners: () => {
      window.removeEventListener('unhandledrejection', onWindowRejection);
      process.off('unhandledRejection', onProcessRejection);
    },
  } as MountedViewer & {
    studyLoads: string[];
    onSetupRouteComplete: jest.Mock;
    removeRejectionListeners: () => void;
  };
}

function rejectionText(rejections: unknown[]) {
  return rejections
    .map(reason => (reason instanceof Error ? reason.message : String(reason)))
    .join('; ');
}

async function expectStudyHung(
  mounted: ReturnType<typeof mountViewer>,
  studyInstanceUID: string,
  protocolId: string
) {
  await waitFor(() => {
    expect(rejectionText(mounted.rejections)).toBe('');
    expect(mounted.onSetupRouteComplete).toHaveBeenCalled();
  });
  expect(document.querySelector('[data-testid="route-error"]')).toBeNull();
  expect(mounted.metadata).toHaveBeenCalledWith(
    expect.objectContaining({ StudyInstanceUID: studyInstanceUID })
  );
  expect(mounted.studyLoads).toContain(studyInstanceUID);

  const { hangingProtocolService } = mounted;
  expect(hangingProtocolService.protocol?.id).toBe(protocolId);
  const viewport = hangingProtocolService.getMatchDetails().viewportMatchDetails.get('ctAXIAL');
  expect(viewport?.displaySetsInfo?.[0]?.displaySetInstanceUID).toBe(`ds-${studyInstanceUID}.4`);
  // run() and later stage changes look the active id up again. That lookup has
  // to be the protocol that was hung.
  const activeId = hangingProtocolService.activeProtocolIds?.[0];
  expect(hangingProtocolService.getProtocolById(activeId).id).toBe(protocolId);
}

const listeners: Array<() => void> = [];

afterEach(() => {
  listeners.splice(0).forEach(remove => remove());
  cleanup();
});

describe('study viewer hangingProtocolId query', () => {
  test('a registered hanging protocol id is the layout applied to the study', async () => {
    const studyInstanceUID = '1.2.3';
    const mounted = mountViewer(
      `/viewer?StudyInstanceUIDs=${studyInstanceUID}&hangingProtocolId=${KNOWN_PROTOCOL_ID}`
    );
    listeners.push(mounted.removeRejectionListeners);
    await expectStudyHung(mounted, studyInstanceUID, KNOWN_PROTOCOL_ID);
  });

  test('a registered id matches regardless of case', async () => {
    const studyInstanceUID = '1.2.4';
    const mounted = mountViewer(
      `/viewer?StudyInstanceUIDs=${studyInstanceUID}&hangingProtocolId=Known-Layout`
    );
    listeners.push(mounted.removeRejectionListeners);
    await expectStudyHung(mounted, studyInstanceUID, KNOWN_PROTOCOL_ID);
  });

  test('no hanging protocol id uses the mode default', async () => {
    const studyInstanceUID = '1.2.5';
    const mounted = mountViewer(`/viewer?StudyInstanceUIDs=${studyInstanceUID}`);
    listeners.push(mounted.removeRejectionListeners);
    await expectStudyHung(mounted, studyInstanceUID, MODE_PROTOCOL_ID);
  });

  test('an unknown hanging protocol id still loads the study with the mode default', async () => {
    const studyInstanceUID = '1.2.6';
    const mounted = mountViewer(
      `/viewer?StudyInstanceUIDs=${studyInstanceUID}&hangingProtocolId=${UNKNOWN_PROTOCOL_ID}`
    );
    listeners.push(mounted.removeRejectionListeners);
    await expectStudyHung(mounted, studyInstanceUID, MODE_PROTOCOL_ID);
    expect(mounted.hangingProtocolService.activeProtocolIds).toEqual([MODE_PROTOCOL_ID]);
  });

  test('an unknown hanging protocol id in the url hash still loads the study', async () => {
    const studyInstanceUID = '1.2.7';
    const mounted = mountViewer(
      `/viewer?StudyInstanceUIDs=${studyInstanceUID}#hangingProtocolId=${UNKNOWN_PROTOCOL_ID}`
    );
    listeners.push(mounted.removeRejectionListeners);
    await expectStudyHung(mounted, studyInstanceUID, MODE_PROTOCOL_ID);
  });

  test('open-study keeps an unknown hanging protocol id and the viewer still loads the study', async () => {
    const studyInstanceUID = '1.2.8';
    const repository: OpenStudyRepository = {
      loadModalities: jest.fn(async () => ({ PACS_QUERY: {} })),
      retrieveStudy: jest.fn(async () => []),
      loadJobs: jest.fn(async () => []),
      isStored: jest.fn(async () => false),
    };
    let viewerPath = '';
    const view = render(
      <MemoryRouter
        initialEntries={[
          `/open-study?StudyInstanceUIDs=${studyInstanceUID}&hangingProtocolId=${UNKNOWN_PROTOCOL_ID}&patientId=not-used`,
        ]}
      >
        <Routes>
          <Route
            path="/open-study"
            element={
              <OpenStudy
                repository={repository}
                openViewer={path => {
                  viewerPath = path;
                }}
              />
            }
          />
        </Routes>
      </MemoryRouter>
    );
    await waitFor(() => expect(viewerPath).toContain(`hangingProtocolId=${UNKNOWN_PROTOCOL_ID}`));
    expect(viewerPath).toContain(`StudyInstanceUIDs=${studyInstanceUID}`);
    expect(viewerPath).not.toContain('patientId');
    view.unmount();

    const mounted = mountViewer(viewerPath);
    listeners.push(mounted.removeRejectionListeners);
    await expectStudyHung(mounted, studyInstanceUID, MODE_PROTOCOL_ID);
  });
});
