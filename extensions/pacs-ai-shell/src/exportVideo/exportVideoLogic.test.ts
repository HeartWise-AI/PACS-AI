import {
  bitrateFor,
  chooseFormat,
  clampFps,
  clampRange,
  defaultFileName,
  defaultFps,
  frameCountOf,
  frameIndices,
  h264Codec,
  isExportableDisplaySet,
  keptImageRect,
  outputSize,
  safeFileName,
  TOP_BANNER_FRACTION,
  ultrasoundRegionBounds,
} from './exportVideoLogic';

describe('export video: which viewports', () => {
  test('US and XA with more than one frame are exportable', () => {
    expect(isExportableDisplaySet({ Modality: 'US', numImageFrames: 60 })).toBe(true);
    expect(isExportableDisplaySet({ Modality: 'XA', instance: { NumberOfFrames: '45' } })).toBe(true);
    expect(isExportableDisplaySet({ Modality: 'US', numImageFrames: 1 })).toBe(false);
    expect(isExportableDisplaySet({ Modality: 'CT', numImageFrames: 200 })).toBe(false);
    expect(isExportableDisplaySet({ Modality: 'DOC' })).toBe(false);
    expect(isExportableDisplaySet(undefined)).toBe(false);
  });

  test('frame count falls back to the images of a stack', () => {
    expect(frameCountOf({ images: [1, 2, 3] })).toBe(3);
    expect(frameCountOf({})).toBe(0);
  });
});

describe('export video: frames and rate', () => {
  test('all frames by default, range clamped and ordered', () => {
    expect(frameIndices(1, 5, 5)).toEqual([0, 1, 2, 3, 4]);
    expect(frameIndices(4, 2, 5)).toEqual([1, 2, 3]);
    expect(frameIndices(-3, 99, 4)).toEqual([0, 1, 2, 3]);
    expect(frameIndices(NaN, NaN, 3)).toEqual([0, 1, 2]);
    expect(frameIndices(1, 1, 0)).toEqual([]);
    expect(clampRange(2.6, 3.2, 10)).toEqual([3, 3]);
  });

  test('default fps is the series rate (Cine Rate, Frame Time Vector), else 24', () => {
    expect(defaultFps({ Modality: 'US', instance: { CineRate: 49 } as never })).toBe(49);
    expect(defaultFps({ Modality: 'XA', instance: { FrameTimeVector: '0\\133\\133\\134' } as never })).toBe(7.5);
    expect(defaultFps({ Modality: 'XA', FrameRate: 66.7 })).toBe(15);
    expect(defaultFps({ Modality: 'US' })).toBe(24);
  });

  test('fps is kept between 1 and 120', () => {
    expect(clampFps(0)).toBe(24);
    expect(clampFps(500)).toBe(120);
    expect(clampFps(7.46)).toBe(7.5);
  });
});

describe('export video: size and crop', () => {
  test('output size: even, longest side = choice, native capped at 1920', () => {
    expect(outputSize('512', 800, 600)).toEqual({ width: 512, height: 384 });
    expect(outputSize('1024', 601, 801)).toEqual({ width: 768, height: 1024 });
    expect(outputSize('native', 801, 601)).toEqual({ width: 802, height: 602 });
    expect(outputSize('native', 4000, 2000)).toEqual({ width: 1920, height: 960 });
    expect(outputSize('native', 0, 0)).toEqual({ width: 512, height: 512 });
  });

  test('hide top banner: US regions when present, else the top share of the image', () => {
    const regions = ultrasoundRegionBounds({
      instance: {
        SequenceOfUltrasoundRegions: [
          { RegionLocationMinX0: 100, RegionLocationMinY0: 80, RegionLocationMaxX1: 700, RegionLocationMaxY1: 560 },
          { RegionLocationMinX0: 50, RegionLocationMinY0: 570, RegionLocationMaxX1: 750, RegionLocationMaxY1: 590 },
        ],
      },
    });
    expect(regions).toEqual({ x: 50, y: 80, width: 701, height: 511 });
    expect(keptImageRect(800, 600, true, regions)).toEqual({ x: 50, y: 80, width: 701, height: 511 });
    expect(keptImageRect(800, 600, false, regions)).toEqual({ x: 0, y: 0, width: 800, height: 600 });
    const cut = Math.round(600 * TOP_BANNER_FRACTION);
    expect(keptImageRect(800, 600, true, null)).toEqual({ x: 0, y: cut, width: 800, height: 600 - cut });
    expect(ultrasoundRegionBounds({ instance: {} })).toBeNull();
  });
});

describe('export video: encoder choice and names', () => {
  test('MP4 when WebCodecs H.264 works, else WebM, else nothing', () => {
    expect(chooseFormat({ webCodecsH264: true, mediaRecorderWebm: true })).toBe('mp4');
    expect(chooseFormat({ webCodecsH264: false, mediaRecorderWebm: true })).toBe('webm');
    expect(chooseFormat({ webCodecsH264: true, mediaRecorderWebm: true }, 'webm')).toBe('webm');
    expect(chooseFormat({ webCodecsH264: true, mediaRecorderWebm: false }, 'webm')).toBe('mp4');
    expect(chooseFormat({ webCodecsH264: false, mediaRecorderWebm: false })).toBeNull();
  });

  test('codec level and bitrate follow the size', () => {
    expect(h264Codec(1280, 720)).toBe('avc1.42001f');
    expect(h264Codec(1920, 1080)).toBe('avc1.640028');
    expect(bitrateFor(512, 512, 30)).toBe(1_572_864);
    expect(bitrateFor(10, 10, 1)).toBe(1_000_000);
  });

  test('file names carry no identifiers and are safe', () => {
    expect(defaultFileName('XA')).toBe('angio-cine');
    expect(defaultFileName('US')).toBe('echo-cine');
    expect(safeFileName('a/b:c', 'mp4')).toBe('a_b_c.mp4');
    expect(safeFileName('clip.webm', 'mp4')).toBe('clip.mp4');
    expect(safeFileName('', 'webm')).toBe('cine.webm');
  });
});
