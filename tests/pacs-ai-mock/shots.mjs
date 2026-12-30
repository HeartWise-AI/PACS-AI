/**
 * Pictures of the study list, and what scrolls on the other pages. OUT=<folder> run.sh <dist> node shots.mjs
 */
import { chromium } from '@playwright/test';

const browser = await chromium.launch({ ignoreDefaultArgs: ['--hide-scrollbars'] });
async function open(url, { width, height, token = 'mock-25', lng = 'fr' }) {
  const context = await browser.newContext({ viewport: { width, height } });
  const page = await context.newPage();
  await page.addInitScript(
    ([session, language]) => {
      if (session) {
        localStorage.setItem('sessionToken', session);
      }
      localStorage.setItem('tenantId', 'mock-tenant');
      localStorage.setItem('i18nextLng', language);
    },
    [token, lng]
  );
  await page.goto(`http://localhost:4173${url}`);
  await page.waitForTimeout(2500);
  return page;
}

for (const [name, size, studies, opened, wheel] of [
  ['1920x950', { width: 1920, height: 950 }, 25, false, 0],
  ['1920x950-opened', { width: 1920, height: 950 }, 25, true, 250],
  ['1440x900', { width: 1440, height: 900 }, 25, false, 0],
  ['1024x600-scrolled', { width: 1024, height: 600 }, 25, false, 700],
  ['1920x950-3-studies', { width: 1920, height: 950 }, 3, false, 0],
  ['1920x950-empty', { width: 1920, height: 950 }, 0, false, 0],
]) {
  const page = await open('/', { ...size, token: `mock-${studies}` });
  await page.getByRole('button', { name: 'Recherche', exact: true }).click();
  await page.waitForTimeout(1500);
  if (studies) {
    await page.locator('select:has(option[value="50"])').selectOption('25');
  }
  if (opened) {
    await page.getByRole('button', { name: /^Test A / }).click();
    await page.waitForTimeout(1000);
  }
  await page.mouse.move(size.width / 2, size.height - 150);
  await page.mouse.wheel(0, wheel);
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${process.env.OUT}/${name}.png` });
  await page.context().close();
}

for (const [url, token] of [
  ['/login?t=mock-tenant', null],
  ['/register?t=mock-tenant', null],
  ['/reset-password?t=mock-tenant', null],
  ['/settings', 'mock-25'],
  ['/admin/members', 'mock-25'],
  ['/admin/workspace-settings', 'mock-25'],
  ['/ai-models', 'mock-25'],
  ['/ai-predictions', 'mock-25'],
]) {
  const page = await open(url, { width: 1280, height: 500, token });
  const found = await page.evaluate(() => {
    const root = document.documentElement;
    window.scrollTo(0, 1e6);
    return {
      path: window.location.pathname,
      windowScrolls: `${root.scrollHeight}/${root.clientHeight}, to ${Math.round(window.scrollY)}`,
      inside: [...document.querySelectorAll('body *')]
        .filter(
          element =>
            element.scrollHeight > element.clientHeight &&
            element.clientHeight > 0 &&
            /auto|scroll/.test(getComputedStyle(element).overflowY)
        )
        .map(element => `${element.tagName} ${element.scrollHeight}/${element.clientHeight}`),
    };
  });
  console.log(url, JSON.stringify(found));
  await page.context().close();
}
await browser.close();
