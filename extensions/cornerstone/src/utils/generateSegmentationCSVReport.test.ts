import dcmjs from 'dcmjs';

import { generateSegmentationCSVReport } from './generateSegmentationCSVReport';

const { naturalizeDataset } = dcmjs.data.DicomMetaDictionary;

function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const character = text[i];
    if (inQuotes) {
      if (character === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += character;
      }
      continue;
    }
    if (character === '"') {
      inQuotes = true;
    } else if (character === ',') {
      row.push(field);
      field = '';
    } else if (character === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (character !== '\r') {
      field += character;
    }
  }

  if (field.length || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

// Mock DOM APIs
Object.defineProperty(global, 'Blob', {
  writable: true,
  value: jest.fn().mockImplementation((content, options) => ({
    content,
    options,
  })),
});

Object.defineProperty(global, 'URL', {
  writable: true,
  value: {
    createObjectURL: jest.fn().mockReturnValue('mock-url'),
    revokeObjectURL: () => undefined,
  },
});

const mockDocument = {
  addEventListener: jest.fn(),
  createElement: jest.fn().mockReturnValue({
    setAttribute: jest.fn(),
    click: jest.fn(),
    style: {},
  }),
  body: {
    appendChild: jest.fn(),
    removeChild: jest.fn(),
  },
};

// jsdom (jest 30) makes the global `document` non-configurable, so it can't be
// replaced wholesale. Route the methods the code under test uses onto the real
// jsdom document; assertions still target mockDocument's jest.fn() references.
const doc = document as unknown as typeof mockDocument;
doc.addEventListener = mockDocument.addEventListener;
doc.createElement = mockDocument.createElement;
document.body.appendChild = mockDocument.body.appendChild as typeof document.body.appendChild;
document.body.removeChild = mockDocument.body.removeChild as typeof document.body.removeChild;

describe('generateSegmentationCSVReport', () => {
  const mockInfo = {
    reference: {
      SeriesNumber: '1',
      SeriesInstanceUID: 'series-uid-123',
      StudyInstanceUID: 'study-uid-456',
      SeriesDate: '20231201',
      SeriesTime: '120000',
      SeriesDescription: 'Test Series',
    },
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('should generate CSV with basic segmentation data', () => {
    const segmentationData = {
      segmentationId: 'seg-123',
      label: 'Test Segmentation',
    };

    generateSegmentationCSVReport(segmentationData, mockInfo);

    expect(global.Blob).toHaveBeenCalledWith([expect.stringContaining('Segmentation ID,seg-123')], {
      type: 'text/csv;charset=utf-8;',
    });
  });

  it('should handle segmentation data without id and label', () => {
    const segmentationData = {};

    generateSegmentationCSVReport(segmentationData, mockInfo);

    expect(global.Blob).toHaveBeenCalledWith(
      [expect.stringContaining('Segmentation ID,\nSegmentation Label,')],
      { type: 'text/csv;charset=utf-8;' }
    );
  });

  it('should include reference information when provided', () => {
    const segmentationData = {
      segmentationId: 'seg-123',
      label: 'Test Segmentation',
    };

    generateSegmentationCSVReport(segmentationData, mockInfo);

    expect(global.Blob).toHaveBeenCalledWith(
      [expect.stringContaining('reference Series Number,1')],
      { type: 'text/csv;charset=utf-8;' }
    );
  });

  it('should skip empty reference values', () => {
    const segmentationData = {
      segmentationId: 'seg-123',
      label: 'Test Segmentation',
    };
    const infoWithEmptyValues = {
      reference: {
        SeriesNumber: '1',
        SeriesInstanceUID: '',
        StudyInstanceUID: null,
        SeriesDate: undefined,
        SeriesTime: '120000',
        SeriesDescription: 'Test Series',
      },
    };

    generateSegmentationCSVReport(segmentationData, infoWithEmptyValues);

    const csvContent = (global.Blob as jest.Mock).mock.calls[0][0][0];
    expect(csvContent).toContain('reference Series Number,1');
    expect(csvContent).toContain('reference Series Time,120000');
    expect(csvContent).not.toContain('reference Series Instance UID');
    expect(csvContent).not.toContain('reference Study Instance UID');
    expect(csvContent).not.toContain('reference Series Date');
  });

  it('should handle segments with basic properties', () => {
    const segmentationData = {
      segmentationId: 'seg-123',
      label: 'Test Segmentation',
      segments: {
        '1': {
          segmentIndex: 1,
          label: 'Segment 1',
          locked: true,
          active: false,
        },
        '2': {
          segmentIndex: 2,
          label: 'Segment 2',
          locked: false,
          active: true,
        },
      },
    };

    generateSegmentationCSVReport(segmentationData, mockInfo);

    const csvContent = (global.Blob as jest.Mock).mock.calls[0][0][0];
    expect(csvContent).toContain('Label,Segment 1,Segment 2');
    expect(csvContent).toContain('Segment Index,1,2');
    expect(csvContent).toContain('Locked,Yes,No');
    expect(csvContent).toContain('Active,No,Yes');
  });

  it('should handle segments with statistics', () => {
    const segmentationData = {
      segmentationId: 'seg-123',
      label: 'Test Segmentation',
      segments: {
        '1': {
          segmentIndex: 1,
          label: 'Segment 1',
          locked: false,
          active: true,
          cachedStats: {
            namedStats: {
              mean: {
                name: 'mean',
                label: 'Mean',
                value: 100.5,
                unit: 'HU',
              },
              volume: {
                name: 'volume',
                label: 'Volume',
                value: 250.75,
                unit: 'mm³',
              },
            },
          },
        },
      },
    };

    generateSegmentationCSVReport(segmentationData, mockInfo);

    const csvContent = (global.Blob as jest.Mock).mock.calls[0][0][0];
    expect(csvContent).toContain('Mean (HU),100.5');
    expect(csvContent).toContain('Volume (mm³),250.75');
  });

  it('should handle segments with statistics without units', () => {
    const segmentationData = {
      segmentationId: 'seg-123',
      segments: {
        '1': {
          segmentIndex: 1,
          label: 'Segment 1',
          cachedStats: {
            namedStats: {
              count: {
                name: 'count',
                label: 'Count',
                value: 42,
              },
            },
          },
        },
      },
    };

    generateSegmentationCSVReport(segmentationData, mockInfo);

    const csvContent = (global.Blob as jest.Mock).mock.calls[0][0][0];
    expect(csvContent).toContain('Count,42');
  });

  it('should handle segments without cachedStats', () => {
    const segmentationData = {
      segmentationId: 'seg-123',
      segments: {
        '1': {
          segmentIndex: 1,
          label: 'Segment 1',
          locked: false,
          active: true,
        },
      },
    };

    generateSegmentationCSVReport(segmentationData, mockInfo);

    expect(global.Blob).toHaveBeenCalled();
  });

  it('should handle segments with empty namedStats', () => {
    const segmentationData = {
      segmentationId: 'seg-123',
      segments: {
        '1': {
          segmentIndex: 1,
          label: 'Segment 1',
          cachedStats: {
            namedStats: {},
          },
        },
      },
    };

    generateSegmentationCSVReport(segmentationData, mockInfo);

    expect(global.Blob).toHaveBeenCalled();
  });

  it('should escape CSV special characters', () => {
    const segmentationData = {
      segmentationId: 'seg,with,commas',
      label: 'Test "quoted" label',
      segments: {
        '1': {
          segmentIndex: 1,
          label: 'Segment\nwith\nnewlines',
          cachedStats: {
            namedStats: {
              test: {
                name: 'test',
                label: 'Test,Value',
                value: 'value"with"quotes',
              },
            },
          },
        },
      },
    };

    generateSegmentationCSVReport(segmentationData, mockInfo);

    const csvContent = (global.Blob as jest.Mock).mock.calls[0][0][0];
    expect(csvContent).toContain('"seg,with,commas"');
    expect(csvContent).toContain('"Test ""quoted"" label"');
    expect(csvContent).toContain('"Segment\nwith\nnewlines"');
  });

  it('should create download link with correct attributes', () => {
    const mockLink = {
      setAttribute: jest.fn(),
      click: jest.fn(),
      style: {},
    };
    mockDocument.createElement.mockReturnValue(mockLink);

    const segmentationData = {
      segmentationId: 'seg-123',
      label: 'Test Segmentation',
    };

    generateSegmentationCSVReport(segmentationData, mockInfo);

    expect(mockLink.setAttribute).toHaveBeenCalledWith('href', 'mock-url');
    expect(mockLink.setAttribute).toHaveBeenCalledWith(
      'download',
      expect.stringMatching(/^Segmentation_Report_\d{4}-\d{2}-\d{2}\.csv$/)
    );
    expect(mockLink.click).toHaveBeenCalled();
    expect(mockDocument.body.appendChild).toHaveBeenCalledWith(mockLink);
    expect(mockDocument.body.removeChild).toHaveBeenCalledWith(mockLink);
  });

  it('neutralizes formula characters copied from series metadata and segmentation labels', () => {
    const seriesDescription = '=HYPERLINK("http://evil.example/series,x")';
    const segmentationLabel = '+HYPERLINK("http://evil.example/seg,x")';
    const segmentLabel = '@HYPERLINK("http://evil.example/segment,x")';
    const instance = naturalizeDataset({
      '00080018': { vr: 'UI', Value: ['1.2.3.4.5'] },
      '00080021': { vr: 'DA', Value: ['20240101'] },
      '00080031': { vr: 'TM', Value: ['120000'] },
      '0008103E': { vr: 'LO', Value: [seriesDescription] },
      '0020000D': { vr: 'UI', Value: ['1.2.3'] },
      '0020000E': { vr: 'UI', Value: ['1.2.3.4'] },
      '00200011': { vr: 'IS', Value: ['7'] },
    });

    const mockLink = {
      setAttribute: jest.fn(),
      click: jest.fn(),
      style: {},
    };
    mockDocument.createElement.mockReturnValue(mockLink);

    generateSegmentationCSVReport(
      {
        segmentationId: 'seg-formula',
        label: segmentationLabel,
        segments: {
          1: {
            segmentIndex: 1,
            label: segmentLabel,
            locked: false,
            active: true,
          },
        },
      },
      {
        reference: {
          SeriesNumber: instance.SeriesNumber || '',
          SeriesInstanceUID: instance.SeriesInstanceUID,
          StudyInstanceUID: instance.StudyInstanceUID,
          SeriesDate: instance.SeriesDate,
          SeriesTime: instance.SeriesTime,
          SeriesDescription: instance.SeriesDescription || '',
        },
      }
    );

    const csvContent = (global.Blob as jest.Mock).mock.calls.at(-1)[0][0] as string;
    const cells = parseCsv(csvContent).flat();
    for (const cell of cells) {
      expect(cell).not.toMatch(/^[=+\-@\t\r]/);
    }
    for (const payload of [seriesDescription, segmentationLabel, segmentLabel]) {
      expect(cells.some(cell => cell.includes(payload))).toBe(true);
    }

    const filename = mockLink.setAttribute.mock.calls.find(call => call[0] === 'download')[1];
    expect(filename).not.toContain(segmentationLabel);
    expect(filename).not.toContain('evil.example');
    expect(filename).not.toMatch(/^[=+\-@\t\r]/);
  });

  it('should use default filename when label is missing', () => {
    const mockLink = {
      setAttribute: jest.fn(),
      click: jest.fn(),
      style: {},
    };
    mockDocument.createElement.mockReturnValue(mockLink);

    const segmentationData = {
      segmentationId: 'seg-123',
    };

    generateSegmentationCSVReport(segmentationData, mockInfo);

    expect(mockLink.setAttribute).toHaveBeenCalledWith(
      'download',
      expect.stringMatching(/Segmentation_Report_\d{4}-\d{2}-\d{2}\.csv/)
    );
  });
});
