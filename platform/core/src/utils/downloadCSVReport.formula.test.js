import dcmjs from 'dcmjs';
import downloadCSVReport from './downloadCSVReport';
import { DicomMetadataStore } from '../services/DicomMetadataStore/DicomMetadataStore';
import formatPN from './formatPN';
import {
  installDownloadCapture,
  parseCsv,
  spreadsheetText,
} from './spreadsheetFormulaSpec';

const { DicomMetaDictionary } = dcmjs.data;

function naturalizePatient() {
  return DicomMetaDictionary.naturalizeDataset({
    '00100010': { vr: 'PN', Value: [{ Alphabetic: '=B1^Last' }] },
    '00100020': { vr: 'LO', Value: ['=A1'] },
    '0020000D': { vr: 'UI', Value: ['1.2.840.formula.study'] },
    '0020000E': { vr: 'UI', Value: ['1.2.840.formula.series'] },
    '00080018': { vr: 'UI', Value: ['1.2.840.formula.sop'] },
  });
}

describe('downloadCSVReport formula injection', () => {
  it('prefixes DICOM patient fields and measurement text that a spreadsheet would run', () => {
    const instance = naturalizePatient();
    const patientName = formatPN(instance.PatientName);
    expect(instance.PatientID).toBe('=A1');
    expect(patientName).toBe('=B1, Last');

    DicomMetadataStore.addInstances([instance]);

    const capture = installDownloadCapture();
    const annotation = '=SUM(A1,B1)';
    const label = '@B1';
    downloadCSVReport([
      {
        uid: 'measurement-1',
        referenceStudyUID: instance.StudyInstanceUID,
        referenceSeriesUID: instance.SeriesInstanceUID,
        SOPInstanceUID: instance.SOPInstanceUID,
        label,
        getReport: () => ({
          columns: ['Text'],
          values: [annotation],
        }),
      },
    ]);

    const rows = parseCsv(capture.csvFromDataUrl());
    const header = rows[0];
    const data = rows[1];
    const value = name => data[header.indexOf(name)];

    expect(value('Patient ID')).toBe(spreadsheetText(instance.PatientID));
    expect(value('Patient Name')).toBe(spreadsheetText(patientName));
    expect(value('Label')).toBe(spreadsheetText(label));
    expect(value('Text')).toBe(spreadsheetText(annotation));
    expect(value('StudyInstanceUID')).toBe(instance.StudyInstanceUID);
  });
});
