/**
 * Pure helpers of the "Export video" tool (no DOM, no cornerstone): which
 * viewports can be exported, frame range, frame rate, output size, crop and
 * encoder choice. The tool itself is in ExportVideoDialog / frameCapture.
 */
import { preferredFrameRate } from '../viewerBehaviour/cineAutoplay';

/** Cine loops are exported for these modalities (as the cine autoplay). */
export const EXPORT_VIDEO_MODALITIES = ['US', 'XA'];

/** Longest side of an exported video: H.264 High 4.0 stays within 1080p. */
export const MAX_VIDEO_SIDE = 1920;

/** Share of the image height hidden by "Hide top banner" without US regions. */
export const TOP_BANNER_FRACTION = 0.12;

export type SizeChoice = 'native' | '512' | '1024';
export type VideoFormat = 'mp4' | 'webm';

export type Rect = { x: number; y: number; width: number; height: number };

type DisplaySetLike = {
  Modality?: string;
  numImageFrames?: number;
  isMultiFrame?: boolean;
  images?: unknown[];
  instance?: { NumberOfFrames?: unknown; SequenceOfUltrasoundRegions?: unknown };
  FrameRate?: number;
};

export function isCineModality(modality?: string): boolean {
  return typeof modality === 'string' && EXPORT_VIDEO_MODALITIES.some(code => modality.includes(code));
}

/** Frames of a display set (multi-frame instance, or a stack of frames). */
export function frameCountOf(displaySet?: DisplaySetLike): number {
  if (!displaySet) {
    return 0;
  }
  const declared = Number(displaySet.numImageFrames ?? displaySet.instance?.NumberOfFrames);
  if (Number.isFinite(declared) && declared > 0) {
    return declared;
  }
  return Array.isArray(displaySet.images) ? displaySet.images.length : 0;
}

/** A US or XA display set with more than one frame. */
export function isExportableDisplaySet(displaySet?: DisplaySetLike): boolean {
  return !!displaySet && isCineModality(displaySet.Modality) && frameCountOf(displaySet) > 1;
}

/** The export's default frame rate: the series' (Cine Rate, Frame Time, ...). */
export function defaultFps(displaySet?: DisplaySetLike): number {
  return preferredFrameRate(displaySet as Parameters<typeof preferredFrameRate>[0]);
}

export function clampFps(fps: number): number {
  if (!Number.isFinite(fps) || fps <= 0) {
    return 24;
  }
  return Math.min(120, Math.max(1, Math.round(fps * 10) / 10));
}

/** A 1-based inclusive frame range, clamped to [1, total] and ordered. */
export function clampRange(from: number, to: number, total: number): [number, number] {
  const fix = (value: number, fallback: number) =>
    Number.isFinite(value) ? Math.min(total, Math.max(1, Math.round(value))) : fallback;
  const a = fix(from, 1);
  const b = fix(to, total);
  return a <= b ? [a, b] : [b, a];
}

/** The 0-based frame indices of a 1-based inclusive range. */
export function frameIndices(from: number, to: number, total: number): number[] {
  if (total < 1) {
    return [];
  }
  const [a, b] = clampRange(from, to, total);
  return Array.from({ length: b - a + 1 }, (_, i) => a - 1 + i);
}

const even = (value: number) => Math.max(2, Math.round(value / 2) * 2);

/**
 * Output size in pixels for a source crop of `width` x `height`: native keeps
 * the crop size, 512/1024 set the longest side; always even (H.264 4:2:0) and
 * at most MAX_VIDEO_SIDE on the long side.
 */
export function outputSize(choice: SizeChoice, width: number, height: number): { width: number; height: number } {
  if (!(width > 0) || !(height > 0)) {
    return { width: 512, height: 512 };
  }
  const longest = Math.max(width, height);
  const target = choice === 'native' ? Math.min(longest, MAX_VIDEO_SIDE) : Number(choice);
  const scale = target / longest;
  return { width: even(width * scale), height: even(height * scale) };
}

/** H.264 codec string: Baseline 3.1 up to 720p, High 4.0 above. */
export function h264Codec(width: number, height: number): string {
  return width * height <= 1280 * 720 ? 'avc1.42001f' : 'avc1.640028';
}

export type EncoderSupport = {
  webCodecsH264: boolean;
  mediaRecorderWebm: boolean;
};

/** MP4 when the browser encodes H.264 (WebCodecs), else WebM, else nothing. */
export function chooseFormat(support: EncoderSupport, wanted: VideoFormat = 'mp4'): VideoFormat | null {
  if (wanted === 'mp4' && support.webCodecsH264) {
    return 'mp4';
  }
  if (support.mediaRecorderWebm) {
    return 'webm';
  }
  return support.webCodecsH264 ? 'mp4' : null;
}

/** Union of the US regions (image pixels), or null when the header has none. */
export function ultrasoundRegionBounds(displaySet?: DisplaySetLike): Rect | null {
  const regions = displaySet?.instance?.SequenceOfUltrasoundRegions;
  const list = Array.isArray(regions) ? regions : regions ? [regions] : [];
  const boxes = list
    .map((region: Record<string, unknown>) => ({
      x0: Number(region?.RegionLocationMinX0),
      y0: Number(region?.RegionLocationMinY0),
      x1: Number(region?.RegionLocationMaxX1),
      y1: Number(region?.RegionLocationMaxY1),
    }))
    .filter(b => [b.x0, b.y0, b.x1, b.y1].every(Number.isFinite) && b.x1 > b.x0 && b.y1 > b.y0);
  if (!boxes.length) {
    return null;
  }
  const x0 = Math.min(...boxes.map(b => b.x0));
  const y0 = Math.min(...boxes.map(b => b.y0));
  const x1 = Math.max(...boxes.map(b => b.x1));
  const y1 = Math.max(...boxes.map(b => b.y1));
  return { x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 };
}

/**
 * The part of the image to keep, in image pixels: the whole image, or with
 * "Hide top banner" the US regions (where the vendor header is not) or, when
 * there are none, the image without its top TOP_BANNER_FRACTION.
 */
export function keptImageRect(
  columns: number,
  rows: number,
  hideTopBanner: boolean,
  regions: Rect | null
): Rect {
  const whole = { x: 0, y: 0, width: columns, height: rows };
  if (!hideTopBanner) {
    return whole;
  }
  if (regions) {
    const x = Math.max(0, regions.x);
    const y = Math.max(0, regions.y);
    return {
      x,
      y,
      width: Math.max(1, Math.min(columns, regions.x + regions.width) - x),
      height: Math.max(1, Math.min(rows, regions.y + regions.height) - y),
    };
  }
  const cut = Math.round(rows * TOP_BANNER_FRACTION);
  return { x: 0, y: cut, width: columns, height: rows - cut };
}

/** A file name without identifiers: "echo-cine.mp4", "angio-cine.mp4". */
export function defaultFileName(modality?: string): string {
  return modality && modality.includes('XA') ? 'angio-cine' : 'echo-cine';
}

/** Characters browsers or Windows refuse in a download name are replaced. */
export function safeFileName(name: string, format: VideoFormat): string {
  const base = (name || '').replace(/\.(mp4|webm)$/i, '').replace(/[\\/:*?"<>|]+/g, '_').trim() || 'cine';
  return `${base}.${format}`;
}

/** Bitrate for good-quality medical cine: about 0.2 bit per pixel per frame. */
export function bitrateFor(width: number, height: number, fps: number): number {
  return Math.round(Math.min(20_000_000, Math.max(1_000_000, width * height * fps * 0.2)));
}
