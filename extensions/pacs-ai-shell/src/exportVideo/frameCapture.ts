/**
 * Draws one frame of the active cornerstone stack viewport into an output
 * canvas: the viewport's own image canvas (window/level and zoom as shown),
 * cropped to the kept part of the image, optionally with the annotation SVG
 * layer and a watermark. The viewer's text overlays (patient name, series,
 * W/L...) are HTML elements and are never read, so they cannot be burned in.
 *
 * Uses only the viewport object the OHIF cornerstoneViewportService returns
 * (no @cornerstonejs import), so it follows the cornerstone version of the app.
 */
import { Rect } from './exportVideoLogic';

/** The parts of a cornerstone StackViewport this file uses. */
export type StackViewportLike = {
  element: HTMLElement;
  canvas: HTMLCanvasElement;
  getImageIds(): string[];
  getCurrentImageIdIndex(): number;
  setImageIdIndex(index: number): Promise<unknown>;
  render(): void;
  worldToCanvas(world: number[]): number[];
  getImageData(): { dimensions?: number[]; imageData?: { indexToWorld(index: number[]): number[] } } | undefined;
};

const RENDERED_EVENT = 'CORNERSTONE_IMAGE_RENDERED';

export function isStackViewport(viewport: unknown): viewport is StackViewportLike {
  const v = viewport as Partial<StackViewportLike> | undefined;
  return (
    !!v &&
    typeof v.getImageIds === 'function' &&
    typeof v.setImageIdIndex === 'function' &&
    typeof v.worldToCanvas === 'function' &&
    !!v.canvas &&
    !!v.element
  );
}

/** Image columns x rows of the frame shown. */
export function imageSize(viewport: StackViewportLike): { columns: number; rows: number } {
  const dims = viewport.getImageData()?.dimensions;
  return { columns: Number(dims?.[0]) || viewport.canvas.width, rows: Number(dims?.[1]) || viewport.canvas.height };
}

/** Image-pixel rectangle -> rectangle of the viewport canvas (device pixels). */
export function imageRectToCanvas(viewport: StackViewportLike, rect: Rect): Rect | null {
  const data = viewport.getImageData()?.imageData;
  if (!data?.indexToWorld) {
    return null;
  }
  // All four corners: under a planar rotation (not a multiple of 90°) two
  // opposite corners do not bound the rotated rectangle.
  const corners = [
    [rect.x, rect.y],
    [rect.x + rect.width, rect.y],
    [rect.x, rect.y + rect.height],
    [rect.x + rect.width, rect.y + rect.height],
  ].map(([x, y]) => viewport.worldToCanvas(data.indexToWorld([x - 0.5, y - 0.5, 0])));
  const ratio = viewport.canvas.width / Math.max(1, viewport.element.clientWidth || viewport.canvas.width);
  const xs = corners.map(c => c[0] * ratio);
  const ys = corners.map(c => c[1] * ratio);
  const x = Math.max(0, Math.min(...xs));
  const y = Math.max(0, Math.min(...ys));
  const width = Math.min(viewport.canvas.width, Math.max(...xs)) - x;
  const height = Math.min(viewport.canvas.height, Math.max(...ys)) - y;
  return width > 1 && height > 1 ? { x, y, width, height } : null;
}

function waitForRender(element: HTMLElement, timeoutMs = 2000): Promise<void> {
  return new Promise(resolve => {
    let done = false;
    const finish = () => {
      if (!done) {
        done = true;
        element.removeEventListener(RENDERED_EVENT, finish);
        // One animation frame more: the canvas is composited after the event.
        requestAnimationFrame(() => resolve());
      }
    };
    element.addEventListener(RENDERED_EVENT, finish);
    setTimeout(finish, timeoutMs);
  });
}

/** Shows frame `index` in the viewport and waits until it is drawn. */
export async function showFrame(viewport: StackViewportLike, index: number): Promise<void> {
  if (viewport.getCurrentImageIdIndex() === index) {
    viewport.render();
    await waitForRender(viewport.element, 300);
    return;
  }
  const rendered = waitForRender(viewport.element);
  await viewport.setImageIdIndex(index);
  viewport.render();
  await rendered;
}

function annotationLayer(element: HTMLElement): SVGSVGElement | null {
  const svg = element.querySelector('svg.svg-layer') as SVGSVGElement | null;
  return svg && svg.childElementCount ? svg : null;
}

function svgToImage(svg: SVGSVGElement): Promise<HTMLImageElement | null> {
  const clone = svg.cloneNode(true) as SVGSVGElement;
  const { width, height } = svg.getBoundingClientRect();
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  clone.setAttribute('width', String(width));
  clone.setAttribute('height', String(height));
  const url = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(clone));
  return new Promise(resolve => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => resolve(null);
    image.src = url;
  });
}

export function drawWatermark(context: CanvasRenderingContext2D, width: number, height: number, text: string): void {
  const size = Math.max(11, Math.round(Math.min(width, height) * 0.03));
  context.save();
  context.font = `600 ${size}px Inter, system-ui, sans-serif`;
  const textWidth = context.measureText(text).width;
  const padX = size * 0.6;
  const padY = size * 0.4;
  const boxWidth = textWidth + padX * 2;
  const boxHeight = size + padY * 2;
  const x = (width - boxWidth) / 2;
  const y = height - boxHeight - size * 0.6;
  context.fillStyle = 'rgba(0, 0, 0, 0.72)';
  context.fillRect(x, y, boxWidth, boxHeight);
  context.fillStyle = '#ffffff';
  context.textBaseline = 'middle';
  context.fillText(text, x + padX, y + boxHeight / 2);
  context.restore();
}

export type DrawOptions = {
  /** Kept part of the image, image pixels. */
  keep: Rect;
  annotations: boolean;
  watermark?: string;
};

/** Draws the frame currently shown in the viewport into `out`. */
export async function drawCurrentFrame(
  viewport: StackViewportLike,
  out: HTMLCanvasElement,
  options: DrawOptions
): Promise<void> {
  const context = out.getContext('2d');
  context.fillStyle = '#000';
  context.fillRect(0, 0, out.width, out.height);
  const source = imageRectToCanvas(viewport, options.keep) ?? {
    x: 0,
    y: 0,
    width: viewport.canvas.width,
    height: viewport.canvas.height,
  };
  context.drawImage(viewport.canvas, source.x, source.y, source.width, source.height, 0, 0, out.width, out.height);
  if (options.annotations) {
    const svg = annotationLayer(viewport.element);
    const image = svg && (await svgToImage(svg));
    if (image) {
      const ratio = viewport.canvas.width / Math.max(1, viewport.element.clientWidth || viewport.canvas.width);
      context.drawImage(
        image,
        source.x / ratio,
        source.y / ratio,
        source.width / ratio,
        source.height / ratio,
        0,
        0,
        out.width,
        out.height
      );
    }
  }
  if (options.watermark) {
    drawWatermark(context, out.width, out.height, options.watermark);
  }
}

/** Kept-rectangle aspect in output pixels (follows the on-screen pixel spacing). */
export function keptCanvasSize(viewport: StackViewportLike, keep: Rect): { width: number; height: number } {
  const rect = imageRectToCanvas(viewport, keep);
  return rect ? { width: rect.width, height: rect.height } : { width: keep.width, height: keep.height };
}
