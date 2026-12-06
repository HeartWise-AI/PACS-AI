import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import {
  DicomMetadataStore,
  DisplaySetService,
  HangingProtocolService,
  ViewportGridService,
} from '@ohif/core';
import { ViewportGridProvider } from '@ohif/ui-next/src/contextProviders/ViewportGridProvider';
import getDisplaySetsFromUnsupportedSeries from '../../../default/src/getDisplaySetsFromUnsupportedSeries';
import getHangingProtocolModule from '../../../default/src/getHangingProtocolModule';
import PacsAiErrorBoundary from '../../../pacs-ai-shell/src/components/PacsAiErrorBoundary';
import { SOPClassHandlerId } from '../id';
import getSopClassHandlerModule from '../getSopClassHandlerModule';
import OHIFCornerstonePMAPViewport from './OHIFCornerstonePMAPViewport';

jest.mock('query-string', () => ({
  __esModule: true,
  default: { parse: () => ({}), stringify: () => '' },
}));

jest.mock('@cornerstonejs/core', () => ({
  Enums: {},
  metaData: {},
  utilities: { windowLevel: { toWindowLevel: () => ({}) } },
  cache: {
    getVolumeLoadObject: () => undefined,
    putVolumeLoadObject: () => Promise.resolve(),
    getVolume: () => undefined,
  },
  volumeLoader: { createAndCacheDerivedVolume: async () => ({}) },
}));

jest.mock('@cornerstonejs/adapters', () => ({
  adaptersPMAP: {
    Cornerstone3D: { ParametricMap: { generateToolState: async () => ({ pixelData: new Float32Array() }) } },
  },
}));

jest.mock('@cornerstonejs/metadata', () => ({
  utilities: {},
}));

jest.mock('@ohif/ui-next', () => {
  const actual = jest.requireActual('@ohif/ui-next/src/contextProviders/ViewportGridProvider');
  return { useViewportGrid: actual.useViewportGrid };
});

jest.mock('@ohif/i18n', () => ({
  __esModule: true,
  default: { t: key => key },
}));

// The volume viewport is mounted only after the map reads its referenced
// series and functional groups. Those reads are what throw.
jest.mock('@ohif/extension-cornerstone', () => {
  const ReactActual = require('react');
  return {
    __esModule: true,
    OHIFCornerstoneViewport: () =>
      ReactActual.createElement('div', { 'data-testid': 'cornerstone-viewport-mounted' }),
    dicomLoaderService: { findDicomDataPromise: jest.fn() },
    VOLUME_LOADER_SCHEME: 'cornerstoneStreamingImageVolume',
  };
});

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const PMAP_SOP_CLASS = '1.2.840.10008.5.1.4.1.1.30';
const UNSUPPORTED_HANDLER_ID =
  '@ohif/extension-default.sopClassHandlerModule.not-supported-display-sets-handler';

let uidCounter = 0;
const uid = () => `1.2.826.0.1.3680043.10.543.${++uidCounter}`;

const pixelMeasures = [
  {
    PixelMeasuresSequence: [{ SpacingBetweenSlices: '1', SliceThickness: '1' }],
  },
];

// An explicit `undefined` means the map has no shared functional groups; a
// default parameter would silently replace it with complete pixel measures.
function pmapInstance(studyUID, seriesUID, referencedSeriesUID, ...groups) {
  const sharedFunctionalGroups = groups.length ? groups[0] : pixelMeasures;
  return {
    StudyInstanceUID: studyUID,
    SeriesInstanceUID: seriesUID,
    SOPInstanceUID: uid(),
    SOPClassUID: PMAP_SOP_CLASS,
    SeriesDescription: 'Synthetic parametric map',
    SeriesNumber: 2,
    Modality: 'OT',
    ReferencedSeriesSequence: [{ SeriesInstanceUID: referencedSeriesUID }],
    SharedFunctionalGroupsSequence: sharedFunctionalGroups,
  };
}

function referencedImage(seriesUID) {
  return {
    PatientID: 'SYNTHETIC',
    PatientName: 'Synthetic',
    PatientSex: '',
    PatientAge: '',
    SliceThickness: '1',
    StudyDate: '',
    SeriesDescription: 'Synthetic',
    SeriesInstanceUID: seriesUID,
    SeriesNumber: 1,
    ManufacturerModelName: '',
    SpacingBetweenSlices: '1',
  };
}

function createHarness() {
  const displaySetService = new DisplaySetService();
  const servicesManager = {
    services: {
      displaySetService,
      segmentationService: {
        EVENTS: { SEGMENTATION_LOADING_COMPLETE: 'SEGMENTATION_LOADING_COMPLETE' },
        subscribe: () => ({ unsubscribe() {} }),
      },
      uiNotificationService: { show() {} },
      customizationService: {
        getCustomization: () =>
          function LoadingIndicator() {
            return null;
          },
      },
    },
  };
  const [pmapHandler] = getSopClassHandlerModule({
    servicesManager,
    extensionManager: {},
  });
  const extensionManager = {
    getModuleEntry(id) {
      if (id === SOPClassHandlerId) {
        return pmapHandler;
      }
      if (id === UNSUPPORTED_HANDLER_ID) {
        return {
          name: 'not-supported-display-sets-handler',
          sopClassUids: [],
          getDisplaySetsFromSeries: getDisplaySetsFromUnsupportedSeries,
        };
      }
      throw new Error(`unexpected module ${id}`);
    },
  };
  displaySetService.init(extensionManager, [SOPClassHandlerId]);
  displaySetService.onModeExit();
  return { displaySetService, servicesManager };
}

function rememberSeries(studyUID, seriesUID) {
  DicomMetadataStore.addInstances([
    {
      StudyInstanceUID: studyUID,
      SeriesInstanceUID: seriesUID,
      SOPInstanceUID: uid(),
      SOPClassUID: '1.2.840.10008.5.1.4.1.1.2',
      Modality: 'CT',
    },
  ]);
}

function addReferencedDisplaySet(displaySetService, studyUID, seriesUID, images) {
  const displaySet = {
    displaySetInstanceUID: uid(),
    StudyInstanceUID: studyUID,
    SeriesInstanceUID: seriesUID,
    SOPClassHandlerId: 'test-image',
    images,
    instances: images,
  };
  displaySetService.addDisplaySets(displaySet);
  return displaySet;
}

function pmapDisplaySets(displaySetService, instance) {
  const added = displaySetService.makeDisplaySets([instance]) || [];
  return added.filter(displaySet => displaySet.SOPClassHandlerId === SOPClassHandlerId);
}

function renderMap(servicesManager, displaySet) {
  const viewportGridService = new ViewportGridService({ servicesManager });
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => {
    root.render(
      <PacsAiErrorBoundary context="Viewer layout">
        <div data-testid="study-browser">studies</div>
        <ViewportGridProvider service={viewportGridService}>
          <OHIFCornerstonePMAPViewport
            servicesManager={servicesManager}
            displaySets={[displaySet]}
            viewportOptions={{
              viewportId: 'default',
              orientation: 'axial',
              presentationIds: [],
            }}
            displaySetOptions={[{}]}
          />
        </ViewportGridProvider>
      </PacsAiErrorBoundary>
    );
  });
  return {
    container,
    unmount() {
      act(() => root.unmount());
      container.remove();
    },
  };
}

function expectPaneMessage(container) {
  expect(container.querySelector('[data-testid="pacs-ai-error-fallback"]')).toBeNull();
  expect(container.querySelector('[data-testid="study-browser"]')).not.toBeNull();
  expect(container.querySelector('[data-testid="cornerstone-viewport-mounted"]')).toBeNull();
  const message = container.querySelector('[data-testid="pmap-viewport-message"]');
  expect(message).not.toBeNull();
  expect(message.textContent.trim().length).toBeGreaterThan(0);
}

describe('parametric map display sets', () => {
  let consoleError;

  beforeEach(() => {
    consoleError = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    consoleError.mockRestore();
  });

  test('does not create a map display set when the referenced series is not in the study', () => {
    const { displaySetService } = createHarness();
    const studyUID = uid();
    const created = pmapDisplaySets(displaySetService, pmapInstance(studyUID, uid(), uid()));

    expect(created).toEqual([]);
    expect(
      displaySetService
        .getActiveDisplaySets()
        .some(displaySet => displaySet.SOPClassHandlerId === SOPClassHandlerId)
    ).toBe(false);
  });

  test('creates a map display set when the referenced series is already in the study', () => {
    const { displaySetService } = createHarness();
    const studyUID = uid();
    const referencedSeriesUID = uid();
    rememberSeries(studyUID, referencedSeriesUID);

    const created = pmapDisplaySets(
      displaySetService,
      pmapInstance(studyUID, uid(), referencedSeriesUID)
    );

    expect(created).toHaveLength(1);
    expect(created[0].referencedSeriesInstanceUID).toBe(referencedSeriesUID);
  });

  test('creates a map display set when the referenced display set is already available', () => {
    const { displaySetService } = createHarness();
    const studyUID = uid();
    const referencedSeriesUID = uid();
    rememberSeries(studyUID, referencedSeriesUID);
    addReferencedDisplaySet(displaySetService, studyUID, referencedSeriesUID, [
      referencedImage(referencedSeriesUID),
    ]);

    const created = pmapDisplaySets(
      displaySetService,
      pmapInstance(studyUID, uid(), referencedSeriesUID)
    );

    expect(created).toHaveLength(1);
  });
});

describe('parametric map viewport', () => {
  let consoleError;

  beforeEach(() => {
    consoleError = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    consoleError.mockRestore();
  });

  test('keeps the study browser when the referenced series has no display set', () => {
    const { displaySetService, servicesManager } = createHarness();
    const studyUID = uid();
    const referencedSeriesUID = uid();
    rememberSeries(studyUID, referencedSeriesUID);
    const [displaySet] = pmapDisplaySets(
      displaySetService,
      pmapInstance(studyUID, uid(), referencedSeriesUID)
    );

    const view = renderMap(servicesManager, displaySet);
    expectPaneMessage(view.container);
    view.unmount();
  });

  test('keeps the study browser when a later lookup of the referenced series fails', () => {
    const { displaySetService, servicesManager } = createHarness();
    const studyUID = uid();
    const referencedSeriesUID = uid();
    rememberSeries(studyUID, referencedSeriesUID);
    const referenced = addReferencedDisplaySet(displaySetService, studyUID, referencedSeriesUID, [
      referencedImage(referencedSeriesUID),
    ]);
    const [displaySet] = pmapDisplaySets(
      displaySetService,
      pmapInstance(studyUID, uid(), referencedSeriesUID)
    );
    const getDisplaySetsForSeries = displaySetService.getDisplaySetsForSeries.bind(displaySetService);
    let dropped = false;
    displaySetService.getDisplaySetsForSeries = seriesInstanceUID => {
      const found = getDisplaySetsForSeries(seriesInstanceUID);
      if (!dropped && seriesInstanceUID === referencedSeriesUID && found.length > 0) {
        dropped = true;
        displaySetService.deleteDisplaySet(referenced.displaySetInstanceUID);
      }
      return found;
    };

    const view = renderMap(servicesManager, displaySet);
    expect(view.container.querySelector('[data-testid="pacs-ai-error-fallback"]')).toBeNull();
    expect(view.container.querySelector('[data-testid="study-browser"]')).not.toBeNull();
    view.unmount();
  });

  test.each([
    ['missing', undefined],
    ['empty', []],
  ])('keeps the study browser when shared functional groups are %s', (_label, groups) => {
    const { displaySetService, servicesManager } = createHarness();
    const studyUID = uid();
    const referencedSeriesUID = uid();
    rememberSeries(studyUID, referencedSeriesUID);
    addReferencedDisplaySet(displaySetService, studyUID, referencedSeriesUID, [
      referencedImage(referencedSeriesUID),
    ]);
    const [displaySet] = pmapDisplaySets(
      displaySetService,
      pmapInstance(studyUID, uid(), referencedSeriesUID, groups)
    );

    const view = renderMap(servicesManager, displaySet);
    expectPaneMessage(view.container);
    view.unmount();
  });

  test.each([
    ['missing', [{}]],
    ['empty', [{ PixelMeasuresSequence: [] }]],
  ])('keeps the study browser when pixel measures are %s', (_label, groups) => {
    const { displaySetService, servicesManager } = createHarness();
    const studyUID = uid();
    const referencedSeriesUID = uid();
    rememberSeries(studyUID, referencedSeriesUID);
    addReferencedDisplaySet(displaySetService, studyUID, referencedSeriesUID, [
      referencedImage(referencedSeriesUID),
    ]);
    const [displaySet] = pmapDisplaySets(
      displaySetService,
      pmapInstance(studyUID, uid(), referencedSeriesUID, groups)
    );

    const view = renderMap(servicesManager, displaySet);
    expectPaneMessage(view.container);
    view.unmount();
  });

  test.each([
    ['missing', undefined],
    ['empty', []],
  ])('keeps the study browser when the first referenced image is %s', (_label, images) => {
    const { displaySetService, servicesManager } = createHarness();
    const studyUID = uid();
    const referencedSeriesUID = uid();
    rememberSeries(studyUID, referencedSeriesUID);
    addReferencedDisplaySet(displaySetService, studyUID, referencedSeriesUID, images);
    const [displaySet] = pmapDisplaySets(
      displaySetService,
      pmapInstance(studyUID, uid(), referencedSeriesUID)
    );

    const view = renderMap(servicesManager, displaySet);
    expectPaneMessage(view.container);
    view.unmount();
  });

  test('mounts the volume viewport for a map whose referenced image and measures exist', () => {
    const { displaySetService, servicesManager } = createHarness();
    const studyUID = uid();
    const referencedSeriesUID = uid();
    rememberSeries(studyUID, referencedSeriesUID);
    addReferencedDisplaySet(displaySetService, studyUID, referencedSeriesUID, [
      referencedImage(referencedSeriesUID),
    ]);
    const [displaySet] = pmapDisplaySets(
      displaySetService,
      pmapInstance(studyUID, uid(), referencedSeriesUID)
    );
    displaySet.isLoaded = true;

    const view = renderMap(servicesManager, displaySet);
    expect(view.container.querySelector('[data-testid="pacs-ai-error-fallback"]')).toBeNull();
    expect(view.container.querySelector('[data-testid="study-browser"]')).not.toBeNull();
    expect(view.container.querySelector('[data-testid="cornerstone-viewport-mounted"]')).not.toBeNull();
    expect(view.container.querySelector('[data-testid="pmap-viewport-message"]')).toBeNull();
    view.unmount();
  });
});

describe('default hanging protocol', () => {
  const protocol = getHangingProtocolModule().find(entry => entry.name === 'default').protocol;

  function matchedDisplaySet(displaySets) {
    const hangingProtocolService = new HangingProtocolService({ run() {} }, { services: {} });
    hangingProtocolService.addProtocol(protocol.id, protocol);
    const study = { StudyInstanceUID: displaySets[0].StudyInstanceUID };
    hangingProtocolService.run({ studies: [study], displaySets, activeStudy: study }, protocol.id);
    return hangingProtocolService.getMatchDetails().viewportMatchDetails.get('default').displaySetsInfo[0]
      .displaySetInstanceUID;
  }

  test('selects a parametric map when it is the only series', () => {
    const studyUID = uid();
    const displaySetInstanceUID = uid();
    expect(
      matchedDisplaySet([
        {
          StudyInstanceUID: studyUID,
          SeriesInstanceUID: uid(),
          displaySetInstanceUID,
          SeriesNumber: 1,
          Modality: 'PMAP',
          SOPClassHandlerId: SOPClassHandlerId,
        },
      ])
    ).toBe(displaySetInstanceUID);
  });

  test('selects an image series ahead of a parametric map', () => {
    const studyUID = uid();
    const imageUID = uid();
    expect(
      matchedDisplaySet([
        {
          StudyInstanceUID: studyUID,
          SeriesInstanceUID: uid(),
          displaySetInstanceUID: uid(),
          SeriesNumber: 2,
          Modality: 'PMAP',
          SOPClassHandlerId: SOPClassHandlerId,
        },
        {
          StudyInstanceUID: studyUID,
          SeriesInstanceUID: uid(),
          displaySetInstanceUID: imageUID,
          SeriesNumber: 1,
          Modality: 'CT',
          numImageFrames: 3,
        },
      ])
    ).toBe(imageUID);
  });
});
