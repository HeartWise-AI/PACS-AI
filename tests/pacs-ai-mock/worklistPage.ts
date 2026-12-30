import { expect, type Page } from '@playwright/test';

export const ROW = 'tbody tr.expandable-row';
export type Language = 'fr' | 'en-US';

/** Signs in to a scenario of server.mjs and searches. The list then holds `studies` rows, 50 at most. */
export async function openWorklist(
  page: Page,
  studies: number,
  language: Language = 'fr',
  tag = ''
) {
  const v2 = (await page.context().cookies()).some(({ name }) => name === 'mock-v2');
  await page.addInitScript(
    entries => entries.forEach(([key, value]) => localStorage.setItem(key, value)),
    [
      ['sessionToken', `mock-${studies}${tag}`],
      ['tenantId', 'mock-tenant'],
      ['i18nextLng', language],
    ]
  );
  await page.goto('/');
  // A search before the DICOM source is known finds nothing.
  await expect(page.getByText('MOCKPACS')).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: /^(Search|Recherche)$/ }).click();
  if (studies) {
    await expect(page.locator(ROW).first()).toBeVisible({ timeout: 30_000 });
    await page.locator('select:has(option[value="50"])').selectOption('50');
    await expect(page.locator(ROW)).toHaveCount(Math.min(50, studies));
    // The statuses come after the studies, and make some rows higher.
    await expect(page.locator(ROW).last()).toContainText(
      v2 ? /Terminé|Completed|En cours|Running|échec|failed/ : /\d (modèles|models)/
    );
  } else {
    await expect(page.getByText(/^(No data found|Aucune donnée trouvée)/)).toBeVisible();
  }
}

export interface Scrolling {
  /** What has a vertical scrollbar: 'window', or the start of the element. */
  vertical: string[];
  /** The highest part of a page that is only empty space under the window, in px. */
  windowExcess: number;
  /** Studies in full view. */
  rows: number;
  headerInView: boolean;
  pagesInView: boolean;
}

export function measureScrolling(page: Page): Promise<Scrolling> {
  return page.evaluate(row => {
    const root = document.documentElement;
    const name = (element: Element) =>
      element.tagName === 'MAIN' ? 'page' : element.querySelector('thead') ? 'list' : 'opened study';
    const elements = [...document.querySelectorAll('body *')].filter(
      element =>
        element.scrollHeight > element.clientHeight &&
        element.clientHeight > 0 &&
        /auto|scroll/.test(getComputedStyle(element).overflowY)
    );
    const inView = (element: Element | null) => {
      if (!element) {
        return false;
      }
      const { left, top, bottom } = element.getBoundingClientRect();
      const at = (y: number) => {
        const hit = document.elementFromPoint(Math.max(left, 0) + 30, y);
        return Boolean(hit && (element.contains(hit) || hit.contains(element)));
      };
      return top >= 0 && bottom <= window.innerHeight && at(top + 3) && at(bottom - 3);
    };
    const select = document.querySelector('select:has(option[value="50"])');
    return {
      vertical: [
        ...(root.scrollHeight > root.clientHeight ? ['window'] : []),
        ...elements.map(name),
      ],
      windowExcess: root.scrollHeight - root.clientHeight,
      rows: [...document.querySelectorAll(row)].filter(inView).length,
      headerInView: inView(document.querySelector('thead tr')),
      pagesInView: inView(select?.closest('label') ?? null),
    };
  }, ROW);
}

/** Two frames: the page has measured itself again after a change of size. */
export const settled = (page: Page) =>
  page.evaluate(
    () => new Promise<void>(done => requestAnimationFrame(() => requestAnimationFrame(() => done())))
  );
