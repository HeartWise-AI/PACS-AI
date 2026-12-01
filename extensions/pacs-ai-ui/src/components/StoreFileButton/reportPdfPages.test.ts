import { addSnapshotPages, isPlainRow, reportPageSlices } from './reportPdfPages';

const covered = (slices: { top: number; height: number }[]) => {
  let next = 0;
  for (const s of slices) {
    expect(s.top).toBe(next); // no gap and no overlap
    expect(s.height).toBeGreaterThan(0);
    next = s.top + s.height;
  }
  return next;
};

describe('reportPageSlices (#222 multi-page reports)', () => {
  it('keeps a report that fits on one page as a single page', () => {
    expect(reportPageSlices(900, 1000)).toEqual([{ top: 0, height: 900 }]);
    expect(reportPageSlices(1000, 1000)).toEqual([{ top: 0, height: 1000 }]);
  });

  it('continues a long report on more pages, every row exactly once', () => {
    const slices = reportPageSlices(3500, 1000);
    expect(slices).toHaveLength(4);
    expect(covered(slices)).toBe(3500);
    expect(slices.at(-1)).toEqual({ top: 3000, height: 500 });
  });

  it('ends a page on a blank row near the bottom instead of cutting a line', () => {
    const blank = new Set([950, 1890]);
    const slices = reportPageSlices(2500, 1000, y => blank.has(y));
    expect(slices.map(s => s.top)).toEqual([0, 950, 1890]);
    expect(covered(slices)).toBe(2500);
  });

  it('cuts at the full page when no blank row is close enough', () => {
    const slices = reportPageSlices(2500, 1000, y => y === 500);
    expect(slices.map(s => s.top)).toEqual([0, 1000, 2000]);
  });

  it('always makes progress, even if every row is blank', () => {
    const slices = reportPageSlices(5000, 1000, () => true);
    expect(covered(slices)).toBe(5000);
    expect(slices.length).toBeLessThan(5000);
  });
});

describe('addSnapshotPages', () => {
  // A fake canvas whose rows are numbered so we can see which rows each page received.
  const fakeCanvas = (width: number, height: number, rowsDrawn: number[][] = []) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- minimal canvas double
    const canvas: any = { width, height };
    canvas.getContext = () => ({
      getImageData: () => ({
        data: new Uint8ClampedArray(width * 4).map((_, i) => (i % 8 < 4 ? 0 : 255)),
      }),
      fillRect: () => {},
      drawImage: (_src, _sx, sy, _sw, sh) => rowsDrawn.push([sy, sh]),
    });
    canvas.toDataURL = () => `data:${width}x${canvas.height}`;
    return canvas as HTMLCanvasElement;
  };
  const fakePdf = (w = 215.9, h = 279.4) => {
    const calls: { page: number; h: number }[] = [];
    let page = 1;
    return {
      calls,
      pdf: {
        internal: { pageSize: { getWidth: () => w, getHeight: () => h } },
        addPage: () => {
          page += 1;
        },
        addImage: (_d, _f, _x, _y, _w, hh) => {
          calls.push({ page, h: hh });
        },
      },
    };
  };

  it('stores a one-page report as one full-width image, unchanged', () => {
    const { pdf, calls } = fakePdf();
    const canvas = fakeCanvas(2048, 2000);
    addSnapshotPages(pdf, canvas);
    expect(calls).toEqual([{ page: 1, h: 2000 * (215.9 / 2048) }]);
  });

  it('puts the first, middle and last part of a 3-page report on pages 1, 2 and 3', () => {
    const { pdf, calls } = fakePdf();
    const drawn: number[][] = [];
    const source = fakeCanvas(2048, 6500);
    addSnapshotPages(pdf, source, () => fakeCanvas(0, 0, drawn));
    const pageRows = Math.floor(279.4 / (215.9 / 2048));
    expect(calls.map(c => c.page)).toEqual([1, 2, 3]);
    expect(drawn).toEqual([
      [0, pageRows],
      [pageRows, pageRows],
      [2 * pageRows, 6500 - 2 * pageRows],
    ]);
    calls.forEach(c => expect(c.h).toBeLessThanOrEqual(279.4 + 1e-9));
  });
});

describe('isPlainRow', () => {
  const row = (...runs: [number, number][]) =>
    new Uint8ClampedArray(
      runs.flatMap(([grey, n]) => Array(n).fill([grey, grey, grey, 255]).flat())
    );

  it('treats one background colour as blank', () => {
    expect(isPlainRow(row([255, 100]))).toBe(true);
  });

  it('treats white margin + dark page + white margin as blank (dark reports)', () => {
    expect(isPlainRow(row([255, 10], [30, 80], [255, 10]))).toBe(true);
  });

  it('treats text or table borders as content', () => {
    expect(isPlainRow(row([30, 10], [255, 2], [30, 10], [255, 2], [30, 10]))).toBe(false);
  });
});
