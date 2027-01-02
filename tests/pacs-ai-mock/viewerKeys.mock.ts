import { expect, test, type Page } from '@playwright/test';

/** Presses a key; true when a shortcut of the viewer took it. */
async function press(page: Page, key: string) {
  await page.evaluate(() => {
    window.addEventListener(
      'keydown',
      event => setTimeout(() => (document.body.dataset.taken = String(event.defaultPrevented))),
      { capture: true, once: true }
    );
  });
  await page.keyboard.press(key);
  await expect(page.locator('body[data-taken]')).toBeAttached();
  return page.evaluate(() => {
    const { taken } = document.body.dataset;
    delete document.body.dataset.taken;
    return taken === 'true';
  });
}

async function openViewer(page: Page, tag: string) {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.addInitScript(
    entries => entries.forEach(([key, value]) => localStorage.setItem(key, value)),
    [
      ['sessionToken', `mock-3+viewer-${tag}-${test.info().project.name}`],
      ['tenantId', 'mock-tenant'],
      ['i18nextLng', 'fr'],
    ]
  );
  await page.goto('/viewer?StudyInstanceUIDs=1.2.3.999.1');
  await expect(page.locator('[data-cy="viewport-pane"] canvas').first()).toBeVisible({
    timeout: 30_000,
  });
  // The cine of an XA exam starts by itself: the image is there.
  await page.waitForTimeout(1500);
  return errors;
}

const menuButton = (page: Page) => page.getByAltText('AI Models icon').locator('xpath=..');

test('Enter and Space press the focused control of the menu and of the drawer', async ({
  page,
}) => {
  const errors = await openViewer(page, 'drawer');
  await menuButton(page).focus();
  // Reached with Tab, as with the mouse the shortcut keeps the key.
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Tab');
  await expect(menuButton(page)).toBeFocused();
  expect(await press(page, 'Enter')).toBe(false);
  await expect(page.getByTestId('ai-menu-panel')).toBeVisible();
  await page.getByRole('button', { name: 'Voir le résultat' }).first().focus();
  expect(await press(page, 'Space')).toBe(false);
  const drawer = page.getByTestId('viewer-model-result-drawer');
  await expect(drawer).toBeVisible();

  const field = drawer.getByTestId('viewer-run-label-input');
  const chips = drawer.getByTestId('viewer-run-label');
  await field.focus();
  await page.keyboard.type('Relecture');
  await page.keyboard.press('Enter');
  await expect(chips).toHaveText([/Relecture/]);
  await expect(field).toBeFocused();
  // The next one at once, with the button.
  await page.keyboard.type('Deux');
  await page.keyboard.press('Tab');
  expect(await press(page, 'Space')).toBe(false);
  await expect(chips).toHaveCount(2);
  await expect(field).toBeFocused();

  const filter = drawer.locator('[data-label="Relecture"]');
  await filter.focus();
  expect(await press(page, 'Enter')).toBe(false);
  await expect(filter).toHaveAttribute('aria-pressed', 'true');
  await drawer.getByTestId('viewer-run-label-remove').first().focus();
  expect(await press(page, 'Space')).toBe(false);
  await expect(chips).toHaveText([/Deux/]);
  await expect(field).toBeFocused();

  await drawer.getByTestId('viewer-model-result-close').focus();
  expect(await press(page, 'Enter')).toBe(false);
  await expect(drawer).toBeHidden();
  expect(errors).toEqual([]);
});

test('the viewer keeps its shortcuts on the image and on a clicked tool', async ({ page }) => {
  const errors = await openViewer(page, 'image');
  await page.evaluate(() => (document.activeElement as HTMLElement)?.blur());
  // Reset gives back the zoom, the window and the colours, on an image with a sigmoid curve too.
  const zoom = (factor: number) =>
    page.evaluate(by => {
      const [engine] = (window as any).cornerstone.getRenderingEngines();
      const [viewport] = engine.getViewports();
      const { parallelScale } = viewport.getCamera();
      viewport.setCamera({ parallelScale: parallelScale * by });
      return Math.round(parallelScale * by);
    }, factor);
  const before = await zoom(1);
  const display = (change?: object) =>
    page.evaluate(properties => {
      const [engine] = (window as any).cornerstone.getRenderingEngines();
      const [viewport] = engine.getViewports();
      if (properties) {
        viewport.setProperties(properties);
      }
      const { voiRange, invert, VOILUTFunction } = viewport.getProperties();
      return { voiRange, invert, VOILUTFunction };
    }, change);
  const shown = await display();
  expect(shown).toMatchObject({ invert: false, VOILUTFunction: 'SIGMOID' });
  const changed = { voiRange: { lower: 10, upper: 60 }, invert: true };
  expect(await display(changed)).toMatchObject(changed);
  expect(await zoom(0.5)).toBeLessThan(before);
  expect(await press(page, 'Space')).toBe(true);
  expect(await zoom(1)).toBe(before);
  expect(await display()).toEqual(shown);
  expect(await press(page, 'Enter')).toBe(true);

  const tool = page.locator('.pacs-ai-viewer-toolbar-tools button:not([disabled])').first();
  await tool.click();
  await expect(tool).toBeFocused();
  const clicks = await tool.evaluateHandle(button => {
    const seen: number[] = [];
    button.addEventListener('click', () => seen.push(1));
    return seen;
  });
  expect(await press(page, 'Space')).toBe(true);
  expect(await clicks.evaluate(seen => seen.length)).toBe(0);
  // Reached with the keyboard, it is pressed.
  await page.keyboard.press('Tab');
  await page.keyboard.press('Shift+Tab');
  await expect(tool).toBeFocused();
  expect(await press(page, 'Space')).toBe(false);
  await expect.poll(() => clicks.evaluate(seen => seen.length)).toBe(1);
  expect(errors).toEqual([]);
});

test('a click on the image takes the focus from the drawer, which stays with its text', async ({
  page,
}) => {
  const errors = await openViewer(page, 'click');
  // The mouse is on the image from the start: coming onto it takes the focus as well.
  const box = (await page.locator('[data-cy="viewport-pane"]').first().boundingBox())!;
  await page.mouse.move(box.x + 100, box.y + box.height / 2);
  await menuButton(page).focus();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'Voir le résultat' }).first().focus();
  await page.keyboard.press('Enter');
  const drawer = page.getByTestId('viewer-model-result-drawer');
  const close = drawer.getByTestId('viewer-model-result-close');
  const field = drawer.getByTestId('viewer-run-label-input');
  await expect(close).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Tab');
  await expect(close).toBeFocused();
  await page.mouse.down();
  await page.mouse.up();
  await expect(close).not.toBeFocused();
  expect(await press(page, 'Space')).toBe(true);
  await expect(drawer).toBeVisible();

  await field.focus();
  await page.keyboard.type('Relect');
  await page.mouse.down();
  await page.mouse.up();
  await expect(field).not.toBeFocused();
  expect(await press(page, 'Space')).toBe(true);
  await expect(field).toHaveValue('Relect');
  await field.focus();
  await page.keyboard.type('ure');
  await expect(field).toHaveValue('Relecture');
  expect(errors).toEqual([]);
});
