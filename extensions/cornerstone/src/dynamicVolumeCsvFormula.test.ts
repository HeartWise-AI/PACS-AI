jest.mock('@cornerstonejs/core', () => {
  const actual = jest.requireActual('@cornerstonejs/core');
  return {
    ...actual,
    cache: {
      ...actual.cache,
      _volumeCache: new Map([['cornerstoneStreamingDynamicImageVolume:vol-1', {}]]),
      getVolume: jest.fn(() => ({ numTimePoints: 1 })),
    },
  };
});

jest.mock('@cornerstonejs/tools', () => ({
  utilities: {
    dynamicVolume: {
      getDataInTime: jest.fn(() => [[[5]], [[0, 0, 0]]]),
    },
  },
  Enums: {},
}));

jest.mock('../../cornerstone-dynamic-volume/src/actions', () => ({}));

import commandsModule from '../../cornerstone-dynamic-volume/src/commandsModule';
import {
  installDownloadCapture,
  parseCsv,
  spreadsheetText,
} from '../../../platform/core/src/utils/spreadsheetFormulaSpec';

describe('exportTimeReportCSV formula injection', () => {
  it('prefixes DICOM study text and the segmentation label', () => {
    const studyDescription = '=B1&B2';
    const patientId = '@A1';
    const label = '+Lesion';
    const capture = installDownloadCapture();

    const { actions } = commandsModule({
      servicesManager: {
        services: {
          displaySetService: {
            getActiveDisplaySets: () => [
              {
                displaySetInstanceUID: 'vol-1',
                instances: [
                  {
                    FrameReferenceTime: 0,
                    PatientID: patientId,
                    StudyDate: '20200101',
                    StudyInstanceUID: '1.2.3',
                    StudyDescription: studyDescription,
                    SeriesInstanceUID: '1.2.3.4',
                  },
                ],
              },
            ],
            getDisplaySetCache: () => new Map(),
          },
          viewportGridService: { getState: () => ({ viewports: new Map() }) },
          segmentationService: {
            getLabelmapVolume: () => ({ volumeId: 'mask' }),
          },
        },
      },
      commandsManager: {},
    });

    actions.exportTimeReportCSV({
      segmentations: [{ segmentationId: 'seg-1', label }],
    });

    const rows = parseCsv(capture.csvFromBlob());
    expect(rows.find(row => row[0] === 'StudyDescription')?.[1]).toBe(
      spreadsheetText(studyDescription)
    );
    expect(rows.find(row => row[0] === 'Patient ID')?.[1]).toBe(spreadsheetText(patientId));
    expect(rows.find(row => row[0] === 'Study Date')?.[1]).toBe('20200101');
    const voxel = rows.find(row => row[0] === '0_0_0');
    expect(voxel?.[1]).toBe(spreadsheetText(label));
  });
});
