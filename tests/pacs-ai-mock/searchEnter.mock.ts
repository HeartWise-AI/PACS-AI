import { expect, test } from '@playwright/test';
import { openWorklist } from './worklistPage';

test('Enter in a filter searches', async ({ page }) => {
  await openWorklist(page, 3);
  let searches = 0;
  page.on('request', request => {
    if (/modalit.*(query|studies)/i.test(request.url()) && request.method() !== 'OPTIONS') {
      searches += 1;
    }
  });
  for (const id of ['PatientName', 'MRN', 'Description', 'Accession', 'FilterStartDate']) {
    const before = searches;
    await page.locator(`#${id}`).focus();
    await page.keyboard.press('Enter');
    await expect.poll(() => searches).toBe(before + 1);
    await expect(page.getByRole('button', { name: 'Recherche', exact: true })).toBeEnabled();
    await expect(page.locator('.DayPicker')).toHaveCount(0);
  }
  const before = searches;
  await page.locator('.select__input').first().focus();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.locator('.select__multi-value')).toHaveCount(1);
  await page.waitForTimeout(500);
  expect(searches).toBe(before);
});
