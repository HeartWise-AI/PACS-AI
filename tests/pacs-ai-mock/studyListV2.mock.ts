import { expect, test, type Page } from '@playwright/test';
import { openWorklist, ROW, type Language } from './worklistPage';

const PREFERENCES = 'pacs-ai.worklist.view-preferences.v1';

const row = (page: Page, study: number) => page.locator(ROW).nth(study - 1);
const result = (page: Page, study: number) => row(page, study).getByTestId('study-main-result');
const toggle = (page: Page, name: string) =>
  page.getByRole('button', { name: new RegExp(`^${name} `) }).click();
const requests = async (page: Page, token: string): Promise<string[][]> =>
  (await page.request.get(`/__mock/headlines?token=${encodeURIComponent(token)}`)).json();
const finish = (page: Page, token: string, study: number) =>
  page.request.post(
    `/__mock/event?token=${encodeURIComponent(token)}&study=${study - 1}&finished=1`
  );
const lines = (page: Page) => page.getByTestId('study-result-lines').getByRole('listitem');

for (const [language, words] of [
  ['fr', ['Résultat inventé 1', 'Terminé', '1 échec sur 8', 'En cours, 5 sur 8']],
  ['en-US', ['Invented result 1', 'Completed', '1 failed of 8', 'Running, 5 of 8']],
] as [Language, string[]][]) {
  test(`main results and labels: ${language}`, async ({ page }) => {
    await openWorklist(page, 25, language, `+${language}`);
    await expect(result(page, 1)).toHaveText(words[0]);
    // White, and grey for a normal one.
    await expect(result(page, 1).locator('span')).toHaveCSS('color', 'rgb(255, 255, 255)');
    await expect(result(page, 2).locator('span')).toHaveCSS('color', 'rgba(255, 255, 255, 0.6)');
    // Study 3 has none.
    await expect(result(page, 3)).toHaveText('—');
    for (const [index, label] of words.slice(1).entries()) {
      await expect(row(page, index + 1).getByTestId('study-processing-status-words')).toHaveText(
        label
      );
    }
    await expect(row(page, 1)).toContainText(/XA, 3 (séries|series), ACC-9990001/);
  });
}

test('one request for a page, one more for the studies that finish', async ({ page }) => {
  const tag = `+finish${test.info().repeatEachIndex}`;
  const token = `mock-100${tag}`;
  const live = page.waitForResponse(/worklist\/events/);
  await openWorklist(page, 100, 'fr', tag);
  await live;
  await expect(result(page, 50)).toHaveText('Résultat inventé 50');
  const before = await requests(page, token);
  // The page of 10 of the first search, then that of 50, or what it has more.
  expect(before).toHaveLength(2);
  expect(before[0]).toHaveLength(10);
  expect([40, 50]).toContain(before[1].length);
  await finish(page, token, 3);
  await finish(page, token, 7);
  await expect(result(page, 3)).toHaveText('Nouveau résultat 3');
  await expect(result(page, 7)).toHaveText('Nouveau résultat 7');
  await expect(result(page, 1)).toHaveText('Résultat inventé 1');
  expect((await requests(page, token)).slice(2).map(uids => uids.sort())).toEqual([
    ['1.2.3.999.3', '1.2.3.999.7'],
  ]);
  // Sorting the page asks for nothing; the next page does, once.
  await page.getByRole('button', { name: /^Traitement/ }).click();
  await page.getByRole('button', { name: 'Suivant' }).click();
  await expect(result(page, 1)).toContainText(/Résultat inventé|—/);
  expect((await requests(page, token)).length).toBe(4);
});

for (const status of [404, 403, 500]) {
  test(`the route answers ${status}: the list is there without its column`, async ({ page }) => {
    const tag = `+headlines-${status}`;
    await openWorklist(page, 25, 'fr', tag);
    await expect(page.getByRole('columnheader', { name: 'Résultat principal' })).toHaveCount(0);
    await expect(page.getByRole('alert')).toHaveCount(0);
    await toggle(page, 'Test A');
    // The runs, as in the list of today, and nothing to fold away.
    await expect(page.getByText('Dernière exécution IA')).toBeVisible();
    await expect(page.getByRole('button', { name: /^Voir le résultat/ })).toHaveCount(8);
    await expect(lines(page)).toHaveCount(0);
    await page.locator('summary').click();
    await expect(page.getByRole('checkbox', { name: 'Résultat principal' })).toHaveCount(0);
    // A refusal is for good, a failure until the next page.
    const asked = (await requests(page, `mock-25${tag}`)).length;
    expect(asked).toBe(status === 500 ? 2 : 1);
    await finish(page, `mock-25${tag}`, 3);
    await page.waitForTimeout(2500);
    expect((await requests(page, `mock-25${tag}`)).length).toBe(asked);
  });
}

test('a slow route holds nothing up', async ({ page }) => {
  await openWorklist(page, 25, 'fr', '+headlines-slow');
  await expect(result(page, 1)).toHaveText('…Chargement des résultats…');
  await toggle(page, 'Test A');
  await expect(page.getByTestId('study-details')).toContainText('Chargement des résultats…');
  await expect(page.getByRole('button', { name: 'Ouvrir l’examen' })).toBeEnabled();
  await expect(result(page, 1)).toHaveText('Résultat inventé 1');
  await expect(lines(page)).toHaveCount(6);
});

test('studies that are missing or null have no result, one not as agreed is not loaded', async ({ page }) => {
  await openWorklist(page, 25, 'fr', '+headlines-partly');
  for (const study of [1, 2]) {
    await expect(result(page, study)).toHaveText('—');
  }
  await expect(result(page, 3)).toHaveText('Non chargé', { timeout: 12_000 });
  await expect(result(page, 4)).toHaveText('Résultat inventé 4');
  await toggle(page, 'Test A');
  await expect(page.getByText('Dernière exécution IA')).toBeVisible();
});

test('an opened study: results, actions, earlier runs', async ({ page }) => {
  await openWorklist(page, 25, 'fr', '+opened');
  await toggle(page, 'Test A');
  await expect(lines(page)).toHaveCount(6);
  await expect(lines(page).nth(1)).toContainText('Score SYNTAX');
  await expect(lines(page).nth(1)).toContainText('DeepCORO-SYNTAX 6.2.0');
  await expect(page.getByText('Dernière exécution IA')).toBeHidden();

  // The drawer of today, and the focus back where it was.
  const open = lines(page).nth(1).getByRole('button');
  const asked = page.waitForRequest(/run-0-3-1/);
  await open.focus();
  await page.keyboard.press('Enter');
  await asked;
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);

  await page.getByRole('button', { name: 'Exécutions précédentes (2)' }).click();
  await expect(page.getByText('Exécution no 3', { exact: true })).toBeVisible();
  await expect(page.getByText('Exécution no 1', { exact: true })).toBeVisible();

  const reprocessed = page.waitForRequest(/\/studies\/1\.2\.3\.999\.1\/reprocess$/);
  await page.getByRole('button', { name: 'Relancer les modèles' }).click();
  await page.getByTestId('study-processing-reprocess-confirm').click();
  expect((await reprocessed).method()).toBe('POST');

  await expect(page.getByRole('button', { name: 'Segmentation' })).toBeVisible();
  const retrieved = page.waitForRequest(/orthanc.*(retrieve|local)/i);
  await page.getByRole('button', { name: 'Ouvrir l’examen' }).click();
  await retrieved;
});

test('studies that were not read are asked for again, and nothing is said of them', async ({ page }) => {
  await openWorklist(page, 3, 'fr', '+notread-2');
  await expect(result(page, 1)).toHaveText('…Chargement des résultats…');
  await expect(result(page, 1)).toHaveText('Nouveau résultat 1', { timeout: 10_000 });
  await expect(result(page, 2)).toHaveText('Nouveau résultat 2');
  // Study 3 has completed models and no result at first: it is asked for too, until it has one.
  expect((await requests(page, 'mock-3+notread-2')).map(uids => uids.length)).toEqual([3, 3, 2]);
});

test('an exam without a completed result has none, also when others were not read', async ({
  page,
}) => {
  const tag = '+drawing+notread-4';
  await openWorklist(page, 12, 'fr', tag);
  const cell = (name: string) =>
    page.locator(ROW, { hasText: name }).getByTestId('study-main-result');
  await expect(cell('Anne')).toHaveText('…Chargement des résultats…');
  await expect(cell('Inès')).toHaveText('—');
  await expect(cell('Anne')).toHaveText('Non chargé', { timeout: 12_000 });
  await expect(cell('Inès')).toHaveText('—');
  await expect(cell('Gina')).toHaveText("FEVG ~58 %, pas d'anomalie détectée");
  const again = (await requests(page, `mock-12${tag}`)).slice(-2);
  expect(again.flat()).toContain('1.2.3.999.1');
  expect(again.flat()).not.toContain('1.2.3.999.9');
});

test('after the last try the user asks, from the opened study', async ({ page }) => {
  const asked = async () => (await requests(page, 'mock-3+notread-3')).map(uids => uids.length);
  await openWorklist(page, 3, 'fr', '+notread-3');
  await expect(result(page, 1)).toHaveText('Non chargé', { timeout: 12_000 });
  await page.waitForTimeout(3500);
  expect(await asked()).toEqual([3, 3, 2]);
  await toggle(page, 'Test A');
  await expect(page.getByText('Dernière exécution IA')).toBeVisible();
  await page.getByRole('button', { name: 'Réessayer' }).focus();
  await page.keyboard.press('Enter');
  await expect(result(page, 1)).toHaveText('Nouveau résultat 1');
  await expect(lines(page)).toHaveCount(6);
  await expect(result(page, 2)).toHaveText('Non chargé');
  expect(await asked()).toEqual([3, 3, 2, 1]);
  // Still in the opened study.
  await page.keyboard.press('Tab');
  await expect(lines(page).first().getByRole('button')).toBeFocused();
});

test('a result stays while it is asked for again, and not after a newer run; a search asks for all', async ({
  page,
}) => {
  const token = 'mock-3+notread-later';
  const live = page.waitForResponse(/worklist\/events/);
  await openWorklist(page, 3, 'fr', '+notread-later');
  await live;
  await expect(result(page, 2)).toHaveText('Résultat inventé 2');
  const statuses = page.waitForResponse(/worklist\/status/);
  await page.getByRole('button', { name: 'Recherche', exact: true }).click();
  await statuses;
  await expect(result(page, 1)).toHaveText('Résultat inventé 1');
  // Study 1 cannot be read any more: its result stays, as its run is the same.
  await expect.poll(async () => (await requests(page, token)).length, { timeout: 15_000 }).toBe(4);
  expect((await requests(page, token)).slice(1)).toEqual([
    ['1.2.3.999.1', '1.2.3.999.2', '1.2.3.999.3'],
    ['1.2.3.999.1'],
    ['1.2.3.999.1'],
  ]);
  await expect(result(page, 2)).toHaveText('Nouveau résultat 2');

  // A run of study 1 ends: its results cannot be read, not once.
  await finish(page, token, 1);
  await expect
    .poll(async () => (await requests(page, token)).length, { timeout: 15_000 })
    .toBe(5);
  await expect(result(page, 1)).toHaveText('Non chargé', { timeout: 10_000 });
  await expect(result(page, 2)).toHaveText('Nouveau résultat 2');
  await toggle(page, 'Test A');
  await expect(page.getByRole('button', { name: 'Réessayer' })).toBeVisible();
  // The next search asks for all.
  const before = (await requests(page, token)).length;
  await page.getByRole('button', { name: 'Recherche', exact: true }).click();
  await expect.poll(async () => (await requests(page, token)).length).toBe(before + 1);
  expect((await requests(page, token))[before]).toHaveLength(3);
});

test('another result with the same run is there after a search, the old one until then', async ({
  page,
}) => {
  await openWorklist(page, 3, 'fr', '+again');
  await expect(result(page, 1)).toHaveText('Résultat inventé 1');
  await expect(result(page, 3)).toHaveText('—');
  let release = () => undefined;
  const held = new Promise<void>(resolve => (release = () => resolve() as undefined));
  await page.route(/worklist\/headlines/, async route => {
    await held;
    await route.continue();
  });
  const statuses = page.waitForResponse(/worklist\/status/);
  await page.getByRole('button', { name: 'Recherche', exact: true }).click();
  await statuses;
  await page.waitForTimeout(500);
  await expect(result(page, 1)).toHaveText('Résultat inventé 1');
  await expect(result(page, 3)).toHaveText('—');
  release();
  await expect(result(page, 1)).toHaveText('Nouveau résultat 1');
  await expect(result(page, 3)).toHaveText('Nouveau résultat 3');
  await page.waitForTimeout(1000);
  expect(await requests(page, 'mock-3+again')).toHaveLength(2);
});

test('the exams of the drawing: quiet, provisional, white', async ({ page }) => {
  await openWorklist(page, 12, 'fr', '+drawing');
  const cell = (name: string) =>
    page.locator(ROW, { hasText: name }).getByTestId('study-main-result');
  const quiet = 'rgba(255, 255, 255, 0.6)';
  for (const [name, text, color] of [
    ['Gina', "FEVG ~58 %, pas d'anomalie détectée", quiet],
    ['Hugo', 'Coronaire droite non évaluée, pas de sténose significative à gauche', quiet],
    ['Farid', 'Occlusion coronarienne aiguë suspectée', 'rgb(255, 255, 255)'],
  ]) {
    await expect(cell(name)).toHaveText(text);
    await expect(cell(name).locator('span')).toHaveCSS('color', color);
  }
  await expect(cell('Bruno')).toHaveText('—');
  await expect(page.locator(ROW, { hasText: 'Bruno' })).toContainText('Provisoire, 8 séries sur 14');
  // Without the column of the status, the cell says it.
  await page.locator('summary').click();
  await page.getByRole('checkbox', { name: 'Traitement', exact: true }).uncheck();
  await expect(cell('Bruno')).toHaveText('—Provisoire');
});

for (const scenario of ['provisional-old', 'provisional-none']) {
  test(`provisional by its status, whatever the route says: ${scenario}`, async ({ page }) => {
    await openWorklist(page, 12, 'fr', `+drawing+${scenario}`);
    const cell = page.locator(ROW, { hasText: 'Bruno' }).getByTestId('study-main-result');
    await expect(page.locator(ROW, { hasText: 'Anne' })).toContainText('Sténose sévère');
    await expect(cell).toHaveText('—');
    await expect(page.locator(ROW, { hasText: 'Bruno' })).toContainText('Provisoire');
    await page.locator('summary').click();
    await page.getByRole('checkbox', { name: 'Traitement', exact: true }).uncheck();
    await expect(cell).toHaveText('—Provisoire');
    await page.getByRole('button', { name: /^Exemple, Bruno / }).click();
    const details = page.getByTestId('study-details');
    if (scenario === 'provisional-old') {
      await expect(page.getByTestId('study-newer-run')).toHaveText(
        /^Une exécution plus récente est provisoire ; résultats du /
      );
      await expect(details).toContainText('Pas de sténose significative');
      await expect(details).toContainText(/8 séries sur 14/);
    } else {
      await expect(page.getByText('Dernière exécution IA')).toBeVisible();
    }
    await expect(details).not.toContainText('est terminée');
  });
}

for (const newest of ['failed', 'running']) {
  test(`an earlier result that was not read is not "no result": ${newest}`, async ({ page }) => {
    await openWorklist(page, 3, 'fr', `+newer-${newest}+notread-3`);
    await expect(result(page, 1)).toHaveText('…Chargement des résultats…');
    await expect(result(page, 1)).toHaveText('Non chargé', { timeout: 12_000 });
    await toggle(page, 'Test A');
    await page.getByRole('button', { name: 'Réessayer' }).click();
    await expect(result(page, 1)).toHaveText('Nouveau résultat 1');
    await expect(page.getByTestId('study-newer-run')).toBeVisible();
  });
}

for (const [scenario, text, failed] of [
  ['failed', /^Une exécution plus récente a échoué ; résultats du 15 janv\., \d\d:\d\d\.$/, 8],
  ['partly', /^Une exécution plus récente a échoué en partie ; certains résultats sont du /, 1],
  ['running', /^Une exécution plus récente est en cours ; résultats du /, 0],
] as [string, RegExp, number][]) {
  test(`results of an earlier run than the newest: ${scenario}`, async ({ page }) => {
    await openWorklist(page, 3, 'fr', `+newer-${scenario}`);
    await toggle(page, 'Test A');
    await expect(page.getByTestId('study-newer-run')).toHaveText(text);
    await expect(lines(page)).toHaveCount(6 + failed);
    await expect(lines(page).filter({ hasText: 'Échec' })).toHaveCount(failed);
    await toggle(page, 'Test A');
    await toggle(page, 'Test B');
    await expect(lines(page).first()).toBeVisible();
    await expect(page.getByTestId('study-newer-run')).toHaveCount(0);
  });
}

test('a side that was not read is a line like the others, and never a normal result', async ({
  page,
}) => {
  await openWorklist(page, 3, 'fr', '+unread');
  await expect(result(page, 1)).toHaveText('6 résultats, voir le détail');
  await toggle(page, 'Test A');
  await expect(lines(page)).toHaveCount(6);
  await expect(lines(page).first()).toContainText('Côté droit non lu');
  const colorOf = (text: string) =>
    lines(page)
      .getByText(text, { exact: true })
      .first()
      .evaluate(element => getComputedStyle(element).color);
  expect(await colorOf('Côté droit non lu')).toBe(await colorOf('FEVG ~57 %'));
  await expect(lines(page).first().getByRole('button', { name: /Ouvrir/ })).toBeVisible();
});

test('a failed model has its line in the opened study', async ({ page }) => {
  await openWorklist(page, 25, 'fr', '+failed');
  await toggle(page, 'Test B');
  await expect(lines(page).last()).toContainText('Invented model 8');
  await expect(lines(page).last()).toContainText('Échec');
});

test('column choices stored by the list of today count here, and here for today', async ({
  page,
}) => {
  await openWorklist(page, 25, 'fr', '+columns');
  // As today's list stores them: no accession number, no MRN, sorted by modality.
  await page.evaluate(key => {
    const stored = JSON.parse(sessionStorage.getItem(key));
    stored.preferences.visibleColumns = [
      'patientName',
      'studyDate',
      'studyDescription',
      'modalitiesInStudy',
      'numberOfStudyRelatedSeries',
      'processingStatus',
    ];
    stored.preferences.sort = { key: 'modalitiesInStudy', direction: 'asc' };
    sessionStorage.setItem(key, JSON.stringify(stored));
  }, PREFERENCES);
  await page.reload();
  await expect(page.locator(ROW).first()).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('columnheader', { name: /^Examen, Modalité/ })).toHaveAttribute(
    'aria-sort',
    'ascending'
  );
  await expect(row(page, 1)).toContainText(/DX, \d+ séries/);
  await expect(row(page, 1)).not.toContainText('ACC-');
  await expect(row(page, 1)).not.toContainText('999');
  await expect(page.getByRole('columnheader', { name: /^Mis à jour/ })).toHaveCount(0);

  await page.locator('summary').click();
  await page.getByRole('checkbox', { name: 'MRN' }).check();
  await page.getByRole('checkbox', { name: 'Résultat principal' }).uncheck();
  await page.getByRole('button', { name: 'Trier par MRN' }).click();
  await expect(page.getByRole('columnheader', { name: /^Patient, MRN/ })).toBeVisible();
  await expect(row(page, 1)).toContainText('9990001');
  await expect(page.getByRole('columnheader', { name: 'Résultat principal' })).toHaveCount(0);

  // The switch is turned off again.
  await page.context().clearCookies();
  await page.reload();
  await expect(page.locator(ROW).first()).toBeVisible({ timeout: 30_000 });
  // Not in a build with studyListV2 on by its settings: there is nothing to go back to.
  const isOnBySettings = await page.evaluate(
    () =>
      String(
        (window as unknown as { config?: { studyListV2?: { enabled?: unknown } } }).config
          ?.studyListV2?.enabled ?? false
      ) === 'true'
  );
  if (isOnBySettings) {
    return;
  }
  await expect(page.getByRole('columnheader')).toHaveCount(7);
  await expect(page.getByRole('columnheader', { name: 'MRN' })).toHaveAttribute(
    'aria-sort',
    'ascending'
  );
});

test('a user without permissions sees no checkbox and cannot run models', async ({ page }) => {
  await openWorklist(page, 25, 'fr', '-user+v2');
  await expect(page.locator(`${ROW} input[type=checkbox]`)).toHaveCount(0);
  await toggle(page, 'Test A');
  await expect(page.getByRole('button', { name: 'Ouvrir l’examen' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Relancer les modèles' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Téléverser/ })).toHaveCount(0);
});

test('back from another page: the same page of the list, and one search', async ({ page }) => {
  let searches = 0;
  page.on('request', request => {
    searches += Number(/orthanc\/modality\/studies/.test(request.url()));
  });
  await openWorklist(page, 150, 'fr', '+back');
  await page.getByRole('button', { name: 'Suivant' }).click();
  await page.getByRole('button', { name: 'Suivant' }).click();
  const current = page.locator('button[aria-current=page]');
  await expect(current).toHaveText('3');
  const first = await row(page, 1).innerText();
  expect(searches).toBe(1);
  await page.evaluate(() => {
    const state = { key: 'away', idx: 1 };
    history.pushState(state, '', '/ai-predictions');
    dispatchEvent(new PopStateEvent('popstate', { state }));
  });
  await expect(page.locator(ROW)).toHaveCount(0);
  await page.goBack();
  await expect(page.locator(ROW)).toHaveCount(50);
  await expect(current).toHaveText('3');
  expect((await row(page, 1).innerText()).split('\n')[0]).toBe(first.split('\n')[0]);
  await page.waitForTimeout(1000);
  expect(searches).toBe(2);
});

test('back from the viewer: one search of the list', async ({ page }) => {
  const value = (vr: string, ...Value: unknown[]) => ({ vr, Value });
  const study = {
    '0020000D': value('UI', '1.2.3.999.1'),
    '00100020': value('LO', 'MOCK-1'),
    '00080020': value('DA', '20261230'),
    '00080061': value('CS', 'XA'),
  };
  const series = {
    ...study,
    '0020000E': value('UI', '1.2.3.999.1.1'),
    '00080060': value('CS', 'XA'),
  };
  const instance = {
    ...series,
    '00080016': value('UI', '1.2.840.10008.5.1.4.1.1.12.1'),
    '00080018': value('UI', '1.2.3.999.1.1.1'),
  };
  await page.route(/dicom-web/, route => {
    const url = route.request().url();
    const json = /metadata/.test(url) ? instance : /\/series\?/.test(url) ? series : study;
    return route.fulfill({ json: [json] });
  });
  const ofList: string[] = [];
  const ofPatient: string[] = [];
  page.on('request', request => {
    if (/orthanc\/modality\/studies/.test(request.url())) {
      const { patientId } = request.postDataJSON();
      (patientId ? ofPatient : ofList).push(patientId);
    }
  });
  await openWorklist(page, 12);
  await toggle(page, 'Test A');
  await page.getByRole('button', { name: 'Ouvrir l’examen' }).click();
  // The viewer asks the PACS for the other exams of the patient.
  await expect.poll(() => ofPatient).toEqual(['MOCK-1']);
  expect(ofList).toHaveLength(1);
  await page.goBack();
  await expect(page.locator(ROW)).toHaveCount(12);
  await page.waitForTimeout(1500);
  expect(ofList).toHaveLength(2);
  expect(ofPatient).toHaveLength(1);
});

test('one of the runs has no known end: the dates of the others are given', async ({ page }) => {
  await page.route(/worklist\/headlines/, async route => {
    const response = await route.fetch();
    const body = (await response.text()).replace(/run-(\d+)-1(-\d+)?"/g, 'run-$1-old$2"');
    return route.fulfill({ response, body });
  });
  await openWorklist(page, 12, 'fr', '+drawing+mixed');
  await toggle(page, 'Exemple, Louis');
  await expect(page.getByTestId('study-details')).toContainText(
    /Résultats de 3 exécutions \(du \d+ .*au \d+ [^,]+, une sans date\)\./
  );
  await expect(page.getByTestId('study-newer-run')).toHaveText(
    /certains résultats sont du \d+ [^,]+, \d\d:\d\d, d’autres sans date\.$/
  );
});

test('the upload dialog: Escape closes it, and its X has a name', async ({ page }) => {
  await openWorklist(page, 3);
  const upload = page.getByRole('button', { name: 'Téléverser des examens' });
  const dialog = page.getByRole('dialog');
  await upload.click();
  await expect(dialog.getByRole('button', { name: 'Fermer', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await upload.click();
  await dialog.getByRole('button', { name: 'Fermer', exact: true }).click();
  await expect(dialog).toHaveCount(0);
});

test('results without a main one are said, and not what they are', async ({ page }) => {
  await openWorklist(page, 12, 'fr', '+drawing+mixed');
  const cell = (name: string) =>
    page.locator(ROW, { hasText: name }).getByTestId('study-main-result');
  await expect(cell('Hugo')).toHaveText('2 résultats, voir le détail');
  await expect(cell('Hugo').locator('span')).toHaveCSS('color', 'rgba(255, 255, 255, 0.6)');
  await expect(cell('Jules')).toHaveText('Résultats disponibles');
  await expect(cell('Inès')).toHaveText('—');
  await toggle(page, 'Exemple, Hugo');
  await expect(lines(page)).toHaveCount(2);
  await toggle(page, 'Exemple, Jules');
  await expect(page.getByText('Dernière exécution IA')).toBeVisible();
});

test('lines of one run and of several: both say when they were read', async ({ page }) => {
  await openWorklist(page, 12, 'fr', '+drawing+mixed');
  const details = page.getByTestId('study-details');
  await toggle(page, 'Exemple, Louis');
  await expect(details).toContainText(/Résultats de 3 exécutions \(du .+ au .+\)\. Résultats IA/);
  await expect(page.getByTestId('study-newer-run')).toHaveText(
    /^Une exécution plus récente est terminée ; certains résultats sont du /
  );
  await toggle(page, 'Exemple, Karine');
  await expect(details).toContainText(/Lu automatiquement le .+\. Résultats IA/);
  await expect(page.getByTestId('study-newer-run')).toHaveCount(0);
});

test('a long report: each organ once, the abnormal first, every line there', async ({ page }) => {
  await openWorklist(page, 12, 'fr', '+drawing+mixed');
  await toggle(page, 'Exemple, Karine');
  await expect(lines(page)).toHaveCount(13);
  const organs = await lines(page).evaluateAll(items =>
    items
      .map(item => item.querySelector('span > span') as HTMLElement)
      .filter(topic => topic.className !== 'sr-only')
      .map(topic => topic.textContent)
  );
  expect(organs).toEqual([
    'Ventricule gauche',
    'Valve mitrale',
    'Oreillette gauche',
    'Valve aortique',
    'Valve tricuspide',
    'Ventricule droit',
    'Aorte',
  ]);
  await expect(lines(page).nth(3)).toContainText('Insuffisance modérée');
});

test('the run history cannot be read: a newer run that failed is said all the same', async ({
  page,
}) => {
  await openWorklist(page, 3, 'fr', '+newer-failed+runs-500');
  await toggle(page, 'Test A');
  await expect(page.getByTestId('study-newer-run')).toHaveText(
    'Une exécution plus récente a échoué ; ces résultats sont d’une exécution antérieure.'
  );
});

for (const [width, isInControls] of [
  [1280, true],
  [1399, true],
  [1400, false],
  [1440, false],
] as [number, boolean][]) {
  test(`the upload button has no line of its own: ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await openWorklist(page, 12, 'fr', '+drawing');
    const upload = page.getByRole('button', { name: 'Téléverser des examens' });
    await expect(upload).toHaveCount(1);
    const middle = async (locator: typeof upload) => {
      const { y, height } = await locator.boundingBox();
      return y + height / 2;
    };
    const beside = isInControls
      ? page.locator('summary')
      : page.getByRole('button', { name: 'Recherche', exact: true });
    expect(Math.abs((await middle(upload)) - (await middle(beside)))).toBeLessThan(6);
    // The dialog stays when the button changes place.
    await upload.click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.setViewportSize({ width: isInControls ? 1500 : 1200, height: 800 });
    await expect(page.getByRole('dialog')).toBeVisible();
  });
}

test('Enter in a filter searches with the upload button on the line of the controls', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openWorklist(page, 3, 'fr', '+enter');
  let searches = 0;
  page.on('request', request => {
    searches += Number(/orthanc\/modality\/studies/.test(request.url()));
  });
  await page.locator('#PatientName').focus();
  await page.keyboard.press('Enter');
  await expect.poll(() => searches).toBe(1);
  await expect(page.getByRole('button', { name: 'Recherche', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Téléverser des examens' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.waitForTimeout(500);
  expect(searches).toBe(1);
});
