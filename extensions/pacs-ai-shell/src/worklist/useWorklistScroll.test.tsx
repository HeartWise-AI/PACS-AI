import React from 'react';
import { act, fireEvent, render } from '@testing-library/react';
import { MIN_ROWS_HEIGHT, pinParts, useWorklistScroll } from './useWorklistScroll';

const parts = { filters: 112, controlsFrom: [137, 51], banner: 0 };
const pinned = (free: number, changes = {}) =>
  pinParts({ ...parts, ...changes, room: MIN_ROWS_HEIGHT + free }).height;

test('keeps everything above the rows when enough rows are left, else what fits', () => {
  expect(pinned(249)).toBe(249);
  expect(pinned(248)).toBe(137);
  expect(pinned(136)).toBe(51);
  expect(pinned(50)).toBe(0);
  expect(pinned(-200)).toBe(0);
});

test('adds the connection banner to what is kept, in the lowest window too', () => {
  for (const free of [249, 136, 50, -200]) {
    expect(pinned(free, { banner: 66 })).toBe(pinned(free) + 66);
  }
});

test('the filters stay when the banner comes, whatever the zoom makes of the heights', () => {
  // 142, 277 and 98 px at 125 %: 78.4 + (113.6 + (221.6 - 78.4)) is less than 113.6 + 221.6.
  const heights = { filters: 113.6, controlsFrom: [221.6 - 78.4], banner: 78.4 };
  expect(pinParts({ ...heights, room: 1000 })).toMatchObject({ filtersPinned: true });
  expect(pinParts({ ...heights, room: 600 })).toMatchObject({ filtersPinned: false });
});

describe('in the page', () => {
  let resized: () => void;
  const observed: Element[] = [];
  const box = { width: 960.4, banner: 0, page: 700, row: 300 };
  let renders = 0;

  function List() {
    renders += 1;
    const { onFocus, onKeyDown, pageRef, filtersRef, controlsRef, bannerRef, footerRef } =
      useWorklistScroll();
    return (
      <main
        ref={pageRef}
        onFocus={onFocus}
        onKeyDown={onKeyDown}
        data-testid="page"
      >
        <input />
        <select />
        <div
          ref={filtersRef}
          data-testid="filters"
        />
        <div data-testid="card">
          <div
            ref={controlsRef}
            data-testid="controls"
          >
            <div data-controls-row />
            <div
              ref={bannerRef}
              data-testid="banner"
            />
          </div>
          <table data-testid="rows">
            <tbody>
              <tr data-testid="row">
                <td>
                  <button />
                </td>
              </tr>
            </tbody>
          </table>
          <div
            ref={footerRef}
            data-testid="footer"
          />
        </div>
      </main>
    );
  }

  beforeEach(() => {
    observed.length = 0;
    renders = 0;
    Object.assign(box, { width: 960.4, banner: 0, page: 700, row: 300 });
    window.ResizeObserver = class {
      constructor(callback: () => void) {
        resized = callback;
      }
      observe = (element: Element) => void observed.push(element);
      unobserve = () => undefined;
      disconnect = () => undefined;
    } as unknown as typeof ResizeObserver;
    jest.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(() => box.page);
    jest.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: Element
    ) {
      const rect = (top: number, height: number) =>
        ({ top, height, bottom: top + height, width: box.width }) as DOMRect;
      switch (this.getAttribute('data-testid')) {
        case 'banner':
          return rect(100, box.banner);
        case 'filters':
          return rect(0, 112);
        case 'controls':
          return rect(0, 100 + box.banner);
        case 'row':
          return rect(box.row, 75);
        case 'footer':
          return rect(0, 80);
        default:
          return rect(0, 100);
      }
    });
  });
  afterEach(() => {
    jest.restoreAllMocks();
    delete (window as Partial<typeof window>).ResizeObserver;
  });

  const value = (page: HTMLElement, name: string) =>
    page.style.getPropertyValue(`--worklist-${name}`);

  test('writes offsets only: no new render, the same values for the same sizes', () => {
    const page = render(<List />).getByTestId('page');
    expect(value(page, 'controls-width')).toBe('918px'); // 960.4 is never rounded up
    const first = page.style.cssText;
    act(() => {
      resized();
      resized();
    });
    expect(page.style.cssText).toBe(first);
    expect(renders).toBe(1);
  });

  test('the banner comes and goes: pinned, no scrolling by hand, and back as it was', () => {
    const page = render(<List />).getByTestId('page');
    page.scrollTop = 300;
    page.scrollLeft = 260;
    const first = page.style.cssText;
    expect(value(page, 'header-top')).toBe('100px');
    box.banner = 66;
    act(() => resized());
    expect(value(page, 'header-top')).toBe('166px');
    box.page = 400;
    act(() => resized());
    expect(value(page, 'header-top')).toBe('66px');
    Object.assign(box, { banner: 0, page: 700 });
    act(() => resized());
    expect(page.style.cssText).toBe(first);
    expect([page.scrollTop, page.scrollLeft]).toEqual([300, 260]);
  });

  test('a page of the keyboard is what is between the pinned parts', () => {
    const { container, getByTestId } = render(<List />);
    const page = getByTestId('page');
    // 700 high, less 100 pinned, the header row and 80 of footer.
    fireEvent.keyDown(container.querySelector('input'), { key: 'PageDown' });
    expect(page.scrollTop).toBe(474 - 88);
    fireEvent.keyDown(page, { key: ' ', shiftKey: true });
    expect(page.scrollTop).toBeCloseTo(0);
    fireEvent.keyDown(container.querySelector('input'), { key: ' ' });
    fireEvent.keyDown(container.querySelector('select'), { key: 'PageDown' });
    expect(page.scrollTop).toBeCloseTo(0);
  });

  test.each([
    ['in view', 300, 0],
    ['under the header row', 100, 100 - 146],
    ['under the pages', 600, 675 - 620],
  ])('Tab to a study %s', (_, row, scrolled) => {
    box.row = row;
    const { container, getByTestId } = render(<List />);
    act(() => container.querySelector('button').focus());
    expect(getByTestId('page').scrollTop).toBe(scrolled);
  });

  test('does not watch the card or the rows', () => {
    render(<List />);
    expect(observed.map(element => element.getAttribute('data-testid'))).toEqual([
      'page',
      'filters',
      'controls',
      'footer',
    ]);
  });
});
