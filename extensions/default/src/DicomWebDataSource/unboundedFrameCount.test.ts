import fs from 'fs';
import path from 'path';
import { TextDecoder, TextEncoder } from 'util';
import dcmjs from 'dcmjs';
import OHIF, { DicomMetadataStore, classes } from '@ohif/core';

jest.mock('@ohif/ui-next', () => ({
  ActiveThemeProvider: () => null,
}));

jest.mock('@cornerstonejs/dicom-image-loader', () => ({
  __esModule: true,
  default: {
    wadouri: {
      fileManager: {
        add: jest.fn(() => 'dicomfile:9'),
        remove: jest.fn(),
      },
      dataSetCacheManager: {
        isLoaded: jest.fn(() => false),
        unload: jest.fn(),
      },
    },
    prefetchPart10Instance: jest.fn(),
  },
}));

import { createDicomWebApi } from './index';
import extensionInit from '../init';
import {
  registerNaturalizedDatasetForLocalWadouri,
  releaseLocalWadouriRegistrations,
} from '../utils/registerNaturalizedDatasetForLocalWadouri';

if (typeof global.TextEncoder === 'undefined') {
  global.TextEncoder = TextEncoder as typeof global.TextEncoder;
}
if (typeof global.TextDecoder === 'undefined') {
  global.TextDecoder = TextDecoder as typeof global.TextDecoder;
}

/**
 * Eager per-frame work for one instance. A clinical cine of a few hundred
 * frames is registered in full. Anything above this ceiling must not be
 * walked one entry per declared frame.
 */
const MAX_EAGER_FRAMES = 4096;
const CLINICAL_FRAMES = 512;
const DECLARED_FRAMES = 100000;

const metadataProvider = classes.MetadataProvider;
const { naturalizeDataset } = dcmjs.data.DicomMetaDictionary;

const WADO_ROOT = 'http://127.0.0.1/dicomweb';

type StudyPayload = {
  series: Record<string, { vr: string; Value: string[] }>[];
  instances: Record<string, { vr: string; Value?: string[] }>[];
};

const studies = new Map<string, StudyPayload>();
const requestedUrls: string[] = [];

function tag(vr: string, value: string) {
  return { vr, Value: [value] };
}

function seriesMetadata(studyUID: string, seriesUID: string, modality: string) {
  return {
    '0020000D': tag('UI', studyUID),
    '0020000E': tag('UI', seriesUID),
    '00080060': tag('CS', modality),
    '0008103E': tag('LO', 'Synthetic'),
    '00200011': tag('IS', '1'),
    '00080021': tag('DA', '20200101'),
    '00080031': tag('TM', '120000'),
  };
}

function instanceMetadata(options: {
  studyUID: string;
  seriesUID: string;
  sopUID: string;
  frames: number;
  modality: string;
  sopClassUID: string;
}) {
  return {
    '00080016': tag('UI', options.sopClassUID),
    '00080018': tag('UI', options.sopUID),
    '00080060': tag('CS', options.modality),
    '0020000D': tag('UI', options.studyUID),
    '0020000E': tag('UI', options.seriesUID),
    '00200013': tag('IS', '1'),
    '00280008': tag('IS', String(options.frames)),
  };
}

class MetadataResponse {
  readyState = 0;
  status = 0;
  response: unknown = null;
  responseType = '';
  withCredentials = false;
  onreadystatechange: (() => void) | null = null;
  onloadstart: (() => void) | null = null;
  onloadend: (() => void) | null = null;
  private url = '';

  open(_method: string, url: string) {
    this.url = url;
  }

  setRequestHeader() {}

  getResponseHeader(name: string) {
    return name.toLowerCase() === 'content-type' ? 'application/dicom+json' : null;
  }

  send() {
    requestedUrls.push(this.url);
    const studyUID = this.url.match(/\/studies\/([^/?]+)/)?.[1];
    const payload = studyUID ? studies.get(decodeURIComponent(studyUID)) : undefined;
    if (!payload) {
      throw new Error(`No synthetic study for ${this.url}`);
    }

    const body = this.url.includes('/metadata')
      ? JSON.stringify(payload.instances)
      : JSON.stringify(payload.series);
    this.status = 200;
    this.readyState = 4;
    this.response = this.responseType === 'json' ? JSON.parse(body) : body;
    this.onreadystatechange?.();
  }
}

function loadProductDataSourceConfig() {
  (window as unknown as { _env_: { APP_PUBLIC_API_URL: string } })._env_ = {
    APP_PUBLIC_API_URL: 'http://127.0.0.1/api',
  };
  const configPath = path.join(__dirname, '../../../../pacs-ai/config/pacs-ai.js');
  window.eval(fs.readFileSync(configPath, 'utf8'));
  const config = (window as unknown as { config: { dataSources: { configuration: Record<string, unknown> }[] } })
    .config;
  return config.dataSources[0].configuration;
}

function createProductDataSource() {
  const configuration = loadProductDataSourceConfig();
  const dataSource = createDicomWebApi(configuration, {
    services: {
      userAuthenticationService: {
        getAuthorizationHeader: () => ({}),
      },
    },
  });
  dataSource.initialize({ params: {}, query: new URLSearchParams() });
  return { dataSource, configuration };
}

async function retrieveSeries(dataSource, studyUID: string) {
  const wrappers = await dataSource.retrieve.series.metadata({
    StudyInstanceUID: studyUID,
    returnPromises: true,
  });
  expect(Array.isArray(wrappers)).toBe(true);
  await wrappers[0].start();
}

describe('unbounded Number of Frames during study load', () => {
  const originalXHR = global.XMLHttpRequest;

  beforeEach(() => {
    studies.clear();
    requestedUrls.length = 0;
    global.XMLHttpRequest = MetadataResponse as unknown as typeof XMLHttpRequest;
    jest.spyOn(metadataProvider, 'addImageIdToUIDs');
  });

  afterEach(() => {
    global.XMLHttpRequest = originalXHR;
    jest.restoreAllMocks();
  });

  it('registers one metadata record per frame for a clinical cine', async () => {
    const { dataSource, configuration } = createProductDataSource();
    expect(configuration.enableStudyLazyLoad).toBe(true);
    expect(configuration.staticWado).toBe(true);
    expect(configuration.imageRendering).toBe('wadors');

    const studyUID = '1.2.840.10008.1.1.512';
    const seriesUID = '1.2.840.10008.1.1.512.1';
    const sopUID = '1.2.840.10008.1.1.512.1.1';
    studies.set(studyUID, {
      series: [seriesMetadata(studyUID, seriesUID, 'XA')],
      instances: [
        instanceMetadata({
          studyUID,
          seriesUID,
          sopUID,
          frames: CLINICAL_FRAMES,
          modality: 'XA',
          sopClassUID: '1.2.840.10008.5.1.4.1.1.12.1',
        }),
      ],
    });

    await retrieveSeries(dataSource, studyUID);

    const stored = DicomMetadataStore.getInstance(studyUID, seriesUID, sopUID);
    expect(stored).toBeTruthy();
    expect(Number(stored.NumberOfFrames)).toBe(CLINICAL_FRAMES);
    expect(metadataProvider.addImageIdToUIDs).toHaveBeenCalledTimes(CLINICAL_FRAMES);
    expect(requestedUrls.some(url => url.includes('/metadata'))).toBe(true);

    const imageIds = dataSource.getImageIdsForDisplaySet({ images: [stored] });
    expect(imageIds).toHaveLength(CLINICAL_FRAMES);
    expect(imageIds[imageIds.length - 1]).toContain(`/frames/${CLINICAL_FRAMES}`);
  });

  it('does not walk a declared frame count above the eager ceiling', async () => {
    const { dataSource } = createProductDataSource();
    const studyUID = '1.2.840.10008.1.1.100000';
    const seriesUID = '1.2.840.10008.1.1.100000.1';
    const sopUID = '1.2.840.10008.1.1.100000.1.1';
    studies.set(studyUID, {
      series: [seriesMetadata(studyUID, seriesUID, 'XA')],
      instances: [
        instanceMetadata({
          studyUID,
          seriesUID,
          sopUID,
          frames: DECLARED_FRAMES,
          modality: 'XA',
          sopClassUID: '1.2.840.10008.5.1.4.1.1.12.1',
        }),
      ],
    });

    await retrieveSeries(dataSource, studyUID);

    const stored = DicomMetadataStore.getInstance(studyUID, seriesUID, sopUID);
    expect(stored).toBeTruthy();
    expect(Number(stored.NumberOfFrames)).toBe(DECLARED_FRAMES);

    const registrations = (metadataProvider.addImageIdToUIDs as jest.Mock).mock.calls;
    expect(registrations.length).toBeLessThanOrEqual(MAX_EAGER_FRAMES);
    expect(registrations.some(call => String(call[0]).includes(`/frames/${DECLARED_FRAMES}`))).toBe(
      false
    );

    const imageIds = dataSource.getImageIdsForDisplaySet({ images: [stored] });
    expect(imageIds.length).toBeLessThanOrEqual(MAX_EAGER_FRAMES);
    expect(imageIds.some(id => id.includes(`/frames/${DECLARED_FRAMES}`))).toBe(false);
  });

  it('does not expand one display-set image id per frame above the eager ceiling', () => {
    const { dataSource } = createProductDataSource();
    const naturalized = naturalizeDataset(
      instanceMetadata({
        studyUID: '1.2.840.10008.1.1.100000',
        seriesUID: '1.2.840.10008.1.1.100000.2',
        sopUID: '1.2.840.10008.1.1.100000.2.1',
        frames: DECLARED_FRAMES,
        modality: 'XA',
        sopClassUID: '1.2.840.10008.5.1.4.1.1.12.1',
      })
    );

    const imageIds = dataSource.getImageIdsForDisplaySet({ images: [naturalized] });

    expect(imageIds.length).toBeLessThanOrEqual(MAX_EAGER_FRAMES);
    expect(imageIds.some(id => id.includes(`/frames/${DECLARED_FRAMES}`))).toBe(false);
  });
});

describe('radiotherapy dose scaling walks Number of Frames', () => {
  beforeAll(() => {
    (window as unknown as { _env_: { APP_PUBLIC_API_URL: string } })._env_ = {
      APP_PUBLIC_API_URL: 'http://127.0.0.1/api',
    };
    const configPath = path.join(__dirname, '../../../../pacs-ai/config/pacs-ai.js');
    window.eval(fs.readFileSync(configPath, 'utf8'));

    extensionInit({
      servicesManager: {
        services: {
          toolbarService: {
            registerEventForToolbarUpdate: () => {},
            subscribe: () => {},
            EVENTS: { TOOL_BAR_MODIFIED: 'toolbar-modified' },
          },
          cineService: { EVENTS: { CINE_STATE_CHANGED: 'cine' } },
          viewportGridService: { EVENTS: {} },
          hangingProtocolService: { addCustomAttribute: () => {} },
        },
      },
      commandsManager: { run: () => {} },
      hotkeysManager: { subscribe: () => ({ unsubscribe() {} }) },
      serviceProvidersManager: { registerProvider: () => {} },
      appConfig: (window as unknown as { config: unknown }).config,
    });
  });

  beforeEach(() => {
    jest.spyOn(metadataProvider, 'addCustomMetadata');
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  function addDoseInstance(frames: number, suffix: string) {
    const studyUID = `1.2.840.10008.1.2.${suffix}`;
    const seriesUID = `${studyUID}.1`;
    const sopUID = `${seriesUID}.1`;
    const naturalized = naturalizeDataset(
      instanceMetadata({
        studyUID,
        seriesUID,
        sopUID,
        frames,
        modality: 'RTDOSE',
        sopClassUID: '1.2.840.10008.5.1.4.1.1.481.2',
      })
    );
    naturalized.imageId = `wadors:${WADO_ROOT}/studies/${studyUID}/series/${seriesUID}/instances/${sopUID}/frames/1`;
    naturalized.DoseGridScaling = '1';
    DicomMetadataStore.addInstances([naturalized]);
    return { studyUID, seriesUID, sopUID };
  }

  it('adds a scaling module for every frame of a small dose grid', () => {
    addDoseInstance(40, '40');
    expect(metadataProvider.addCustomMetadata).toHaveBeenCalledTimes(40);
  });

  it('does not add one scaling module per frame when the declared count is unbounded', () => {
    addDoseInstance(DECLARED_FRAMES, '100000');
    const calls = (metadataProvider.addCustomMetadata as jest.Mock).mock.calls;
    expect(calls.length).toBeLessThanOrEqual(MAX_EAGER_FRAMES);
    expect(calls.some(call => String(call[0]).includes(`/frames/${DECLARED_FRAMES}`))).toBe(false);
  });
});

describe('local wadouri registration walks Number of Frames', () => {
  beforeEach(() => {
    jest.spyOn(OHIF.log, 'debug').mockImplementation(() => {});
    jest.spyOn(metadataProvider, 'addImageIdToUIDs');
  });

  afterEach(() => {
    releaseLocalWadouriRegistrations();
    jest.restoreAllMocks();
  });

  function pixelInstance(frames: number, suffix: string) {
    const studyUID = `1.2.840.10008.1.3.${suffix}`;
    const naturalized = naturalizeDataset(
      instanceMetadata({
        studyUID,
        seriesUID: `${studyUID}.1`,
        sopUID: `${studyUID}.1.1`,
        frames,
        modality: 'XA',
        sopClassUID: '1.2.840.10008.5.1.4.1.1.12.1',
      })
    );
    naturalized._meta = {
      TransferSyntaxUID: { vr: 'UI', Value: ['1.2.840.10008.1.2.1'] },
    };
    naturalized.PixelData = new ArrayBuffer(8);
    naturalized.PatientID = 'SYNTHETIC';
    return naturalized;
  }

  it('registers each frame of a small multiframe instance', () => {
    registerNaturalizedDatasetForLocalWadouri(pixelInstance(24, '24'));
    expect(metadataProvider.addImageIdToUIDs).toHaveBeenCalledTimes(24);
  });

  it('does not register one image id per frame when the declared count is unbounded', () => {
    registerNaturalizedDatasetForLocalWadouri(pixelInstance(DECLARED_FRAMES, '100000'));
    const calls = (metadataProvider.addImageIdToUIDs as jest.Mock).mock.calls;
    expect(calls.length).toBeLessThanOrEqual(MAX_EAGER_FRAMES);
    expect(calls.some(call => String(call[0]).includes(`frame=${DECLARED_FRAMES}`))).toBe(false);
  });
});
