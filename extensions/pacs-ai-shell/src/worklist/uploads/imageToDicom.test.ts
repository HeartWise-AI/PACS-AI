import fs from 'fs';
import {
  isGrey,
  isPlainImage,
  newUploadStudy,
  randomUid,
  secondaryCaptureFile,
  SECONDARY_CAPTURE_SOP_CLASS,
} from './imageToDicom';
import { isDicomPart10 } from './uploadsModel';

const image = (width: number, height: number, colour: boolean) => {
  const rgba = new Uint8Array(width * height * 4);
  for (let p = 0; p < width * height; p++) {
    const v = (p * 37) % 256;
    rgba.set([v, colour ? 255 - v : v, v, 255], p * 4);
  }
  return { width, height, rgba };
};

const ascii = (buffer: ArrayBuffer) => Buffer.from(buffer).toString('latin1');

describe('imageToDicom', () => {
  it('recognises plain images by type or extension', () => {
    expect(isPlainImage({ name: 'chest.PNG' })).toBe(true);
    expect(isPlainImage({ name: 'x', type: 'image/jpeg' })).toBe(true);
    expect(isPlainImage({ name: 'IM0001', type: '' })).toBe(false);
    expect(isPlainImage({ name: 'report.pdf', type: 'application/pdf' })).toBe(false);
  });

  it('makes valid 2.25 UIDs of at most 64 characters', () => {
    const uid = randomUid(bytes => bytes.fill(255));
    expect(uid).toMatch(/^2\.25\.[1-9][0-9]*$/);
    expect(uid.length).toBeLessThanOrEqual(64);
    expect(randomUid()).not.toBe(randomUid());
  });

  it('detects grey images', () => {
    expect(isGrey(image(4, 4, false).rgba)).toBe(true);
    expect(isGrey(image(4, 4, true).rgba)).toBe(false);
  });

  it('writes a Part 10 Secondary Capture with no patient identifiers', () => {
    const study = newUploadStudy(new Date(2026, 11, 2, 9, 5, 7));
    const file = secondaryCaptureFile(image(3, 2, false), {
      study,
      instanceNumber: 1,
      modality: 'DX',
    });
    expect(isDicomPart10(file)).toBe(true);
    const text = ascii(file);
    expect(text).toContain(SECONDARY_CAPTURE_SOP_CLASS);
    expect(text).toContain(study.studyInstanceUID);
    expect(text).toContain('ANONYMOUS^UPLOAD');
    expect(text).toContain('MONOCHROME2');
    expect(text).toContain('20261202');
    // 128 preamble + DICM + header + 6 grey pixels at the very end.
    expect(file.byteLength % 2).toBe(0);
    if (process.env.DICOM_OUT) {
      fs.writeFileSync(`${process.env.DICOM_OUT}/grey.dcm`, Buffer.from(file));
      fs.writeFileSync(
        `${process.env.DICOM_OUT}/rgb.dcm`,
        Buffer.from(
          secondaryCaptureFile(image(5, 3, true), { study, instanceNumber: 2, modality: 'OT' })
        )
      );
    }
  });

  it('stores colour images as RGB', () => {
    const file = secondaryCaptureFile(image(2, 2, true), {
      study: newUploadStudy(),
      instanceNumber: 1,
      modality: 'OT',
    });
    expect(ascii(file)).toContain('RGB');
    expect(ascii(file)).not.toContain('MONOCHROME2');
  });

  it('refuses an empty image', () => {
    expect(() =>
      secondaryCaptureFile(
        { width: 0, height: 0, rgba: new Uint8Array() },
        {
          study: newUploadStudy(),
          instanceNumber: 1,
          modality: 'OT',
        }
      )
    ).toThrow();
  });
});

describe('detectImageModality', () => {
  const { detectImageModality } = jest.requireActual('./imageToDicom');
  const grey = image(10, 10, false);
  const doppler = (() => {
    const img = image(10, 10, false);
    img.rgba.set([255, 0, 0, 255], 0); // 1 % red pixels
    return img;
  })();
  const photo = image(10, 10, true);

  it('uses a hint in the file name first', () => {
    expect(detectImageModality('echo_4ch.png', grey)).toBe('US');
    expect(detectImageModality('Angio-LAD.jpg', grey)).toBe('XA');
    expect(detectImageModality('cxr_pa.png', photo)).toBe('DX');
    expect(detectImageModality('rx_thorax.png', photo)).toBe('DX');
  });

  it('otherwise reads the pixels: grey → X-ray, a little colour → ultrasound, else other', () => {
    expect(detectImageModality('IMG_0001.png', grey)).toBe('DX');
    expect(detectImageModality('IMG_0002.png', doppler)).toBe('US');
    expect(detectImageModality('IMG_0003.png', photo)).toBe('OT');
  });
});
