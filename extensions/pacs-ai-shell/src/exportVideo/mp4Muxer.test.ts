import { muxH264 } from './mp4Muxer';

type Box = { type: string; start: number; size: number; body: number };

function readBoxes(data: Uint8Array, start = 0, end = data.length): Box[] {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const boxes: Box[] = [];
  let offset = start;
  while (offset + 8 <= end) {
    const size = view.getUint32(offset);
    const type = String.fromCharCode(...data.slice(offset + 4, offset + 8));
    boxes.push({ type, start: offset, size, body: offset + 8 });
    if (size < 8) {
      break;
    }
    offset += size;
  }
  return boxes;
}

function find(data: Uint8Array, path: string[]): Box {
  let boxes = readBoxes(data);
  let box: Box | undefined;
  const fullBoxes = new Set(['stsd']);
  for (const type of path) {
    box = boxes.find(b => b.type === type);
    if (!box) {
      throw new Error(`missing ${type}`);
    }
    const childStart = box.body + (fullBoxes.has(type) ? 8 : type === 'avc1' ? 78 : 0);
    boxes = readBoxes(data, childStart, box.start + box.size);
  }
  return box as Box;
}

describe('mp4Muxer', () => {
  const samples = [
    { data: new Uint8Array([0, 0, 0, 2, 0x65, 0x88]), key: true },
    { data: new Uint8Array([0, 0, 0, 1, 0x41]), key: false },
    { data: new Uint8Array([0, 0, 0, 1, 0x41]), key: false },
  ];
  const avcC = new Uint8Array([1, 0x42, 0, 0x1f, 0xff, 0xe1, 0, 0]);
  const file = muxH264({ width: 512, height: 384, timescale: 90000, sampleDuration: 3000, avcC, samples });
  const view = new DataView(file.buffer);

  test('top level is ftyp, moov, mdat and the sizes add up', () => {
    const top = readBoxes(file);
    expect(top.map(b => b.type)).toEqual(['ftyp', 'moov', 'mdat']);
    expect(top.reduce((sum, b) => sum + b.size, 0)).toBe(file.length);
  });

  test('the sample table describes every frame and points into mdat', () => {
    const stsz = find(file, ['moov', 'trak', 'mdia', 'minf', 'stbl', 'stsz']);
    expect(view.getUint32(stsz.body + 8)).toBe(3);
    expect(view.getUint32(stsz.body + 12)).toBe(6);
    const stco = find(file, ['moov', 'trak', 'mdia', 'minf', 'stbl', 'stco']);
    const offset = view.getUint32(stco.body + 8);
    const mdat = readBoxes(file).find(b => b.type === 'mdat');
    expect(offset).toBe(mdat.body);
    expect(Array.from(file.slice(offset, offset + 6))).toEqual([0, 0, 0, 2, 0x65, 0x88]);
    const stss = find(file, ['moov', 'trak', 'mdia', 'minf', 'stbl', 'stss']);
    expect(view.getUint32(stss.body + 4)).toBe(1);
    expect(view.getUint32(stss.body + 8)).toBe(1);
  });

  test('timing: 3 frames of 1/30 s = 100 ms, size and avcC kept', () => {
    const mvhd = find(file, ['moov', 'mvhd']);
    expect(view.getUint32(mvhd.body + 12)).toBe(1000);
    expect(view.getUint32(mvhd.body + 16)).toBe(100);
    const mdhd = find(file, ['moov', 'trak', 'mdia', 'mdhd']);
    expect(view.getUint32(mdhd.body + 12)).toBe(90000);
    expect(view.getUint32(mdhd.body + 16)).toBe(9000);
    const avc1 = find(file, ['moov', 'trak', 'mdia', 'minf', 'stbl', 'stsd', 'avc1']);
    expect(view.getUint16(avc1.body + 24)).toBe(512);
    expect(view.getUint16(avc1.body + 26)).toBe(384);
    const avcCBox = find(file, ['moov', 'trak', 'mdia', 'minf', 'stbl', 'stsd', 'avc1', 'avcC']);
    expect(Array.from(file.slice(avcCBox.body, avcCBox.start + avcCBox.size))).toEqual(Array.from(avcC));
  });

  test('refuses an empty video', () => {
    expect(() => muxH264({ width: 2, height: 2, timescale: 90000, sampleDuration: 3000, avcC, samples: [] })).toThrow();
  });
});
