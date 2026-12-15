/**
 * Reads the StudyInstanceUID (0020,000D) of a DICOM Part 10 file without a DICOM
 * library: the work list needs it to open the uploaded study with AI. Handles
 * explicit and implicit VR little endian, including sequences of undefined
 * length before the tag. Returns null for anything else (big endian, deflated,
 * truncated).
 */

const IMPLICIT_VR_LITTLE_ENDIAN = '1.2.840.10008.1.2';
const DEFLATED = '1.2.840.10008.1.2.1.99';
const BIG_ENDIAN = '1.2.840.10008.1.2.2';
const LONG_VRS = new Set([
  'OB',
  'OD',
  'OF',
  'OL',
  'OV',
  'OW',
  'SQ',
  'SV',
  'UC',
  'UN',
  'UR',
  'UT',
  'UV',
]);
const UNDEFINED = 0xffffffff;
const STUDY_UID_TAG = 0x0020000d;
const ITEM = 0xfffee000;
const ITEM_END = 0xfffee00d;
const SEQUENCE_END = 0xfffee0dd;

class Reader {
  constructor(
    private view: DataView,
    public offset: number,
    private explicit: boolean
  ) {}

  get length() {
    return this.view.byteLength;
  }

  private ascii(offset: number, length: number): string {
    let text = '';
    for (let i = 0; i < length; i++) {
      text += String.fromCharCode(this.view.getUint8(offset + i));
    }
    return text;
  }

  /** Reads one element header; returns its tag, VR and value length. */
  header(): { tag: number; vr: string; length: number } {
    const group = this.view.getUint16(this.offset, true);
    const element = this.view.getUint16(this.offset + 2, true);
    const tag = ((group << 16) | element) >>> 0;
    if (group === 0xfffe) {
      const length = this.view.getUint32(this.offset + 4, true);
      this.offset += 8;
      return { tag, vr: '', length };
    }
    if (!this.explicit) {
      const length = this.view.getUint32(this.offset + 4, true);
      this.offset += 8;
      return { tag, vr: '', length };
    }
    const vr = this.ascii(this.offset + 4, 2);
    if (LONG_VRS.has(vr)) {
      const length = this.view.getUint32(this.offset + 8, true);
      this.offset += 12;
      return { tag, vr, length };
    }
    const length = this.view.getUint16(this.offset + 6, true);
    this.offset += 8;
    return { tag, vr, length };
  }

  value(length: number): string {
    const text = this.ascii(this.offset, length);
    this.offset += length;
    return text;
  }

  /** Skips a value of undefined length (a sequence or encapsulated pixel data). */
  skipUndefined(): void {
    while (this.offset + 8 <= this.length) {
      const { tag, length } = this.header();
      if (tag === SEQUENCE_END) {
        return;
      }
      if (tag === ITEM || tag === ITEM_END) {
        if (tag === ITEM && length === UNDEFINED) {
          this.skipItem();
        } else if (tag === ITEM) {
          this.offset += length;
        }
        continue;
      }
      // An element directly in an undefined-length value: skip it too.
      this.skipValue(length);
    }
  }

  /** Skips the elements of an item of undefined length. */
  private skipItem(): void {
    while (this.offset + 8 <= this.length) {
      const { tag, length } = this.header();
      if (tag === ITEM_END) {
        return;
      }
      this.skipValue(length);
    }
  }

  skipValue(length: number): void {
    if (length === UNDEFINED) {
      this.skipUndefined();
    } else {
      this.offset += length;
    }
  }
}

const trimUid = (value: string) => value.replace(/[\0 ]+$/, '').trim();

export function readStudyInstanceUID(buffer: ArrayBuffer): string | null {
  try {
    if (buffer.byteLength < 132) {
      return null;
    }
    const view = new DataView(buffer);
    const meta = new Reader(view, 132, true);
    let transferSyntax = '';
    // File meta information (group 0002), always explicit VR little endian.
    while (meta.offset + 8 <= meta.length && view.getUint16(meta.offset, true) === 0x0002) {
      const { tag, length } = meta.header();
      if (tag === 0x00020010) {
        transferSyntax = trimUid(meta.value(length));
      } else {
        meta.skipValue(length);
      }
    }
    if (transferSyntax === DEFLATED || transferSyntax === BIG_ENDIAN) {
      return null;
    }
    const dataset = new Reader(view, meta.offset, transferSyntax !== IMPLICIT_VR_LITTLE_ENDIAN);
    while (dataset.offset + 8 <= dataset.length) {
      const { tag, length } = dataset.header();
      if (tag === STUDY_UID_TAG) {
        if (length === UNDEFINED || dataset.offset + length > dataset.length) {
          return null;
        }
        return trimUid(dataset.value(length)) || null;
      }
      if (tag > STUDY_UID_TAG) {
        return null;
      }
      dataset.skipValue(length);
    }
    return null;
  } catch {
    return null;
  }
}
