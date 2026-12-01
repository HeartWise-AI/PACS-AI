/**
 * Splits a report snapshot (one tall canvas) into PDF pages (GitHub #222, PACS-234).
 *
 * The snapshot is drawn full page width, as before, so a report that fits on one page
 * is stored exactly as it was. Taller reports continue on more pages instead of being
 * cut off at the bottom of the first one. Where possible a page ends on a blank pixel
 * row (the gap between lines, rows or tables) so no line of text is cut in half.
 */

export type PageSlice = { top: number; height: number };

// How far above a full page we look for a blank row to end the page on, as a share of
// the page height. Beyond that we cut at the full page height.
const BREAK_SEARCH_SHARE = 0.2;

/**
 * Returns the canvas rows each page shows, top to bottom. Slices are contiguous and
 * cover every row exactly once: no content is skipped or repeated.
 *
 * @param canvasHeight snapshot height in pixels
 * @param pageHeightPx one PDF page's height expressed in snapshot pixels
 * @param isBlankRow optional: whether row y is blank, used to pick page breaks
 */
export function reportPageSlices(
  canvasHeight: number,
  pageHeightPx: number,
  isBlankRow?: (y: number) => boolean
): PageSlice[] {
  const total = Math.max(0, Math.floor(canvasHeight));
  const page = Math.max(1, Math.floor(pageHeightPx));
  if (total <= page) {
    return [{ top: 0, height: total }];
  }
  const slices: PageSlice[] = [];
  const searchRows = Math.floor(page * BREAK_SEARCH_SHARE);
  let top = 0;
  while (top < total) {
    let end = Math.min(top + page, total);
    if (end < total && isBlankRow) {
      for (let y = end; y > end - searchRows && y > top; y--) {
        if (isBlankRow(y)) {
          end = y;
          break;
        }
      }
    }
    slices.push({ top, height: end - top });
    top = end;
  }
  return slices;
}

/**
 * Builds an isBlankRow check for a canvas. A row is blank when it holds at most three
 * plain runs of colour, e.g. margin + page background + margin, so it works on white
 * and dark reports with a different-coloured margin. Text and table borders change
 * colour many times along a row and are never blank. Reads one row at a time; returns
 * undefined when the canvas cannot be read.
 */
export function canvasBlankRowCheck(
  canvas: HTMLCanvasElement
): ((y: number) => boolean) | undefined {
  const context = canvas.getContext('2d', {
    willReadFrequently: true,
  } as CanvasRenderingContext2DSettings);
  if (!context) {
    return undefined;
  }
  const width = canvas.width;
  return (y: number) => {
    const row = context.getImageData(0, y, width, 1).data;
    return isPlainRow(row);
  };
}

const MAX_PLAIN_RUNS = 3;

/** True when an RGBA pixel row holds at most MAX_PLAIN_RUNS runs of one colour. */
export function isPlainRow(row: ArrayLike<number>, tolerance = 8): boolean {
  let changes = 0;
  for (let i = 4; i < row.length; i += 4) {
    if (
      Math.abs(row[i] - row[i - 4]) > tolerance ||
      Math.abs(row[i + 1] - row[i - 3]) > tolerance ||
      Math.abs(row[i + 2] - row[i - 2]) > tolerance
    ) {
      changes += 1;
      if (changes >= MAX_PLAIN_RUNS) {
        return false;
      }
    }
  }
  return true;
}

type PdfPages = {
  internal: { pageSize: { getWidth(): number; getHeight(): number } };
  addPage(): unknown;
  addImage(data: string, format: string, x: number, y: number, w: number, h: number): unknown;
};

/**
 * Draws the snapshot into the PDF, one page per slice. Returns the slices drawn.
 */
export function addSnapshotPages(
  pdf: PdfPages,
  canvas: HTMLCanvasElement,
  createCanvas: () => HTMLCanvasElement = () => document.createElement('canvas')
): PageSlice[] {
  const pageWidth = pdf.internal.pageSize.getWidth();
  const pageHeight = pdf.internal.pageSize.getHeight();
  const mmPerPx = pageWidth / canvas.width;
  const slices = reportPageSlices(canvas.height, pageHeight / mmPerPx, canvasBlankRowCheck(canvas));
  slices.forEach((slice, index) => {
    if (index > 0) {
      pdf.addPage();
    }
    let source = canvas;
    if (slices.length > 1) {
      source = createCanvas();
      source.width = canvas.width;
      source.height = slice.height;
      const context = source.getContext('2d');
      if (!context) {
        throw new Error('Cannot split the report into pages');
      }
      context.fillStyle = '#ffffff';
      context.fillRect(0, 0, source.width, source.height);
      context.drawImage(
        canvas,
        0,
        slice.top,
        canvas.width,
        slice.height,
        0,
        0,
        canvas.width,
        slice.height
      );
    }
    pdf.addImage(
      source.toDataURL('image/jpeg', 0.98),
      'JPEG',
      0,
      0,
      pageWidth,
      slice.height * mmPerPx
    );
  });
  return slices;
}
