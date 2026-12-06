import fs from 'fs';
import path from 'path';
import { configure, render, screen, waitFor } from '@testing-library/react';
import dcmjs from 'dcmjs';
import * as dicomMicroscopyViewerNamespace from 'dicom-microscopy-viewer';

const dicomMicroscopyViewer = dicomMicroscopyViewerNamespace.viewer
  ? dicomMicroscopyViewerNamespace
  : dicomMicroscopyViewerNamespace.default;
import DicomMicroscopyViewport from './DicomMicroscopyViewport';

// The first viewer build loads dicom-microscopy-viewer and OpenLayers, which
// can take longer than waitFor's default 1 s on a cold CI runner.
configure({ asyncUtilTimeout: 10000 });

const system = {
  servicesManager: null,
  extensionManager: null,
};

jest.mock('@ohif/core', () => ({
  useSystem: () => system,
}));

jest.mock('@ohif/extension-default', () => {
  const { cleanDenaturalizedDataset } = jest.requireActual(
    '../../default/src/DicomWebDataSource/utils/cleanDenaturalizedDataset.ts'
  );
  return { cleanDenaturalizedDataset };
});

jest.mock('./utils/dicomWebClient', () => ({
  __esModule: true,
  default: () => ({
    retrieveInstanceFrames: async () => [],
  }),
}));

jest.mock('./components/ViewportOverlay', () => ({
  __esModule: true,
  default: () => null,
}));

const { DicomMetaDictionary } = dcmjs.data;
const ActualVolumeImageViewer = dicomMicroscopyViewer.viewer.VolumeImageViewer;

const STUDY = '1.2.3.4.5.6.7.8.9';
const SERIES = '1.2.3.4.5.6.7.8.9.1';

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

let uidSequence = 0;

function nextUid() {
  uidSequence += 1;
  return `1.2.826.0.1.3680043.10.511.3.${uidSequence}`;
}

function microscopyPackageRoot() {
  let dir = path.dirname(require.resolve('dicom-microscopy-viewer'));
  while (dir !== path.dirname(dir)) {
    const packageJsonPath = path.join(dir, 'package.json');
    if (fs.existsSync(packageJsonPath)) {
      const pkg = JSON.parse(fs.readFileSync(packageJsonPath, 'utf8'));
      if (pkg.name === 'dicom-microscopy-viewer') {
        return dir;
      }
    }
    dir = path.dirname(dir);
  }
  throw new Error('dicom-microscopy-viewer package root was not found');
}

function naturalizeFixtureImages() {
  const fixturePath = path.join(
    microscopyPackageRoot(),
    'test/data/C3N-01016-22.json'
  );
  const fixture = JSON.parse(fs.readFileSync(fixturePath, 'utf8'));
  return fixture.images.map(image =>
    DicomMetaDictionary.naturalizeDataset(clone(image))
  );
}

let fixtureImages;

function volumeInstance() {
  const source = fixtureImages.find(image => image.ImageType?.[2] === 'VOLUME');
  const instance = clone(source);
  instance.StudyInstanceUID = STUDY;
  instance.SeriesInstanceUID = SERIES;
  instance.SOPInstanceUID = nextUid();
  [
    'PatientName',
    'PatientID',
    'PatientBirthDate',
    'PatientAge',
    'PatientSex',
    'PatientSize',
    'PatientWeight',
    'AccessionNumber',
    'ClinicalTrialSponsorName',
    'ClinicalTrialProtocolID',
    'ClinicalTrialProtocolName',
    'ClinicalTrialSiteID',
    'ClinicalTrialSiteName',
    'ClinicalTrialSubjectID',
    'StudyID',
  ].forEach(key => {
    delete instance[key];
  });
  // ICC profile bulk data is optional. Drop it so the image-type path is what
  // the load reaches; a nested BulkDataURI object makes dataset cleaning throw
  // before ImageType is read.
  if (Array.isArray(instance.OpticalPathSequence)) {
    instance.OpticalPathSequence.forEach(opticalPath => {
      delete opticalPath.ICCProfile;
    });
  }
  return instance;
}

function withImageType(instance, imageType, _suffix) {
  const copy = clone(instance);
  copy.SOPInstanceUID = nextUid();
  if (imageType === undefined) {
    delete copy.ImageType;
  } else {
    copy.ImageType = imageType;
  }
  return copy;
}

function LoadingIndicator() {
  return <div data-testid="microscopy-loading">loading</div>;
}

function flavorsOf(metadata) {
  return metadata.map(image => image.ImageType?.[2]);
}

describe('DicomMicroscopyViewport image type', () => {
  const constructorMetadata = [];
  let rejections;
  let onRejection;
  let releaseImport;
  let importStarted;
  let microscopyService;
  let extensionManager;
  let servicesManager;

  class RecordingVolumeImageViewer extends ActualVolumeImageViewer {
    constructor(options) {
      constructorMetadata.push(options.metadata);
      super(options);
    }
  }

  beforeAll(() => {
    fixtureImages = naturalizeFixtureImages();
  });

  beforeEach(() => {
    constructorMetadata.length = 0;
    rejections = [];
    onRejection = reason => {
      rejections.push(reason);
    };
    process.on('unhandledRejection', onRejection);

    let resolveImportStarted;
    importStarted = new Promise(resolve => {
      resolveImportStarted = resolve;
    });
    let resolveRelease;
    const release = new Promise(resolve => {
      resolveRelease = resolve;
    });
    releaseImport = resolveRelease;

    const viewerModule = {
      ...dicomMicroscopyViewer,
      viewer: {
        ...dicomMicroscopyViewer.viewer,
        VolumeImageViewer: RecordingVolumeImageViewer,
      },
    };

    window.config = {
      dataSources: [
        {
          sourceName: 'ohif',
          configuration: {
            wadoRoot: '/dicomweb',
            staticWado: true,
            singlepart: false,
          },
        },
      ],
    };
    window.fetch = () => Promise.reject(new Error('network disabled in test'));
    window.ResizeObserver =
      window.ResizeObserver ||
      class ResizeObserver {
        observe() {}
        unobserve() {}
        disconnect() {}
      };

    extensionManager = {
      activeDataSourceName: 'ohif',
      appConfig: {
        peerImport: async moduleId => {
          resolveImportStarted();
          await release;
          if (moduleId !== 'dicom-microscopy-viewer') {
            throw new Error(`unexpected peer import ${moduleId}`);
          }
          return viewerModule;
        },
      },
    };
    servicesManager = {
      services: {
        userAuthenticationService: {
          getAuthorizationHeader: () => ({}),
        },
      },
    };
    microscopyService = {
      importDicomMicroscopyViewer: () =>
        extensionManager.appConfig.peerImport('dicom-microscopy-viewer'),
      clearAnnotations: () => undefined,
      addViewer: () => ({ addContextMenuCallback: () => undefined }),
      removeViewer: () => undefined,
    };
    servicesManager.services.microscopyService = microscopyService;
    servicesManager.services.customizationService = {
      getCustomization: id => (id === 'ui.loadingIndicatorProgress' ? LoadingIndicator : null),
    };
    system.servicesManager = servicesManager;
    system.extensionManager = extensionManager;
  });

  afterEach(() => {
    if (typeof releaseImport === 'function') {
      releaseImport();
    }
    if (onRejection) {
      process.off('unhandledRejection', onRejection);
    }
  });

  function renderViewport(instances, { overlay = false } = {}) {
    const source = {
      StudyInstanceUID: STUDY,
      SeriesInstanceUID: SERIES,
      others: instances,
    };
    const displaySet = overlay
      ? {
          ...source,
          isOverlayDisplaySet: true,
          isLoaded: false,
          isLoading: false,
          getSourceDisplaySet: () => source,
          load: jest.fn(),
          firstInstance: {},
          instance: {},
        }
      : {
          ...source,
          isOverlayDisplaySet: false,
          firstInstance: {},
          instance: {},
        };

    return render(
      <DicomMicroscopyViewport
        activeViewportId="viewport-1"
        setViewportActive={() => undefined}
        displaySets={[displaySet]}
        viewportId="viewport-1"
        dataSource={{ getConfig: () => ({}) }}
        resizeRef={{ current: null }}
      />
    );
  }

  async function finishImport() {
    await importStarted;
    releaseImport();
  }

  function sopUids(metadata) {
    return metadata.map(image => image.SOPInstanceUID);
  }

  it('shows a volume when another instance in the series has no image type', async () => {
    const volume = volumeInstance();
    const missing = withImageType(volume, undefined, 'missing');

    renderViewport([missing, volume]);
    await finishImport();

    await waitFor(() => {
      expect(screen.queryByTestId('microscopy-loading')).toBeNull();
    });
    expect(screen.queryByRole('alert')).toBeNull();
    expect(constructorMetadata).toHaveLength(1);
    expect(flavorsOf(constructorMetadata[0])).toEqual(['VOLUME']);
    expect(sopUids(constructorMetadata[0])).toEqual([volume.SOPInstanceUID]);
    expect(rejections).toEqual([]);
  });

  it('shows a volume when another instance is not a volume or thumbnail', async () => {
    const volume = volumeInstance();
    const label = withImageType(volume, ['DERIVED', 'PRIMARY', 'LABEL'], 'label');
    const localizer = withImageType(volume, 'ORIGINAL\\PRIMARY\\LOCALIZER', 'localizer');

    renderViewport([label, localizer, volume]);
    await finishImport();

    await waitFor(() => {
      expect(screen.queryByTestId('microscopy-loading')).toBeNull();
    });
    expect(constructorMetadata).toHaveLength(1);
    expect(flavorsOf(constructorMetadata[0])).toEqual(['VOLUME']);
    expect(sopUids(constructorMetadata[0])).toEqual([volume.SOPInstanceUID]);
    expect(rejections).toEqual([]);
  });

  it('reads image type when the viewer is built, not from an earlier snapshot', async () => {
    const kept = volumeInstance();
    const changing = withImageType(kept, ['DERIVED', 'PRIMARY', 'VOLUME', 'NONE'], 'changing');

    renderViewport([changing, kept]);
    await importStarted;
    delete changing.ImageType;
    releaseImport();

    await waitFor(() => {
      expect(screen.queryByTestId('microscopy-loading')).toBeNull();
    });
    expect(constructorMetadata).toHaveLength(1);
    expect(sopUids(constructorMetadata[0])).toEqual([kept.SOPInstanceUID]);
    expect(flavorsOf(constructorMetadata[0])).toEqual(['VOLUME']);
    expect(rejections).toEqual([]);
  });

  it('includes an instance that becomes VOLUME before the viewer is built', async () => {
    const changing = withImageType(
      volumeInstance(),
      ['DERIVED', 'PRIMARY', 'LABEL'],
      'becomes-volume'
    );

    renderViewport([changing]);
    await importStarted;
    changing.ImageType = ['DERIVED', 'PRIMARY', 'VOLUME', 'NONE'];
    releaseImport();

    await waitFor(() => {
      expect(screen.queryByTestId('microscopy-loading')).toBeNull();
    });
    expect(constructorMetadata).toHaveLength(1);
    expect(sopUids(constructorMetadata[0])).toEqual([changing.SOPInstanceUID]);
    expect(rejections).toEqual([]);
  });

  it.each([
    ['missing', undefined],
    ['null', null],
    ['label', ['DERIVED', 'PRIMARY', 'LABEL']],
    ['overview', ['ORIGINAL', 'PRIMARY', 'OVERVIEW']],
    ['localizer string', 'ORIGINAL\\PRIMARY\\LOCALIZER'],
    ['short', ['ORIGINAL', 'PRIMARY']],
    ['empty string', ''],
  ])(
    'shows an error instead of a rejected load when every instance is %s',
    async (_name, imageType) => {
      const only = withImageType(volumeInstance(), imageType, 'only');
      renderViewport([only]);
      await finishImport();

      await waitFor(() => {
        expect(screen.getByRole('alert').textContent).toMatch(/unable to display/i);
      });
      expect(screen.queryByTestId('microscopy-loading')).toBeNull();
      expect(rejections).toEqual([]);
    }
  );

  it('shows an error for an overlay display set whose source slide has no usable image', async () => {
    const only = withImageType(volumeInstance(), undefined, 'overlay-missing');
    renderViewport([only], { overlay: true });
    await finishImport();

    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toMatch(/unable to display/i);
    });
    expect(screen.queryByTestId('microscopy-loading')).toBeNull();
    expect(rejections).toEqual([]);
  });

  it('loads a volume whose image type is a single backslash-delimited string', async () => {
    const volume = volumeInstance();
    volume.ImageType = 'DERIVED\\PRIMARY\\VOLUME\\RESAMPLED';

    renderViewport([volume]);
    await finishImport();

    await waitFor(() => {
      expect(screen.queryByTestId('microscopy-loading')).toBeNull();
    });
    expect(constructorMetadata).toHaveLength(1);
    expect(flavorsOf(constructorMetadata[0])).toEqual(['VOLUME']);
    expect(rejections).toEqual([]);
  });
});
