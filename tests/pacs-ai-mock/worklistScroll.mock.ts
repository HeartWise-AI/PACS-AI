import { appendFileSync } from 'node:fs';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { measureScrolling, openWorklist, ROW, settled, type Language } from './worklistPage';

const SIZES = [
  [1024, 600],
  [1280, 720],
  [1366, 768],
  [1440, 900],
  [1920, 950],
  [1920, 1080],
  [2560, 1440],
] as const;

const opened = (page: Page) => page.getByText('Invented model 1', { exact: true }).first();
const isV2 = () => test.info().project.name === 'v2';
/** With the runs of the study, which studyListV2 shows on demand. */
const toggleStudy = async (page: Page, name: string) => {
  const study = page.getByRole('button', { name: new RegExp(`^${name} `) });
  await study.click();
  if (isV2() && (await study.getAttribute('aria-expanded')) === 'true') {
    await page.getByRole('button', { name: /^(Exécutions précédentes|Earlier runs)/ }).click();
  }
};
/** The element that scrolls the studies, whichever it is. */
const scroller = (page: Page) =>
  page.evaluateHandle(() => {
    let element = document.querySelector('tbody') as HTMLElement;
    while (
      element.parentElement &&
      !(
        /auto|scroll/.test(getComputedStyle(element).overflowY) &&
        element.scrollHeight > element.clientHeight
      )
    ) {
      element = element.parentElement;
    }
    return element;
  });

for (const language of ['fr', 'en-US'] as Language[]) {
  for (const studies of [0, 3, 25, 100]) {
    test(`one scrollbar at most: ${studies} studies, ${language}`, async ({ page }) => {
      await openWorklist(page, studies, language);
      const wrong: string[] = [];
      const measure = async (state: string) => {
        for (const [width, height] of SIZES) {
          await page.setViewportSize({ width, height });
          await settled(page);
          const found = await measureScrolling(page);
          const line = { language, studies, state, size: `${width}x${height}`, ...found };
          if (process.env.OUT) {
            appendFileSync(`${process.env.OUT}/measures.jsonl`, `${JSON.stringify(line)}\n`);
          }
          if (found.vertical.length > 1 || found.vertical.includes('window')) {
            wrong.push(`${line.size}, ${state}: ${found.vertical.join(' + ')}`);
          }
        }
      };
      await measure('closed');
      if (studies) {
        await page.locator(`${ROW} input[type=checkbox]`).first().check();
        await measure('selected');
        await toggleStudy(page, 'Test A');
        await expect(opened(page)).toBeAttached();
        await measure('selected and opened');
        await page.locator(`${ROW} input[type=checkbox]`).first().uncheck();
        await measure('opened');
      }
      expect(wrong).toEqual([]);
    });
  }
}

for (const [width, height] of [
  [1920, 950],
  [1440, 900],
]) {
  test(`filters, controls, header row and pages stay in view: ${width}x${height}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await openWorklist(page, 100);
    const main = await scroller(page);
    for (const end of [false, true]) {
      if (end) {
        await main.evaluate(element => element.scrollTo(0, element.scrollHeight));
        await expect(page.locator(ROW).last()).toBeInViewport({ ratio: 1 });
      }
      const found = await measureScrolling(page);
      expect(found).toMatchObject({ vertical: ['page'], headerInView: true, pagesInView: true });
      expect(found.rows).toBeGreaterThanOrEqual(4);
      await expect(page.locator('#PatientName')).toBeInViewport({ ratio: 1 });
      await expect(page.getByTestId('study-bulk-reprocess-action')).toBeInViewport({ ratio: 1 });
    }
  });
}

test('a low and narrow window: the page scrolls, sideways too, under the header row', async ({
  page,
}) => {
  // The table of studyListV2 is narrower.
  await page.setViewportSize({ width: isV2() ? 860 : 1024, height: 600 });
  await openWorklist(page, 25);
  const main = await scroller(page);
  expect(await main.evaluate(element => element.tagName)).toBe('MAIN');
  // The controls are not pushed out of the window by the wider table.
  await expect(page.getByText('MOCKPACS', { exact: true })).toBeInViewport({ ratio: 1 });
  await page.mouse.move(500, 400);
  await page.mouse.wheel(0, 900);
  await expect.poll(() => main.evaluate(element => element.scrollTop)).toBeGreaterThan(800);
  const found = await measureScrolling(page);
  expect(found).toMatchObject({ vertical: ['page'], headerInView: true, pagesInView: true });
  expect(found.rows).toBeGreaterThanOrEqual(4);
  const last = page.locator('thead th').last();
  await expect(last).not.toBeInViewport({ ratio: 0.9 });
  await main.evaluate(element => element.scrollTo({ left: element.scrollWidth }));
  await expect(last).toBeInViewport({ ratio: 0.9 });
  // To the very end, and the window has not moved.
  await page.mouse.wheel(0, 9000);
  await expect(page.getByText(/^lignes par page$/i)).toBeInViewport({ ratio: 1 });
  await page.mouse.wheel(0, 9000);
  await settled(page);
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
});

test('the wheel goes on past the end of an opened study, and its tools stay in view', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1920, height: 950 });
  await openWorklist(page, 25);
  await toggleStudy(page, 'Test A');
  await expect(opened(page)).toBeAttached();
  const list = await scroller(page);
  const tools = isV2()
    ? page.locator('#PatientName')
    : page.getByRole('button', { name: 'Visionneuse de base' });
  await page.mouse.move(900, 700);
  await page.mouse.wheel(0, 300);
  await expect.poll(() => list.evaluate(element => element.scrollTop)).toBe(300);
  await expect(tools).toBeInViewport({ ratio: 1 });
  await tools.click({ trial: true });
  await page.mouse.wheel(0, 20_000);
  await expect(page.locator(ROW).last()).toBeInViewport({ ratio: 1 });
});

for (const [width, height] of [
  [1920, 950],
  [1024, 600],
]) {
  test(`keys, and a live update leaves the rows where they are: ${width}x${height}`, async ({
    page,
    request,
  }) => {
    await page.setViewportSize({ width, height });
    await openWorklist(page, 100);
    const element = await scroller(page);
    const top = () => element.evaluate(target => target.scrollTop);
    // From a click between the rows, and from a button in a row.
    await page.locator(ROW).nth(1).locator('td').nth(4).click();
    await page.keyboard.press('PageDown');
    await expect.poll(top).toBeGreaterThan(200);
    await page.keyboard.press('Home');
    await expect.poll(top).toBe(0);
    await page.getByRole('button', { name: /^Test B / }).focus();
    await page.keyboard.press('End');
    await expect(page.locator(ROW).last()).toBeInViewport();
    // At rest: what is left of a smooth scroll would be added to the next position.
    await expect
      .poll(() => element.evaluate(({ scrollHeight, scrollTop, clientHeight }) =>
        Math.round(scrollHeight - scrollTop - clientHeight)
      ))
      .toBeLessThanOrEqual(1);
    // No study is jumped over: the one after the last in view is at the top at most.
    await element.evaluate(target => target.scrollTo(0, 0));
    const seen = await rowsInFullView(page);
    await page.getByRole('button', { name: 'Recherche', exact: true }).evaluate(target =>
      target.focus({ preventScroll: true })
    );
    await page.keyboard.press('PageDown');
    await settled(page);
    expect((await rowsInFullView(page))[0]).toBeLessThanOrEqual(seen[seen.length - 1] + 1);
    // A row that gets the focus is in view between the pinned parts, downwards and back.
    for (const index of [7, 8, 9, 10, 9, 8, 7, 6, 5]) {
      const letter = String.fromCharCode(65 + index);
      await page.getByRole('button', { name: new RegExp(`^Test ${letter} `) }).focus();
      await settled(page);
      expect(await rowsInFullView(page)).toContain(index);
    }
    await element.evaluate(target => target.scrollTo(0, 1500));
    await settled(page);
    const inView = () =>
      page
        .locator(ROW)
        .nth(22)
        .evaluate(target => Math.round(target.getBoundingClientRect().top));
    const [before, position] = [await page.locator(ROW).nth(20).innerHTML(), await inView()];
    await request.post('/__mock/event?token=mock-100&study=20');
    await expect.poll(() => page.locator(ROW).nth(20).innerHTML()).not.toBe(before);
    expect(await inView()).toBe(position);
  });
}

test('typing in a filter does not move the studies', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 950 });
  await openWorklist(page, 100);
  const main = page.locator('main');
  await main.evaluate(element => element.scrollTo(0, 1500));
  await page.locator('#PatientName').click();
  await page.keyboard.type('Test');
  await page.keyboard.press('Tab');
  await settled(page);
  expect(await main.evaluate(element => element.scrollTop)).toBe(1500);
});

/** The numbers of the studies that nothing covers. */
const rowsInFullView = (page: Page) =>
  page.evaluate(row => {
    const top = document.querySelector('thead').getBoundingClientRect().bottom;
    const pages = document.querySelector('select:has(option[value="50"])').closest('.sticky.bottom-0');
    const bottom = pages.getBoundingClientRect().top;
    return [...document.querySelectorAll(row)].flatMap((element, index) => {
      const box = element.getBoundingClientRect();
      return box.top >= top - 1 && box.bottom <= bottom + 1 ? [index] : [];
    });
  }, ROW);

/** What a user looks at: the first study under the header row, and how far to the right. */
const place = (page: Page) =>
  page.evaluate(row => {
    const header = document.querySelector('thead').getBoundingClientRect().bottom;
    const rows = [...document.querySelectorAll(row)];
    const first = rows.findIndex(element => element.getBoundingClientRect().bottom > header + 1);
    return {
      first,
      top: rows[first].getBoundingClientRect().top,
      left: document.querySelector('main').scrollLeft,
    };
  }, ROW);

test('a window made lower, then higher again, stays at the same studies', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1100 });
  await openWorklist(page, 100);
  await page.locator('main').evaluate(element => element.scrollTo(0, 1490));
  await settled(page);
  const before = await place(page);
  expect(before.first).toBeGreaterThan(10);
  for (const height of [700, 500, 1100]) {
    await page.setViewportSize({ width: 1440, height });
    await settled(page);
    expect((await measureScrolling(page)).vertical).toEqual(['page']);
  }
  expect(await place(page)).toEqual(before);
});

for (const [scale, width, height] of [
  [1, 1024, 600],
  [1, 1024, 900],
  [1.1, 1000, 880],
  [1.25, 1100, 864],
  [1.5, 960, 720],
  // Wide and high enough for the filters to stay.
  [1.25, 1536, 960],
]) {
  test(`the connection banner comes and goes, scrolled down and right: ${width}x${height} at ${scale}`, async ({
    browser,
    request,
  }) => {
    const context = await browser.newContext({
      viewport: { width, height },
      deviceScaleFactor: scale,
    });
    const page = await context.newPage();
    const tag = `+banner${width}x${height}`;
    const token = encodeURIComponent(`mock-100${tag}`);
    await openWorklist(page, 100, 'fr', tag);
    const name = page.getByRole('button', { name: /^Test O / });
    await page.locator('main').evaluate(element => element.scrollTo(150, 1000));
    await name.evaluate(element => element.focus({ preventScroll: true }));
    await settled(page);
    const before = await place(page);
    const wide = width > 1200;
    expect(before.left > 100).toBe(!wide && !isV2());
    const filter = page.locator('#PatientName');
    const filtersStay = () => (wide ? expect(filter).toBeInViewport({ ratio: 1 }) : undefined);
    await filtersStay();
    const banner = page.getByRole('status').filter({ hasText: 'mises à jour en direct' });
    for (let round = 0; round < 2; round += 1) {
      await request.post(`/__mock/connection?token=${token}&up=false`);
      await expect(banner).toBeInViewport({ ratio: 1 });
      await settled(page);
      await filtersStay();
      const during = await place(page);
      // The rows have not moved on the screen: the banner covers one more, or two low ones.
      expect(during.left).toBe(before.left);
      expect(during.first - before.first).toBeGreaterThanOrEqual(0);
      expect(during.first - before.first).toBeLessThanOrEqual(isV2() ? 2 : 1);
      expect((await measureScrolling(page)).vertical).toEqual(['page']);
      await expect(banner).toContainText('Le service de mises à jour en direct est temporairement');
      await filtersStay();
      await request.post(`/__mock/connection?token=${token}&up=true`);
      await expect(banner).toBeHidden({ timeout: 20_000 });
      await settled(page);
      const after = await place(page);
      expect(after).toMatchObject({ first: before.first, left: before.left });
      expect(Math.abs(after.top - before.top)).toBeLessThanOrEqual(1);
      await expect(name).toBeFocused();
    }
    await context.close();
  });
}

for (const [width, height] of [
  [1920, 950],
  [1024, 600],
]) {
  test(`Tab reaches nothing that is out of sight: ${width}x${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await openWorklist(page, 25);
    const main = page.locator('main');
    /** What is at the middle of the control with the focus, in the part that the page shows. */
    const covered = () =>
      page.evaluate(() => {
        const element = document.activeElement;
        const { left, top, right, bottom } = element.getBoundingClientRect();
        const x = Math.min(Math.max((left + right) / 2, 1), window.innerWidth - 20);
        const hit = document.elementFromPoint(x, (top + bottom) / 2);
        return hit && (element.contains(hit) || hit.contains(element))
          ? ''
          : `${element.tagName} ${element.id} ${element.textContent} at ${top}`;
      });

    // Up through an opened study, whose tools are pinned over it.
    await toggleStudy(page, 'Test A');
    const results = page.getByRole('button', { name: 'Voir le résultat' });
    await expect(results.first()).toBeAttached();
    // Real keys: a focus by script after a click is not one that the page follows.
    await results.last().focus();
    await page.keyboard.press('Shift+Tab');
    const hidden: string[] = [];
    let steps = 0;
    for (; steps < 40; steps += 1) {
      await settled(page);
      hidden.push(await covered());
      if (await page.evaluate(() => Boolean(document.activeElement.closest('[data-study-tools], [data-testid=study-result-lines]')))) {
        break;
      }
      await page.keyboard.press('Shift+Tab');
    }
    expect(hidden.filter(Boolean)).toEqual([]);
    expect(steps).toBeGreaterThan(5);
    expect(steps).toBeLessThan(40);

    // Back through the controls and the filters, each time from far down.
    const first = page.locator('#PatientName');
    await page.locator('thead input').focus();
    for (steps = 0; steps < 25 && !(await first.evaluate(element => element === document.activeElement)); steps += 1) {
      await main.evaluate(element => element.scrollTo(0, 1200));
      await page.keyboard.press('Shift+Tab');
      await settled(page);
      expect(await covered()).toBe('');
    }
    await expect(first).toBeFocused();
    expect(steps).toBeGreaterThan(8);
  });
}

for (const [width, height] of [
  [1920, 950],
  [1024, 600],
]) {
  test(`the reprocess dialogs hold the keyboard: ${width}x${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await openWorklist(page, 25);
    await page.locator(`${ROW} input[type=checkbox]`).nth(1).check();
    await toggleStudy(page, 'Test A');
    const main = page.locator('main');
    const top = () => main.evaluate(element => element.scrollTop);
    const dialog = page.getByRole('dialog');

    // A request without an answer, then a failure.
    let fail: () => void;
    await page.route(/reprocess/, async route => {
      await new Promise<void>(done => (fail = done));
      await route.abort();
    });

    // Real keys only: nothing here gives the focus by script.
    for (const id of ['study-processing-reprocess', 'study-bulk-reprocess']) {
      const opener = page.getByTestId(`${id}-action`);
      const cancel = page.getByTestId(`${id}-cancel`);
      const confirm = page.getByTestId(`${id}-confirm`);
      await opener.click();
      await expect(cancel).toBeFocused();
      const before = await top();
      await page.keyboard.press('PageDown');
      for (let round = 0; round < 3; round += 1) {
        await page.keyboard.press('Tab');
        await expect(confirm).toBeFocused();
        await page.keyboard.press('Tab');
        await expect(cancel).toBeFocused();
      }
      await page.keyboard.press('Shift+Tab');
      await expect(confirm).toBeFocused();
      await page.keyboard.press('PageDown');
      await page.keyboard.press('PageUp');
      await page.keyboard.press('End');
      await settled(page);
      expect(await top()).toBe(before);
      await page.keyboard.press('Escape');
      await expect(dialog).toHaveCount(0);
      await expect(opener).toBeFocused();
      expect(await top()).toBe(before);

      // From the keyboard, and closed with its button.
      await page.keyboard.press('Enter');
      await expect(cancel).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(dialog).toHaveCount(0);
      await expect(opener).toBeFocused();

      // With a click beside it.
      await opener.click();
      await expect(cancel).toBeFocused();
      await page.mouse.click(20, height - 20);
      await expect(dialog).toHaveCount(0);
      await expect(opener).toBeFocused();

      // While the request runs it stays, whatever the keys.
      await page.keyboard.press('Enter');
      await expect(cancel).toBeFocused();
      await page.keyboard.press('Tab');
      await page.keyboard.press('Enter');
      await expect(confirm).toBeDisabled();
      await settled(page);
      // Its new status makes the row of the study higher.
      const running = await top();
      for (const key of ['Escape', 'Escape', 'Escape', 'Tab', 'PageDown', 'Escape']) {
        await page.keyboard.press(key);
        await settled(page);
        await expect(dialog).toBeVisible();
        expect(await page.evaluate(() => Boolean(document.activeElement.closest('main') && !document.activeElement.closest('dialog')))).toBe(false);
      }
      expect(await dialog.evaluate(element => element.matches(':modal'))).toBe(true);
      expect(await top()).toBe(running);
      fail();
      await expect(dialog).toHaveCount(0);
      await settled(page);
      // After a bulk request nothing is selected any more: its button is disabled.
      if (await opener.isEnabled()) {
        await expect(opener).toBeFocused();
      }
    }
  });
}

for (const scale of [1, 1.1, 1.25, 1.5]) {
  test(`no loop at any size, at ${scale}`, async ({ browser }) => {
    const context = await browser.newContext({ deviceScaleFactor: scale });
    const page = await context.newPage();
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => /depth|loop/i.test(message.text()) && errors.push(message.text()));
    await openWorklist(page, 25);
    await page.evaluate(() => {
      const main = document.querySelector('main');
      new MutationObserver(list => (main.dataset.writes = String(Number(main.dataset.writes ?? 0) + list.length)))
        .observe(main, { attributes: true, attributeFilter: ['style'] });
    });
    const wrong: string[] = [];
    // Around where the controls wrap, the table no longer fits, and the filters stop being pinned.
    const sizes = [
      ...Array.from({ length: 12 }, (_, step) => [1204 + step * 2, 880]),
      ...Array.from({ length: 30 }, (_, step) => [1440, 860 + step]),
      ...Array.from({ length: 20 }, (_, step) => [1024 + step, 600 + step * 17]),
    ];
    for (const [width, height] of sizes) {
      await page.setViewportSize({ width, height });
      await settled(page);
      const writes = () => page.locator('main').getAttribute('data-writes');
      const before = await writes();
      await settled(page);
      const found = await measureScrolling(page);
      if ((await writes()) !== before || found.vertical.join() !== 'page' || !found.headerInView) {
        wrong.push(`${width}x${height}: ${JSON.stringify(found)}`);
      }
    }
    expect(wrong).toEqual([]);
    expect(errors).toEqual([]);
    await context.close();
  });
}

for (const [width, height] of [
  [1920, 890],
  [1024, 600],
]) {
  test(`menus and dialogs are not cut off: ${width}x${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await openWorklist(page, 25);
    const open = async (what: () => Promise<void>, last: Locator) => {
      await what();
      await last.scrollIntoViewIfNeeded();
      await expect(last).toBeInViewport({ ratio: 1 });
      await last.click({ trial: true });
      expect((await measureScrolling(page)).vertical).not.toContain('window');
    };
    const columns = page.locator('summary', { hasText: 'Colonnes' });
    await open(() => columns.click(), page.locator('details label').last());
    await columns.click();
    await open(
      () => page.locator('.select__control', { hasText: 'MOCKPACS' }).click(),
      page.locator('.select__option')
    );
    await page.keyboard.press('Escape');
    await open(
      () => page.locator('#FilterStartDate').click(),
      page.locator('.CalendarDay:visible').last()
    );
    await page.keyboard.press('Escape');
    await page.locator(`${ROW} input[type=checkbox]`).first().check();
    await page.getByTestId('study-bulk-reprocess-action').click();
    const shade = page.getByRole('dialog');
    expect(await shade.boundingBox()).toEqual({ x: 0, y: 0, width, height });
  });
}

test('the French page has no English left', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await openWorklist(page, 100);
  await page.locator(`${ROW} input[type=checkbox]`).first().check();
  await toggleStudy(page, 'Test A');
  await expect(opened(page)).toBeAttached();
  const texts = await page.evaluate(() =>
    [...document.querySelectorAll('#root *')].flatMap(element => [
      ...[...element.childNodes].filter(node => node.nodeType === 3).map(node => node.textContent),
      ...['placeholder', 'title', 'aria-label'].map(name => element.getAttribute(name) ?? ''),
    ])
  );
  const some = isV2()
    ? ['lignes par page', 'Colonnes', 'Suivant', 'Exécution no 3', 'Résultat principal']
    : ['Lignes par page', 'Colonnes', 'Page suivante', 'Exécution no 3'];
  expect(texts).toEqual(expect.arrayContaining(some));
  const english =
    /\b(rows?|run|options|page [0-9]+ of|columns|patient name|accession|showing|next|previous|expand|collapse|search|studies|study|cancel|select|clear|of|the|to)\b/i;
  expect([...new Set(texts)].filter(text => english.test(text))).toEqual([]);
});

for (const [width, height] of [
  [1920, 950],
  [1024, 600],
]) {
  test(`another page begins at its first study: ${width}x${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await openWorklist(page, 100);
    const main = page.locator('main');
    await main.evaluate(element => element.scrollTo(0, 1200));
    await page.getByRole('button', { name: 'Aller à la page 2' }).click();
    await expect(page.locator(ROW).first()).toContainText('9990051');
    await settled(page);
    expect((await rowsInFullView(page))[0]).toBe(0);
    // Also when the statuses have arrived and made rows higher.
    await page.waitForTimeout(800);
    expect((await rowsInFullView(page))[0]).toBe(0);
  });
}

test('the dates are cleared with the mouse and with the keyboard', async ({ page }) => {
  await openWorklist(page, 3);
  const clear = page.getByRole('button', { name: 'Effacer les dates' });
  const { x, y, width, height } = await clear.boundingBox();
  expect(Math.min(width, height)).toBeGreaterThanOrEqual(24);
  await page.locator('#FilterEndDate').focus();
  await page.keyboard.press('Tab');
  while (!(await clear.evaluate(element => element === document.activeElement))) {
    await page.keyboard.press('Tab');
  }
  expect(await clear.evaluate(element => getComputedStyle(element).boxShadow)).not.toBe('none');
  // In a corner, off the cross.
  await page.mouse.click(x + 2, y + 2);
  await expect(page.locator('#FilterStartDate')).toHaveValue('');
  await expect(clear).toHaveCount(0);
});
