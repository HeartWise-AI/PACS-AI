import dcmjs from 'dcmjs';
import createAndDownloadTMTVReport from '../../tmtv/src/utils/createAndDownloadTMTVReport';
import formatPN from '../../../platform/core/src/utils/formatPN';
import {
  installDownloadCapture,
  parseCsv,
  spreadsheetText,
} from '../../../platform/core/src/utils/spreadsheetFormulaSpec';

const { DicomMetaDictionary } = dcmjs.data;

describe('createAndDownloadTMTVReport formula injection', () => {
  it('prefixes patient identifiers and the segmentation label', () => {
    const instance = DicomMetaDictionary.naturalizeDataset({
      '00100010': { vr: 'PN', Value: [{ Alphabetic: '=B1&B2' }] },
      '00100020': { vr: 'LO', Value: ['+A1'] },
      '00080020': { vr: 'DA', Value: ['20200101'] },
    });
    const patientName = formatPN(instance.PatientName);
    expect(patientName).toBe('=B1&B2');

    const label = '-Lesion';
    const capture = installDownloadCapture();
    createAndDownloadTMTVReport(
      {
        'seg-1': {
          id: 'seg-1',
          label,
          PatientID: instance.PatientID,
          PatientName: patientName,
          StudyInstanceUID: '1.2.3',
          SeriesInstanceUID: '1.2.3.4',
          StudyDate: instance.StudyDate,
        },
      },
      [{ key: 'Total Metabolic Tumor Volume', value: { tmtv: '1.5000' } }]
    );

    const rows = parseCsv(capture.csvFromBlob());
    const header = rows[0];
    const data = rows[1];
    expect(data[header.indexOf('label')]).toBe(spreadsheetText(label));
    expect(data[header.indexOf('PatientID')]).toBe(spreadsheetText(instance.PatientID));
    expect(data[header.indexOf('PatientName')]).toBe(spreadsheetText(patientName));
    expect(data[header.indexOf('StudyDate')]).toBe('20200101');

    const footerId = rows.find(row => row[0] === 'Patient ID');
    expect(footerId?.[1]).toBe(spreadsheetText(instance.PatientID));
  });
});
