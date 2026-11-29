import { drawCurrentFrame, drawWatermark, imageRectToCanvas, isStackViewport, showFrame } from './frameCapture';

function fakeContext() {
  return {
    fillStyle: '',
    font: '',
    textBaseline: '',
    fillRect: jest.fn(),
    drawImage: jest.fn(),
    fillText: jest.fn(),
    measureText: jest.fn(() => ({ width: 100 })),
    save: jest.fn(),
    restore: jest.fn(),
  };
}

/** A 400x300 image shown 1:1 at offset (50, 20) in a 500x340 CSS-px element, DPR 2. */
function viewport() {
  const element = document.createElement('div');
  Object.defineProperty(element, 'clientWidth', { value: 500 });
  const overlay = document.createElement('div');
  overlay.className = 'viewport-overlay';
  overlay.textContent = 'PATIENT NAME';
  element.appendChild(overlay);
  const canvas = document.createElement('canvas');
  canvas.width = 1000;
  canvas.height = 680;
  let index = 0;
  return {
    element,
    canvas,
    getImageIds: () => ['a', 'b', 'c'],
    getCurrentImageIdIndex: () => index,
    setImageIdIndex: jest.fn(async (i: number) => {
      index = i;
      setTimeout(() => element.dispatchEvent(new Event('CORNERSTONE_IMAGE_RENDERED')), 1);
    }),
    render: jest.fn(),
    worldToCanvas: (world: number[]) => [world[0] + 50, world[1] + 20],
    getImageData: () => ({ dimensions: [400, 300, 1], imageData: { indexToWorld: (i: number[]) => [i[0] + 0.5, i[1] + 0.5, 0] } }),
  };
}

beforeAll(() => {
  (global as any).requestAnimationFrame = (cb: () => void) => setTimeout(cb, 0);
});

describe('frame capture', () => {
  test('recognises a stack viewport', () => {
    expect(isStackViewport(viewport())).toBe(true);
    expect(isStackViewport({ type: 'video' })).toBe(false);
  });

  test('maps an image rectangle to device pixels of the canvas', () => {
    expect(imageRectToCanvas(viewport(), { x: 0, y: 36, width: 400, height: 264 })).toEqual({
      x: 100,
      y: 112,
      width: 800,
      height: 528,
    });
  });

  test('draws only the viewport image canvas (never the HTML overlays) cropped, plus the watermark', async () => {
    const vp = viewport();
    const context = fakeContext();
    const out = { width: 512, height: 338, getContext: () => context } as unknown as HTMLCanvasElement;
    await drawCurrentFrame(vp, out, { keep: { x: 0, y: 36, width: 400, height: 264 }, annotations: false, watermark: 'Not for diagnostic use' });
    expect(context.drawImage).toHaveBeenCalledTimes(1);
    expect(context.drawImage).toHaveBeenCalledWith(vp.canvas, 100, 112, 800, 528, 0, 0, 512, 338);
    expect(context.fillText).toHaveBeenCalledWith('Not for diagnostic use', expect.any(Number), expect.any(Number));
    expect(context.fillText.mock.calls.flat().join(' ')).not.toContain('PATIENT NAME');
  });

  test('showFrame moves to the frame and waits for its render', async () => {
    const vp = viewport();
    await showFrame(vp, 2);
    expect(vp.setImageIdIndex).toHaveBeenCalledWith(2);
    expect(vp.getCurrentImageIdIndex()).toBe(2);
    await showFrame(vp, 2);
    expect(vp.setImageIdIndex).toHaveBeenCalledTimes(1);
  });

  test('watermark is a dark box with white text near the bottom', () => {
    const context = fakeContext();
    drawWatermark(context as unknown as CanvasRenderingContext2D, 512, 512, 'X');
    expect(context.fillRect).toHaveBeenCalled();
    const [, y] = context.fillRect.mock.calls[0];
    expect(y).toBeGreaterThan(400);
  });
});

describe('frame capture under rotation', () => {
  test('a 45° planar rotation keeps the whole rotated rectangle', () => {
    const vp = viewport();
    const c = Math.SQRT1_2;
    // rotate image coordinates by 45° around the origin, then offset
    (vp as any).worldToCanvas = (w: number[]) => [c * w[0] - c * w[1] + 300, c * w[0] + c * w[1] + 20];
    const rect = imageRectToCanvas(vp, { x: 0, y: 0, width: 200, height: 200 });
    expect(rect).not.toBeNull();
    expect(rect.width).toBeGreaterThan(500);
    expect(rect.height).toBeGreaterThan(500);
  });
});
