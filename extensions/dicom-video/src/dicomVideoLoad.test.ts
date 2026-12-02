import { classes, DicomMetadataStore, DisplaySetService } from '@ohif/core';
import { metaData } from '@cornerstonejs/core';
import getDirectURL from '../../default/src/utils/getDirectURL';
import { getRenderedURL } from '../../default/src/DicomWebDataSource/retrieveRendered';
import getWADORSImageId from '../../default/src/DicomWebDataSource/utils/getWADORSImageId';
import { LegacyViewportBackend } from '../../cornerstone/src/services/ViewportService/backends/LegacyViewportBackend';
import getSopClassHandlerModule from './getSopClassHandlerModule';

jest.mock('@ohif/i18n', () => ({
  __esModule: true,
  default: { t: (key: string) => key },
}));

const WADO_ROOT = 'https://archive.example/api/proxy/orthanc/dicom-web';
const SESSION_AUTHORIZATION = 'Bearer placeholder-session-token';

const EXPLICIT_VR_LE = '1.2.840.10008.1.2.1';
const JPEG_BASELINE = '1.2.840.10008.1.2.4.50';
const MPEG4_AVC = '1.2.840.10008.1.2.4.102';
const HEVC_MAIN = '1.2.840.10008.1.2.4.107';

const SECONDARY_CAPTURE = '1.2.840.10008.5.1.4.1.1.7';
const MULTIFRAME_TRUE_COLOR_SC = '1.2.840.10008.5.1.4.1.1.7.4';
const VIDEO_PHOTOGRAPHIC = '1.2.840.10008.5.1.4.1.1.77.1.4.1';
const VIDEO_ENDOSCOPIC = '1.2.840.10008.5.1.4.1.1.77.1.1.1';
const VIDEO_MICROSCOPIC = '1.2.840.10008.5.1.4.1.1.77.1.2.1';

const VIDEO_HANDLER_ID = '@ohif/extension-dicom-video.sopClassHandlerModule.dicom-video';
const STACK_HANDLER_ID = '@ohif/extension-default.sopClassHandlerModule.stack';

const directConfig = { wadoRoot: WADO_ROOT, singlepart: 'bulkdata,video' };

type FetchResult = { status: number; body: string };

let fetchResult: FetchResult = { status: 200, body: 'not-a-video' };
let mediaDecodeFails = true;
const assignedVideoSources: string[] = [];

function directURL(params) {
  return getDirectURL(directConfig, params);
}

function createDataSource() {
  const retrieve = {
    directURL,
    renderedURL: (params, options) =>
      getRenderedURL({
        config: { wadoRoot: WADO_ROOT },
        getAuthorizationHeader: () => ({ Authorization: SESSION_AUTHORIZATION }),
        retrieve: { directURL },
      })(params, options),
  };
  return { retrieve };
}

const dataSource = createDataSource();
const extensionManager = {
  getActiveDataSource: () => [dataSource],
  getModuleEntry: (id: string) => modules[id],
};
const [videoHandler] = getSopClassHandlerModule({
  servicesManager: {},
  extensionManager,
});

const stackHandler = {
  name: 'stack',
  sopClassUids: [
    SECONDARY_CAPTURE,
    MULTIFRAME_TRUE_COLOR_SC,
    VIDEO_PHOTOGRAPHIC,
    VIDEO_ENDOSCOPIC,
    VIDEO_MICROSCOPIC,
  ],
  getDisplaySetsFromSeries(instances) {
    return instances.map(instance => ({
      SOPClassHandlerId: STACK_HANDLER_ID,
      displaySetInstanceUID: `stack-${instance.SOPInstanceUID}`,
      instances: [instance],
      viewportType: 'stack',
      imageIds: [instance.imageId],
    }));
  },
};

const modules = {
  [VIDEO_HANDLER_ID]: videoHandler,
  [STACK_HANDLER_ID]: stackHandler,
};

let sopSerial = 0;

function buildInstance(overrides: Record<string, unknown> = {}) {
  sopSerial += 1;
  const instance: Record<string, unknown> = {
    StudyInstanceUID: `1.2.826.0.1.3680043.10.${sopSerial}`,
    SeriesInstanceUID: `1.2.826.0.1.3680043.11.${sopSerial}`,
    SOPInstanceUID: `1.2.826.0.1.3680043.12.${sopSerial}`,
    SOPClassUID: VIDEO_ENDOSCOPIC,
    Modality: 'ES',
    NumberOfFrames: 90,
    Rows: 480,
    Columns: 640,
    TransferSyntaxUID: MPEG4_AVC,
    SeriesDescription: 'clip',
    SeriesNumber: 1,
    ...overrides,
  };
  instance.imageId = getWADORSImageId(instance, { wadoRoot: WADO_ROOT });
  return instance;
}

function makeDisplaySets(instance) {
  DicomMetadataStore.addInstances([instance]);
  const service = new DisplaySetService();
  service.init(extensionManager, [VIDEO_HANDLER_ID, STACK_HANDLER_ID]);
  return service.makeDisplaySetForInstances([instance], {});
}

function videoSourcesPointAtArchive(sources: string[]) {
  return sources.some(source => source.startsWith(WADO_ROOT) || source.includes('/dicom-web/'));
}

describe('DICOM video display load', () => {
  beforeAll(() => {
    let blobSerial = 0;
    URL.createObjectURL = () => {
      blobSerial += 1;
      return `blob:video-${blobSerial}`;
    };
    URL.revokeObjectURL = () => {};

    metaData.addProvider(classes.MetadataProvider.get.bind(classes.MetadataProvider), 9999);

    Object.defineProperty(HTMLMediaElement.prototype, 'currentTime', {
      configurable: true,
      get() {
        return this._currentTime || 0;
      },
      set(value: number) {
        this._currentTime = value;
      },
    });
    Object.defineProperty(HTMLMediaElement.prototype, 'paused', {
      configurable: true,
      get() {
        return true;
      },
    });

    const srcDescriptor = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'src');
    Object.defineProperty(HTMLMediaElement.prototype, 'src', {
      configurable: true,
      get() {
        return srcDescriptor.get.call(this);
      },
      set(value: string) {
        assignedVideoSources.push(String(value));
        srcDescriptor.set.call(this, value);
        // Network and decode failures are asynchronous: the player adds its
        // listeners after assigning src, in the same turn.
        queueMicrotask(() => {
          const url = String(value);
          const archiveUrl = url.startsWith('http:') || url.startsWith('https:');
          if (archiveUrl || mediaDecodeFails) {
            this.dispatchEvent(new Event('error'));
            return;
          }
          Object.defineProperty(this, 'videoWidth', { configurable: true, value: 640 });
          Object.defineProperty(this, 'videoHeight', { configurable: true, value: 480 });
          Object.defineProperty(this, 'duration', { configurable: true, value: 3 });
          this.dispatchEvent(new Event('loadedmetadata'));
        });
      },
    });

    HTMLCanvasElement.prototype.getContext = () =>
      ({
        resetTransform() {},
        clearRect() {},
        transform() {},
        drawImage() {},
        fillRect() {},
        getImageData: () => ({ data: new Uint8ClampedArray(4) }),
        canvas: {},
      }) as unknown as CanvasRenderingContext2D;
  });

  beforeEach(() => {
    assignedVideoSources.length = 0;
    fetchResult = { status: 200, body: 'not-a-video' };
    mediaDecodeFails = true;
    global.fetch = jest.fn(async () => ({
      ok: fetchResult.status >= 200 && fetchResult.status < 300,
      status: fetchResult.status,
      blob: async () => new Blob([fetchResult.body]),
    })) as unknown as typeof fetch;
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    jest.spyOn(console, 'debug').mockImplementation(() => {});
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it.each([
    ['secondary capture, 90 numeric frames, explicit VR', SECONDARY_CAPTURE, 90, EXPLICIT_VR_LE],
    ['secondary capture, frame count string 90, explicit VR', SECONDARY_CAPTURE, '90', EXPLICIT_VR_LE],
    ['true color secondary capture, 120 frames, JPEG baseline', MULTIFRAME_TRUE_COLOR_SC, 120, JPEG_BASELINE],
    ['photographic video SOP, JPEG baseline', VIDEO_PHOTOGRAPHIC, 10, JPEG_BASELINE],
    ['photographic video SOP, no transfer syntax, 90 frames', VIDEO_PHOTOGRAPHIC, 90, undefined],
    ['endoscopic video SOP, JPEG baseline', VIDEO_ENDOSCOPIC, 90, JPEG_BASELINE],
    ['secondary capture, 89 frames, explicit VR', SECONDARY_CAPTURE, 89, EXPLICIT_VR_LE],
  ])('does not publish a video display set for %s', (_label, sopClassUID, numberOfFrames, transferSyntaxUID) => {
    const instance = buildInstance({
      SOPClassUID: sopClassUID,
      NumberOfFrames: numberOfFrames,
      TransferSyntaxUID: transferSyntaxUID,
    });
    const displaySets = makeDisplaySets(instance);

    expect(displaySets.some(displaySet => displaySet.viewportType === 'video')).toBe(false);
    expect(displaySets.some(displaySet => displaySet.SOPClassHandlerId === VIDEO_HANDLER_ID)).toBe(
      false
    );
    expect(videoSourcesPointAtArchive(assignedVideoSources)).toBe(false);
  });

  it.each([
    ['endoscopic MPEG-4', VIDEO_ENDOSCOPIC, MPEG4_AVC, 'TransferSyntaxUID'],
    ['microscopic HEVC', VIDEO_MICROSCOPIC, HEVC_MAIN, 'TransferSyntaxUID'],
    ['photographic MPEG-4', VIDEO_PHOTOGRAPHIC, MPEG4_AVC, 'TransferSyntaxUID'],
    ['secondary capture MPEG-4', SECONDARY_CAPTURE, MPEG4_AVC, 'TransferSyntaxUID'],
    ['endoscopic MPEG-4 on AvailableTransferSyntaxUID', VIDEO_ENDOSCOPIC, MPEG4_AVC, 'AvailableTransferSyntaxUID'],
  ])(
    'loads %s through the authenticated rendered fetch and a blob URL',
    async (_label, sopClassUID, transferSyntax, syntaxField) => {
      mediaDecodeFails = false;
      const instance = buildInstance({
        SOPClassUID: sopClassUID,
        [syntaxField]: transferSyntax,
        TransferSyntaxUID: syntaxField === 'TransferSyntaxUID' ? transferSyntax : undefined,
      });
      const [displaySet] = makeDisplaySets(instance);
      expect(displaySet.viewportType).toBe('video');
      expect(displaySet.imageIds[0]).toBe(instance.imageId);

      const viewport = createVideoViewport();
      const outcome = await settle(
        new LegacyViewportBackend(null).mountOther(viewport, displaySet)
      );

      expect(outcome).toBe('resolved');
      expect(videoSourcesPointAtArchive(assignedVideoSources)).toBe(false);
      expect(assignedVideoSources.some(source => source.startsWith('blob:'))).toBe(true);
      expectAuthenticatedFetch();
    }
  );

  it('authenticates a rendered URL whose bulk data URI already has a query', async () => {
    mediaDecodeFails = false;
    const instance = buildInstance({
      PixelData: {
        BulkDataURI: `${WADO_ROOT}/studies/1.2.3/series/1.2.4/instances/1.2.5/pixeldata?offset=0`,
      },
    });
    const [displaySet] = makeDisplaySets(instance);
    const viewport = createVideoViewport();
    const outcome = await settle(
      new LegacyViewportBackend(null).mountOther(viewport, displaySet)
    );

    expect(outcome).toBe('resolved');
    expect(videoSourcesPointAtArchive(assignedVideoSources)).toBe(false);
    expect(assignedVideoSources.some(source => source.startsWith('blob:'))).toBe(true);
    expectAuthenticatedFetch();
    const fetchedUrl = String((global.fetch as jest.Mock).mock.calls[0][0]);
    expect(fetchedUrl).toContain('offset=0');
  });

  it('rejects the viewport mount when the rendered fetch is unauthorized', async () => {
    fetchResult = { status: 401, body: '' };
    const instance = buildInstance();
    const [displaySet] = makeDisplaySets(instance);
    const viewport = createVideoViewport();
    const outcome = await settle(
      new LegacyViewportBackend(null).mountOther(viewport, displaySet)
    );

    expect(outcome).toBe('rejected');
    expect(videoSourcesPointAtArchive(assignedVideoSources)).toBe(false);
    expectAuthenticatedFetch();
  });

  it('rejects the viewport mount when the media element cannot decode the body', async () => {
    mediaDecodeFails = true;
    const instance = buildInstance();
    const [displaySet] = makeDisplaySets(instance);
    const viewport = createVideoViewport();
    const outcome = await settle(
      new LegacyViewportBackend(null).mountOther(viewport, displaySet)
    );

    expect(outcome).toBe('rejected');
    expect(videoSourcesPointAtArchive(assignedVideoSources)).toBe(false);
    expect(assignedVideoSources.some(source => source.startsWith('blob:'))).toBe(true);
    expectAuthenticatedFetch();
  });

  it('rejects the native video render path when the media element errors', async () => {
    const { HtmlVideoRenderPath } = await import(
      '@cornerstonejs/core/RenderingEngine/GenericViewport/Video/HtmlVideoRenderPath'
    );
    const path = new HtmlVideoRenderPath();
    const outcome = await settle(
      path.addData(
        { element: document.createElement('div') },
        { renderedUrl: `${WADO_ROOT}/studies/1/series/2/instances/3/rendered` },
        {}
      )
    );

    expect(outcome).toBe('rejected');
  });
});

function createVideoViewport() {
  const element = document.createElement('div');
  const { VideoViewport, Enums } = require('@cornerstonejs/core') as typeof import('@cornerstonejs/core');
  return new VideoViewport({
    id: `vp-${sopSerial}`,
    element,
    renderingEngineId: 'test-engine',
    type: Enums.ViewportType.VIDEO,
    defaultOptions: { suppressEvents: true },
  });
}

function expectAuthenticatedFetch() {
  const fetchMock = global.fetch as jest.Mock;
  expect(fetchMock).toHaveBeenCalled();
  const headers = fetchMock.mock.calls[0][1].headers as Record<string, string>;
  expect(headers.Authorization).toBe(SESSION_AUTHORIZATION);
  expect(String(fetchMock.mock.calls[0][0]).startsWith(WADO_ROOT)).toBe(true);
}

function settle(pending: Promise<unknown>): Promise<'resolved' | 'rejected' | 'pending'> {
  return Promise.race([
    pending.then(
      () => 'resolved' as const,
      () => 'rejected' as const
    ),
    new Promise<'pending'>(resolve => {
      setTimeout(() => resolve('pending'), 400);
    }),
  ]);
}
