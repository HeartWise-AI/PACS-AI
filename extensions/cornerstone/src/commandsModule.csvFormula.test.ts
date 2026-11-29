jest.mock('@cornerstonejs/tools', () => ({
  ToolGroupManager: {},
  Enums: {},
  utilities: { contourSegmentation: {}, segmentation: {} },
  annotation: {},
  SplineContourSegmentationTool: {},
  cancelActiveManipulations: jest.fn(),
}));

jest.mock('@cornerstonejs/tools/utilities/contourSegmentation/logicalOperators', () => ({
  SegmentInfo: {},
  LogicalOperation: {},
  OperatorOptions: {},
}));

jest.mock('@cornerstonejs/tools/segmentation', () => ({
  utilities: {},
}));

jest.mock('@cornerstonejs/tools/enums', () => ({
  SegmentationRepresentations: { Labelmap: 'Labelmap', Contour: 'Contour' },
}));

jest.mock('@cornerstonejs/ai', () => ({
  ONNXSegmentationController: class ONNXSegmentationController {},
}));

jest.mock('@cornerstonejs/labelmap-interpolation', () => ({}));

jest.mock('@ohif/extension-default', () => ({
  callInputDialogAutoComplete: jest.fn(),
  createReportAsync: jest.fn(),
  colorPickerDialog: jest.fn(),
  callInputDialog: jest.fn(),
}));

jest.mock('./initCornerstoneTools', () => ({
  toolNames: {},
  default: jest.fn(),
}));

import commandsModule from './commandsModule';
import {
  cell,
  installDownloadCapture,
  parseCsv,
  spreadsheetText,
} from '../../../platform/core/src/utils/spreadsheetFormulaSpec';

describe('downloadCSVSegmentationReport formula injection', () => {
  it('prefixes the referenced series description and segment label in the download', () => {
    const capture = installDownloadCapture();
    const imageId = 'wadors:series/frames/1';
    const seriesDescription = '=B1&B2';
    const segmentLabel = '+B2';

    const { actions } = commandsModule({
      servicesManager: {
        services: {
          segmentationService: {
            getSegmentation: () => ({
              segmentationId: 'seg-1',
              label: 'Lesion',
              representationData: {
                Labelmap: { referencedImageIds: [imageId] },
              },
              segments: {
                '1': {
                  segmentIndex: 1,
                  label: segmentLabel,
                  locked: false,
                  active: true,
                },
              },
            }),
          },
          displaySetService: {
            getActiveDisplaySets: () => [
              {
                imageIds: [imageId],
                SeriesNumber: '2',
                SeriesInstanceUID: '1.2.3.4',
                StudyInstanceUID: '1.2.3',
                SeriesDate: '20200101',
                SeriesTime: '120000',
                SeriesDescription: seriesDescription,
              },
            ],
          },
          viewportGridService: {},
          toolbarService: {},
          toolGroupService: {},
          cineService: {},
          uiDialogService: {},
          cornerstoneViewportService: {},
          uiNotificationService: {},
          measurementService: {},
          customizationService: {},
          colorbarService: {},
          hangingProtocolService: {},
          syncGroupService: {},
        },
      },
      commandsManager: { run: jest.fn(), runCommand: jest.fn() },
      extensionManager: {},
    });

    actions.downloadCSVSegmentationReport({ segmentationId: 'seg-1' });

    const rows = parseCsv(capture.csvFromBlob());
    expect(cell(rows, 'reference Series Description')).toBe(spreadsheetText(seriesDescription));
    expect(cell(rows, 'reference Series Number')).toBe('2');
    expect(cell(rows, 'Label', 1)).toBe(spreadsheetText(segmentLabel));
    expect(cell(rows, 'Segmentation Label')).toBe('Lesion');
  });
});
