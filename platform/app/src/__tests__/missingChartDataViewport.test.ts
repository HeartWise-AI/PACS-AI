import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import dcmjs from 'dcmjs';
import { ErrorBoundary } from 'react-error-boundary';

import {
  classes,
  CommandsManager,
  DicomMetadataStore,
  DisplaySetMessage,
  DisplaySetMessageList,
  DisplaySetService,
  HangingProtocolService,
  WorkflowStepsService,
} from '@ohif/core';
import { chartHandler } from '../../../../extensions/default/src/SOPClassHandlers/chartSOPClassHandler';
import LineChartViewport from '../../../../extensions/default/src/Components/LineChartViewport/LineChartViewport';
import getHangingProtocolModule from '../../../../extensions/cornerstone-dynamic-volume/src/getHangingProtocolModule';
import getWorkflowSettings from '../../../../modes/preclinical-4d/src/getWorkflowSettings';
import getStudies from '../routes/Mode/studiesList';

jest.mock('@ohif/ui-next', () => {
  const React = require('react');
  return {
    LineChart: function LineChart({ series }) {
      const labels = Array.isArray(series)
        ? series.map(item => item && item.label).filter(Boolean).join(',')
        : '';
      return React.createElement('div', { 'data-testid': 'line-chart' }, labels);
    },
  };
});

const { DicomMetaDictionary } = dcmjs.data;

const CHART_SOP_CLASS_UID = '1.9.451.13215.7.3.2.7.6.1';
const CHART_HANDLER_ID = '@ohif/extension-default.sopClassHandlerModule.chart';
const UNSUPPORTED_HANDLER_ID =
  '@ohif/extension-default.sopClassHandlerModule.not-supported-display-sets-handler';

const GENERATED_SERIES_LABEL = 'Synthetic ROI';

let sequence = 0;
const roots: Root[] = [];

function nextIds() {
  sequence += 1;
  const stem = `1.2.840.10008.999.${sequence}`;
  return {
    StudyInstanceUID: `${stem}.1`,
    SeriesInstanceUID: `${stem}.2`,
    SOPInstanceUID: `${stem}.3`,
  };
}

function usableChartData(label = GENERATED_SERIES_LABEL) {
  return {
    series: [
      {
        label,
        points: [
          [0, 1],
          [1, 2],
        ],
        color: '#ffffff',
      },
    ],
    axis: {
      x: { label: 'Time (s)' },
      y: { label: 'Vl (Bq/ml)' },
    },
  };
}

function isUsableChartData(chartData) {
  return Boolean(
    chartData && chartData.axis && chartData.axis.x && chartData.axis.y && Array.isArray(chartData.series)
  );
}

/**
 * DICOM JSON as a DICOMweb metadata response would deliver it, then the same
 * naturalizeDataset call the DICOMweb data source applies before INSTANCES_ADDED.
 */
function storedChartInstance(overrides: Record<string, unknown> = {}) {
  const ids = nextIds();
  const authored = {
    SOPClassUID: CHART_SOP_CLASS_UID,
    Modality: 'CHT',
    SeriesNumber: '1',
    SeriesDescription: 'Archived chart',
    ...ids,
    ...overrides,
  };
  const dicomJson = DicomMetaDictionary.denaturalizeDataset({ ...authored });
  const stored = DicomMetaDictionary.naturalizeDataset(dicomJson);
  return stored;
}

function chartDisplaySet(instance) {
  return {
    Modality: 'CHT',
    SeriesNumber: instance.SeriesNumber,
    SOPClassUID: instance.SOPClassUID,
    SOPClassHandlerId: CHART_HANDLER_ID,
    StudyInstanceUID: instance.StudyInstanceUID,
    SeriesInstanceUID: instance.SeriesInstanceUID,
    instance,
    instances: [instance],
    unsupported: false,
  };
}

// Same display-set construction as getDisplaySetsFromUnsupportedSeries. That module's
// ImageSet import is a deep `@ohif/core/src/...` path this Jest project does not resolve.
function getDisplaySetsFromUnsupportedSeries(instances) {
  const { ImageSet } = classes;
  const imageSet = new ImageSet(instances);
  const messages = new DisplaySetMessageList();
  const instance = instances[0];

  if (!instances.length) {
    messages.addMessage(DisplaySetMessage.CODES.NO_VALID_INSTANCES);
  } else {
    const sopClassUid = instance.SOPClassUID;
    if (sopClassUid) {
      messages.addMessage(DisplaySetMessage.CODES.UNSUPPORTED_SOP_CLASS_UID, {
        sopClassUid,
      });
    } else {
      messages.addMessage(DisplaySetMessage.CODES.MISSING_SOP_CLASS_UID);
    }
  }

  imageSet.setAttributes({
    displaySetInstanceUID: imageSet.uid,
    SeriesDate: instance.SeriesDate,
    SeriesTime: instance.SeriesTime,
    SeriesInstanceUID: instance.SeriesInstanceUID,
    StudyInstanceUID: instance.StudyInstanceUID,
    SeriesNumber: instance.SeriesNumber || 0,
    FrameRate: instance.FrameTime,
    SOPClassUID: instance.SOPClassUID,
    SeriesDescription: instance.SeriesDescription || '',
    Modality: instance.Modality,
    instances,
    instance: instances[instance.length - 1],
    unsupported: true,
    SOPClassHandlerId: 'unsupported',
    isReconstructable: false,
    messages,
  });
  return [imageSet];
}

function createExtensionManager() {
  const chartModule = {
    name: chartHandler.name,
    sopClassUids: chartHandler.sopClassUids,
    getDisplaySetsFromSeries: chartHandler.getDisplaySetsFromSeries,
    id: CHART_HANDLER_ID,
  };
  const unsupportedModule = {
    name: 'not-supported-display-sets-handler',
    sopClassUids: [],
    getDisplaySetsFromSeries: getDisplaySetsFromUnsupportedSeries,
    id: UNSUPPORTED_HANDLER_ID,
  };
  const modules = {
    [CHART_HANDLER_ID]: chartModule,
    [UNSUPPORTED_HANDLER_ID]: unsupportedModule,
  };
  return {
    getModuleEntry: (id: string) => modules[id],
  };
}

function hangableChartDisplaySets(displaySetService: DisplaySetService) {
  return displaySetService
    .getActiveDisplaySets()
    .filter(displaySet => displaySet.Modality === 'CHT' && !displaySet.unsupported);
}

function ingestInstances(displaySetService: DisplaySetService, instances, madeInClient = false) {
  const unsubscribers = [];
  const { unsubscribe } = DicomMetadataStore.subscribe(
    DicomMetadataStore.EVENTS.INSTANCES_ADDED,
    ({ StudyInstanceUID, SeriesInstanceUID, madeInClient: fromEvent = false }) => {
      const seriesMetadata = DicomMetadataStore.getSeries(StudyInstanceUID, SeriesInstanceUID);
      displaySetService.makeDisplaySets(seriesMetadata.instances, { madeInClient: fromEvent });
    }
  );
  unsubscribers.push(unsubscribe);

  const [first] = instances;
  DicomMetadataStore.addSeriesMetadata(
    [
      {
        StudyInstanceUID: first.StudyInstanceUID,
        StudyDescription: first.StudyDescription,
        SeriesInstanceUID: first.SeriesInstanceUID,
        SeriesDescription: first.SeriesDescription,
        SeriesNumber: first.SeriesNumber,
        SeriesTime: first.SeriesTime,
        SOPClassUID: first.SOPClassUID,
        Modality: first.Modality,
      },
    ],
    madeInClient
  );
  DicomMetadataStore.addInstances(instances, madeInClient);

  return () => unsubscribers.forEach(unsubscribe => unsubscribe());
}

function renderInRouteBoundary(displaySets) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  roots.push(root);

  act(() => {
    root.render(
      React.createElement(
        ErrorBoundary,
        {
          fallbackRender: () => React.createElement('div', { 'data-testid': 'route-error' }),
        },
        React.createElement(
          'div',
          { 'data-testid': 'study-view' },
          displaySets
            ? React.createElement(LineChartViewport, { displaySets })
            : React.createElement('div', { 'data-testid': 'empty-viewport' })
        )
      )
    );
  });

  return container;
}

function studyRemains(container: HTMLElement) {
  return container.querySelector('[data-testid="study-view"]');
}

function routeError(container: HTMLElement) {
  return container.querySelector('[data-testid="route-error"]');
}

function chartLabels(container: HTMLElement) {
  return container.querySelector('[data-testid="line-chart"]')?.textContent ?? null;
}

function expectStudyStays(container: HTMLElement) {
  expect(studyRemains(container)).not.toBeNull();
  expect(routeError(container)).toBeNull();
}

describe('missing chart data in the preclinical 4D chart viewport', () => {
  let displaySetService: DisplaySetService;
  let hangingProtocolService: HangingProtocolService;
  let commandsManager: CommandsManager;
  let servicesManager;
  let extensionManager;

  beforeEach(() => {
    extensionManager = createExtensionManager();
    displaySetService = new DisplaySetService();
    displaySetService.init(extensionManager, [CHART_HANDLER_ID]);
    commandsManager = new CommandsManager();
    commandsManager.createContext('default');
    servicesManager = {
      services: {
        displaySetService,
        toolbarService: {
          sections: {
            primary: 'primary',
            dynamicToolbox: 'dynamic-toolbox',
          },
          clearButtonSection() {},
          updateSection() {},
        },
        panelService: {
          setPanels() {},
        },
      },
    };
    hangingProtocolService = new HangingProtocolService(commandsManager, servicesManager);
    servicesManager.services.hangingProtocolService = hangingProtocolService;
    const { name, protocol } = getHangingProtocolModule()[0];
    hangingProtocolService.addProtocol(name, JSON.parse(JSON.stringify(protocol)));
  });

  afterEach(() => {
    while (roots.length) {
      const root = roots.pop();
      act(() => {
        root.unmount();
      });
    }
    document.body.innerHTML = '';
  });

  it('renders a chart display set that has an axis and a series array', () => {
    const instance = storedChartInstance();
    instance.chartData = usableChartData('Usable ROI');
    const container = renderInRouteBoundary([chartDisplaySet(instance)]);

    expectStudyStays(container);
    expect(chartLabels(container)).toBe('Usable ROI');
  });

  it('does not let a stored CHT instance without usable chart data replace the study view', () => {
    const stored = storedChartInstance();
    expect(stored.SOPClassUID).toBe(CHART_SOP_CLASS_UID);
    expect(stored.Modality).toBe('CHT');
    expect(stored.chartData).toBeUndefined();
    expect(Number(stored.SeriesNumber)).toBeLessThan(100);

    const shapes = [
      stored,
      { ...stored, chartData: null },
      { ...stored, chartData: {} },
      { ...stored, chartData: { series: [] } },
      { ...stored, chartData: { axis: {}, series: [] } },
      { ...stored, chartData: { axis: { y: { label: 'Vl' } }, series: [] } },
      { ...stored, chartData: { axis: { x: { label: 'Time' } }, series: [] } },
      {
        ...stored,
        chartData: {
          axis: { x: { label: 'Time' }, y: { label: 'Vl' } },
          series: { label: 'not-an-array' },
        },
      },
    ];

    shapes.forEach(instance => {
      const container = renderInRouteBoundary([chartDisplaySet(instance)]);
      expect(isUsableChartData(instance.chartData)).toBe(false);
      expectStudyStays(container);
      expect(chartLabels(container)).toBeNull();
    });
  });

  it('does not create a hangable chart display set for a CHT instance without usable chart data', () => {
    const badInstances = [
      storedChartInstance(),
      Object.assign(storedChartInstance(), { chartData: null }),
      Object.assign(storedChartInstance(), { chartData: {} }),
      Object.assign(storedChartInstance(), { chartData: { series: [] } }),
      Object.assign(storedChartInstance(), { chartData: { axis: { x: { label: 'Time' } }, series: [] } }),
      Object.assign(storedChartInstance(), {
        chartData: {
          axis: { x: { label: 'Time' }, y: { label: 'Vl' } },
          series: { label: 'not-an-array' },
        },
      }),
    ];

    badInstances.forEach(instance => {
      const release = ingestInstances(displaySetService, [instance], false);
      expect(hangableChartDisplaySets(displaySetService)).toEqual([]);
      release();
    });

    const usable = storedChartInstance({ SeriesNumber: '100' });
    usable.chartData = usableChartData();
    const release = ingestInstances(displaySetService, [usable], true);
    const hangable = hangableChartDisplaySets(displaySetService);
    expect(hangable).toHaveLength(1);
    expect(hangable[0].instance.chartData.series[0].label).toBe(GENERATED_SERIES_LABEL);
    release();
  });

  function enterKineticAnalysis(generatedInstance) {
    commandsManager.registerCommand('default', 'updateSegmentationsChartDisplaySet', () => {
      if (!generatedInstance) {
        return;
      }

      DicomMetadataStore.addSeriesMetadata(
        [
          {
            StudyInstanceUID: generatedInstance.StudyInstanceUID,
            StudyDescription: generatedInstance.StudyDescription,
            SeriesInstanceUID: generatedInstance.SeriesInstanceUID,
            SeriesDescription: generatedInstance.SeriesDescription,
            SeriesNumber: generatedInstance.SeriesNumber,
            SeriesTime: generatedInstance.SeriesTime,
            SOPClassUID: generatedInstance.SOPClassUID,
            Modality: generatedInstance.Modality,
          },
        ],
        true
      );
      DicomMetadataStore.addInstances([generatedInstance], true);

      displaySetService
        .getActiveDisplaySets()
        .filter(displaySet => displaySet.Modality === 'CHT')
        .forEach(displaySet => {
          const alreadyKnown = hangingProtocolService.displaySets.some(
            known => known.displaySetInstanceUID === displaySet.displaySetInstanceUID
          );
          if (!alreadyKnown) {
            hangingProtocolService.displaySets.push(displaySet);
          }
        });
    });
    commandsManager.registerCommand(
      'default',
      'setHangingProtocol',
      ({ protocolId, stageId, stageIndex }) => {
        hangingProtocolService.setProtocol(protocolId, { stageId, stageIndex });
      }
    );

    const workflowStepsService = new WorkflowStepsService(
      extensionManager,
      commandsManager,
      servicesManager
    );
    const { steps } = getWorkflowSettings({ servicesManager });
    workflowStepsService.addWorkflowSteps(steps);
    workflowStepsService.setActiveWorkflowStep('kineticAnalysis');
  }

  function seedProtocol(studyInstanceUID: string) {
    const studies = getStudies([studyInstanceUID], displaySetService.getActiveDisplaySets());
    hangingProtocolService.run(
      {
        studies,
        activeStudy: studies[0],
        displaySets: [...displaySetService.getActiveDisplaySets()],
      },
      'default4D',
      { stageId: 'dataPreparation' }
    );
  }

  function matchedChartDisplaySet() {
    const match = hangingProtocolService.viewportMatchDetails.get('seriesChart');
    const displaySetInstanceUID = match?.displaySetsInfo?.[0]?.displaySetInstanceUID;
    if (!displaySetInstanceUID) {
      return null;
    }
    return displaySetService.getDisplaySetByUID(displaySetInstanceUID);
  }

  it('keeps the study mounted when kinetic analysis hangs a stored CHT instance with no chart data', () => {
    const stored = storedChartInstance();
    const release = ingestInstances(displaySetService, [stored], false);
    seedProtocol(stored.StudyInstanceUID);
    enterKineticAnalysis(null);

    const matched = matchedChartDisplaySet();
    const container = renderInRouteBoundary(matched ? [matched] : null);

    expectStudyStays(container);
    expect(chartLabels(container)).toBeNull();
    release();
  });

  it('hangs the session chart instead of a stored CHT instance with a lower series number', () => {
    const stored = storedChartInstance();
    const release = ingestInstances(displaySetService, [stored], false);
    seedProtocol(stored.StudyInstanceUID);

    const generated = {
      SOPClassUID: CHART_SOP_CLASS_UID,
      Modality: 'CHT',
      SOPInstanceUID: `${stored.StudyInstanceUID}.9`,
      SeriesInstanceUID: `${stored.StudyInstanceUID}.8`,
      StudyInstanceUID: stored.StudyInstanceUID,
      StudyDescription: stored.StudyDescription,
      SeriesNumber: 100,
      SeriesDescription: 'Segmentation chart series data',
      SeriesDate: '20260101',
      SeriesTime: '000000',
      chartData: usableChartData(),
    };

    enterKineticAnalysis(generated);

    const matched = matchedChartDisplaySet();
    const container = renderInRouteBoundary(matched ? [matched] : null);

    expectStudyStays(container);
    expect(chartLabels(container)).toBe(GENERATED_SERIES_LABEL);
    expect(Number(matched?.SeriesNumber)).toBe(100);
    release();
  });
});
