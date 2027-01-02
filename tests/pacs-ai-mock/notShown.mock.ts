import { expect, test } from '@playwright/test';

const SENTENCES = {
  fr: [
    "Non affiché : DeepCORO-JEPA n'a signalé aucune occlusion chronique (CTO) sur cet examen.",
    "Non exécuté : aucune vidéo coronaire d'avant une angioplastie dans cet examen.",
  ],
  'en-US': [
    'Not shown: DeepCORO-JEPA flagged no chronic total occlusion (CTO) on this exam.',
    'Not run: this exam has no coronary video from before a PCI.',
  ],
};

for (const language of ['fr', 'en-US'] as const) {
  test(`the AI menu says why a model has no result to show, also after a reload (${language})`, async ({
    page,
  }) => {
    await page.addInitScript(
      entries => entries.forEach(([key, value]) => localStorage.setItem(key, value)),
      [
        ['sessionToken', `mock-3+viewer+notshown-${test.info().project.name}-${language}`],
        ['tenantId', 'mock-tenant'],
        ['i18nextLng', language],
      ]
    );
    await page.goto('/viewer?StudyInstanceUIDs=1.2.3.999.1');
    for (const visit of ['first', 'reload']) {
      if (visit === 'reload') {
        await page.reload();
      }
      await page.getByAltText('AI Models icon').click({ timeout: 30_000 });
      const lines = page.getByTestId('ai-menu-not-shown');
      await expect(lines).toHaveText(SENTENCES[language]);
      for (const line of await lines.all()) {
        // Wrapped inside its row: nothing is cut off.
        expect(await line.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
      }
      await page.getByRole('checkbox', { name: 'DeepCORO-CTO' }).check();
    }
    await page
      .getByTestId('ai-menu-panel')
      .screenshot({ path: test.info().outputPath(`not-shown-${language.slice(0, 2)}.png`) });
  });
}
