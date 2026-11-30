jest.mock('./getDisplaySetMessages', () => jest.fn(() => ({ addMessage: jest.fn() })));
jest.mock('./getDisplaySetsFromUnsupportedSeries', () => jest.fn());

import dcmjs from 'dcmjs';
import getSopClassHandlerModule from './getSopClassHandlerModule';
import { generateSegmentationCSVReport } from '../../cornerstone/src/utils/generateSegmentationCSVReport';
import {
  cell,
  installDownloadCapture,
  parseCsv,
  spreadsheetText,
} from '../../../platform/core/src/utils/spreadsheetFormulaSpec';

const { DicomMetaDictionary } = dcmjs.data;

const CT_IMAGE_STORAGE = '1.2.840.10008.5.1.4.1.1.2';
const SERIES_DESCRIPTION = '=B1&B2';

function dicomJson(tag, vr, value) {
  return { [tag]: { vr, Value: value } };
}

function naturalizeSeries(seriesDescription) {
  return DicomMetaDictionary.naturalizeDataset({
    ...dicomJson('00080016', 'UI', [CT_IMAGE_STORAGE]),
    ...dicomJson('00080018', 'UI', ['1.2.3.4.5']),
    ...dicomJson('00080020', 'DA', ['20200101']),
    ...dicomJson('00080030', 'TM', ['120000']),
    ...dicomJson('00080060', 'CS', ['CT']),
    ...dicomJson('0008103E', 'LO', [seriesDescription]),
    ...dicomJson('0020000D', 'UI', ['1.2.3']),
    ...dicomJson('0020000E', 'UI', ['1.2.3.4']),
    ...dicomJson('00200011', 'IS', ['1']),
    ...dicomJson('00200013', 'IS', ['1']),
    ...dicomJson('00280010', 'US', [2]),
    ...dicomJson('00280011', 'US', [2]),
  });
}

function displaySetFor(instance) {
  const imageId = 'wadors:series/frames/1';
  const appContext = {
    appConfig: {},
    extensionManager: {
      getActiveDataSource: () => [
        {
          getImageIdsForDisplaySet: () => [imageId],
          retrieve: {},
        },
      ],
      getModuleEntry: () => ({
        exports: {
          getDynamicVolumeInfo: () => ({
            isDynamicVolume: false,
            timePoints: [[imageId]],
            splittingTag: null,
          }),
        },
      }),
    },
    servicesManager: {
      services: {
        customizationService: {
          getCustomization: () => ({
            sortFunctions: {},
            defaultSortFunctionName: 'default',
          }),
        },
      },
    },
  };
  const stackHandler = getSopClassHandlerModule(appContext)[0];
  const [displaySet] = stackHandler.getDisplaySetsFromSeries([instance]);
  displaySet.imageIds = [imageId];
  return displaySet;
}

describe('segmentation CSV series description from DICOM', () => {
  it('prefixes a formula series description taken from the DICOM display set', () => {
    const instance = naturalizeSeries(SERIES_DESCRIPTION);
    expect(instance.SeriesDescription).toBe(SERIES_DESCRIPTION);

    const displaySet = displaySetFor(instance);
    expect(displaySet.SeriesDescription).toBe(SERIES_DESCRIPTION);

    const capture = installDownloadCapture();
    generateSegmentationCSVReport(
      {
        segmentationId: 'seg-1',
        label: 'Lesion',
        representationData: { Labelmap: { referencedImageIds: displaySet.imageIds } },
      },
      {
        reference: {
          SeriesNumber: displaySet.SeriesNumber,
          SeriesInstanceUID: displaySet.SeriesInstanceUID,
          StudyInstanceUID: displaySet.StudyInstanceUID,
          SeriesDate: displaySet.SeriesDate,
          SeriesTime: displaySet.SeriesTime,
          SeriesDescription: displaySet.SeriesDescription,
        },
      }
    );

    const rows = parseCsv(capture.csvFromBlob());
    expect(cell(rows, 'reference Series Description')).toBe(spreadsheetText(SERIES_DESCRIPTION));
  });
});
