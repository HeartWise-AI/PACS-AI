/**
 * @jest-environment node
 */
import fs from 'fs';
import dcmjs from 'dcmjs';
import { anonymizeDicom, newAnonymizationSession, withDicomModality } from './anonymizeDicom';
import { readStudyInstanceUID } from './dicomStudyUid';

// Synthetic ultrasound file (pydicom) with made-up identifiers: FAKE^PATIENT,
// FAKE123, birth date, accession, institution, physicians, a nurse name inside a
// sequence, a private tag, and UIDs referenced inside a sequence.
const FAKE_PHI =
  'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABESUNNAgAAAFVMBACqAAAAAgABAE9CAAACAAAAAAECAAIAVUkcADEuMi44NDAuMTAwMDguNS4xLjQuMS4xLjYuMQACAAMAVUkMADEuMi4zLjEwMC4zAAIAEABVSRQAMS4yLjg0MC4xMDAwOC4xLjIuMQACABIAVUkcADEuMi44MjYuMC4xLjM2ODAwNDMuOC40OTguMQACABMAU0gOAFBZRElDT00gMi40LjIgAgAWAEFFBgBGQUtFQUUIABYAVUkcADEuMi44NDAuMTAwMDguNS4xLjQuMS4xLjYuMQAIABgAVUkMADEuMi4zLjEwMC4zAAgAIABEQQgAMjAyNjAxMTUIAFAAU0gGAEFDQzk5OQgAYABDUwIAVVMIAIAATE8OAEZBS0UgSE9TUElUQUwgCACQAFBODABGQUtFXkRPQ1RPUiAIAHAQUE4OAEZBS0VeT1BFUkFUT1IgCABAEVNRAABAAAAA/v8A4DgAAAAIAFARVUkcADEuMi44NDAuMTAwMDguNS4xLjQuMS4xLjYuMQAIAFURVUkMADEuMi4zLjEwMC40AAkAEABMTwoARkFLRVZFTkRPUgkAARBMTwwARkFLRSBTRUNSRVQgEAAQAFBODABGQUtFXlBBVElFTlQQACAATE8IAEZBS0UxMjMgEAAwAERBCAAxOTUwMDEwMRAAQABDUwIARiAQABAQQVMEADA3NlkgAA0AVUkKADEuMi4zLjEwMAAgAA4AVUkMADEuMi4zLjEwMC4yACAAEABTSAIAUzEgAFIAVUkMADEuMi4zLjEwMC45ACgAAgBVUwIAAQAoAAQAQ1MMAE1PTk9DSFJPTUUyICgAEABVUwIAAgAoABEAVVMCAAIAKAAAAVVTAgAIACgAAQFVUwIACAAoAAIBVVMCAAcAKAADAVVTAgAAAEAAMKdTUQAAGgAAAP7/AOASAAAAQAAjoVBOCgBGQUtFXk5VUlNF4H8QAE9CAAAEAAAAAQIDBA==';

const decode = (b64: string) => {
  const bytes = Buffer.from(b64, 'base64');
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
};
const latin1 = (buffer: ArrayBuffer) => Buffer.from(buffer).toString('latin1');

describe('anonymizeDicom', () => {
  it('removes identifiers and private tags, and keeps what the models need', () => {
    const out = anonymizeDicom(decode(FAKE_PHI), newAnonymizationSession());
    const text = latin1(out);
    for (const secret of [
      'FAKE^PATIENT',
      'FAKE123',
      '19500101',
      'ACC999',
      'FAKE HOSPITAL',
      'FAKE^DOCTOR',
      'FAKE^OPERATOR',
      'FAKE^NURSE',
      'FAKE SECRET',
      'FAKEVENDOR',
      'FAKEAE',
      '1.2.3.100',
    ]) {
      expect(text).not.toContain(secret);
    }
    const { dict } = dcmjs.data.DicomMessage.readFile(out);
    const ds = dcmjs.data.DicomMetaDictionary.naturalizeDataset(dict);
    expect(ds.PatientName).toEqual([{ Alphabetic: 'ANONYMOUS^UPLOAD' }]);
    expect(ds.PatientID).toMatch(/^UPLOAD-[0-9A-F]{12}$/);
    expect(ds.PatientIdentityRemoved).toBe('YES');
    expect(ds.Modality).toBe('US');
    expect(ds.StudyDate).toBe('20260115');
    expect(ds.PatientSex).toBe('F');
    expect(ds.PatientAge).toBe('076Y');
    expect(ds.SOPClassUID).toBe('1.2.840.10008.5.1.4.1.1.6.1');
    expect(ds.StudyInstanceUID).toMatch(/^2\.25\./);
    expect(ds.ReferencedImageSequence[0].ReferencedSOPInstanceUID).toMatch(/^2\.25\./);
    expect(readStudyInstanceUID(out)).toBe(ds.StudyInstanceUID);
    if (process.env.DICOM_OUT) {
      fs.writeFileSync(`${process.env.DICOM_OUT}/anon.dcm`, Buffer.from(out));
    }
  });

  it('maps the same study to the same new UID and patient within a batch, not across', () => {
    const session = newAnonymizationSession();
    const a = anonymizeDicom(decode(FAKE_PHI), session);
    const b = anonymizeDicom(decode(FAKE_PHI), session);
    const c = anonymizeDicom(decode(FAKE_PHI), newAnonymizationSession());
    expect(readStudyInstanceUID(a)).toBe(readStudyInstanceUID(b));
    expect(readStudyInstanceUID(a)).not.toBe(readStudyInstanceUID(c));
    expect(session.patientIds.size).toBe(1);
  });

  it('sets the exam type the user chose', () => {
    const natural = (buffer: ArrayBuffer) =>
      dcmjs.data.DicomMetaDictionary.naturalizeDataset(
        dcmjs.data.DicomMessage.readFile(buffer).dict
      );
    const anonymized = natural(
      anonymizeDicom(decode(FAKE_PHI), newAnonymizationSession(), { modality: 'XA' })
    );
    expect(anonymized.Modality).toBe('XA');
    const kept = natural(withDicomModality(decode(FAKE_PHI), 'DX'));
    expect(kept.Modality).toBe('DX');
    expect(kept.PatientID).toBe('FAKE123');
    expect(kept.StudyInstanceUID).toBe('1.2.3.100');
  });
  it('puts the file into a given study when re-uploading, with fresh series and SOP UIDs', () => {
    const target = '2.25.111111111111111111111111111111111111';
    const out = anonymizeDicom(decode(FAKE_PHI), newAnonymizationSession(), {
      studyInstanceUID: target,
    });
    expect(readStudyInstanceUID(out)).toBe(target);
    const dict = dcmjs.data.DicomMessage.readFile(out).dict as Record<
      string,
      { Value?: unknown[] }
    >;
    expect(dict['0020000E'].Value?.[0]).not.toBe(target);
    expect(String(dict['0020000E'].Value?.[0])).toMatch(/^2\.25\./);
    expect(latin1(out)).not.toContain('FAKE^PATIENT');
  });
});
