import { generateSegmentationCSVReport } from './generateSegmentationCSVReport';
import {
  cell,
  installDownloadCapture,
  parseCsv,
  spreadsheetText,
} from '../../../../platform/core/src/utils/spreadsheetFormulaSpec';

const reference = (seriesDescription: string) => ({
  reference: {
    SeriesNumber: '1',
    SeriesInstanceUID: '1.2.3.4',
    StudyInstanceUID: '1.2.3',
    SeriesDate: '20200101',
    SeriesTime: '120000',
    SeriesDescription: seriesDescription,
  },
});

describe('generateSegmentationCSVReport formula injection', () => {
  it('prefixes a comma-free series description formula before download', () => {
    const capture = installDownloadCapture();
    const seriesDescription = '=B1&B2';

    generateSegmentationCSVReport(
      { segmentationId: 'seg-1', label: 'Lesion' },
      reference(seriesDescription)
    );

    const rows = parseCsv(capture.csvFromBlob());
    expect(cell(rows, 'reference Series Description')).toBe(spreadsheetText(seriesDescription));
    expect(cell(rows, 'reference Series Number')).toBe('1');
    expect(cell(rows, 'Segmentation Label')).toBe('Lesion');
  });

  it('prefixes +, -, @, tab, and carriage-return cells that quoting would leave live', () => {
    const capture = installDownloadCapture();
    const segmentLabel = '+B2';
    const statName = '-B2';
    const segmentationId = '@B2';
    const segmentationLabel = '\t=B2';
    const seriesDescription = '\r=B2';

    generateSegmentationCSVReport(
      {
        segmentationId,
        label: segmentationLabel,
        segments: {
          '1': {
            segmentIndex: 1,
            label: segmentLabel,
            locked: false,
            active: true,
            cachedStats: {
              namedStats: {
                mean: { name: 'mean', label: statName, value: -3, unit: 'HU' },
              },
            },
          },
        },
      },
      reference(seriesDescription)
    );

    const rows = parseCsv(capture.csvFromBlob());
    expect(cell(rows, 'Segmentation ID')).toBe(spreadsheetText(segmentationId));
    expect(cell(rows, 'Segmentation Label')).toBe(spreadsheetText(segmentationLabel));
    expect(cell(rows, 'reference Series Description')).toBe(spreadsheetText(seriesDescription));
    expect(cell(rows, 'Label', 1)).toBe(spreadsheetText(segmentLabel));
    const statLabel = `${statName} (HU)`;
    expect(cell(rows, spreadsheetText(statLabel))).toBe(spreadsheetText(-3));
  });

  it('still neutralises a formula after CSV quotes are removed', () => {
    const capture = installDownloadCapture();
    const withComma = '=SUM(A1,B1)';
    const withQuote = '=HYPERLINK("http://example.test")';

    generateSegmentationCSVReport(
      {
        segmentationId: 'seg-1',
        label: withQuote,
        segments: {
          '1': {
            segmentIndex: 1,
            label: withComma,
            locked: false,
            active: false,
          },
        },
      },
      reference('Axial, contrast')
    );

    const rows = parseCsv(capture.csvFromBlob());
    expect(cell(rows, 'Segmentation Label')).toBe(spreadsheetText(withQuote));
    expect(cell(rows, 'Label', 1)).toBe(spreadsheetText(withComma));
    expect(cell(rows, 'reference Series Description')).toBe('Axial, contrast');
  });
});
