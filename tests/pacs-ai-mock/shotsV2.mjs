/**
 * Pictures of the study list with main results (studyListV2), invented exams only.
 * OUT=<folder> run.sh <dist> node shotsV2.mjs
 */
import { chromium } from '@playwright/test';

const browser = await chromium.launch({ ignoreDefaultArgs: ['--hide-scrollbars'] });
const SIZES = [
  [1920, 950],
  [1440, 900],
  [1024, 600],
];
const pictures = SIZES.flatMap(([width, height]) => [
  { width, height, lng: 'fr', opened: false },
  { width, height, lng: 'fr', opened: true },
]).concat([
  { width: 1440, height: 900, lng: 'en-US', opened: true },
  { width: 1440, height: 900, lng: 'fr', opened: true, tag: '+headlines-404', name: 'without-route' },
  { width: 1440, height: 900, lng: 'fr', opened: false, menu: true, name: 'columns-menu' },
  { width: 1440, height: 900, lng: 'fr', opened: true, history: true, name: 'earlier-runs' },
]);

for (const { width, height, lng, opened, tag = '', name, menu, history } of pictures) {
  const context = await browser.newContext({ viewport: { width, height }, timezoneId: 'America/Montreal' });
  const page = await context.newPage();
  await page.goto(
    `http://localhost:4173/__mock/open?v2=1&lng=${lng}&token=${encodeURIComponent(`mock-132+drawing${tag}`)}`
  );
  await page.getByText('MOCKPACS').waitFor({ timeout: 30_000 });
  await page.getByRole('button', { name: /^(Recherche|Search)$/ }).click();
  await page.locator('tbody tr.expandable-row').first().waitFor();
  await page.locator('select:has(option[value="50"])').selectOption('25');
  if (opened) {
    await page.getByRole('button', { name: /^Exemple, Anne/ }).first().click();
  }
  for (const patient of ['David', 'Élise']) {
    await page.locator('tr', { hasText: `Exemple, ${patient}` }).first().getByRole('checkbox').check();
  }
  if (history) {
    await page.getByRole('button', { name: /^Exécutions précédentes/ }).click();
  }
  if (menu) {
    await page.locator('summary', { hasText: 'Colonnes' }).click();
  }
  await page.waitForTimeout(1200);
  await page.locator('main').evaluate(main => main.scrollTo(0, 0));
  await page.waitForTimeout(200);
  const file = `${width}x${height}-${lng.slice(0, 2)}-${name ?? (opened ? 'opened' : 'list')}`;
  await page.screenshot({ path: `${process.env.OUT}/${file}.png` });
  await context.close();
}
await browser.close();
