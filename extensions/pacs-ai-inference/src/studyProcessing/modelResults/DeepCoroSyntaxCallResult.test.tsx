import React from 'react';
import { render } from '@testing-library/react';
import mockEnglish from '@pacs-ai/extension-core/src/locales/en-US/StudyList.json';
import mockFrench from '@pacs-ai/extension-core/src/locales/fr/StudyList.json';
import { withoutModelFlag } from '@pacs-ai/extension-core/src/utils/modelFlag';
import { DeepCoroSyntaxCallResult } from './DeepCoroSyntaxCallResult';
import { readDeepCoroSyntaxCall } from './deepCoroSyntaxContract';
import {
  earlierDeepCoroSyntaxPages,
  storedDeepCoroSyntaxV604,
  storedDeepCoroSyntaxV620,
  storedDeepCoroSyntaxV620NearZero,
} from './deepCoroSyntaxFixtures';

const mockI18n = { language: 'fr' };
jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options: Record<string, unknown> = {}) => {
      const strings: Record<string, string> = mockI18n.language === 'fr' ? mockFrench : mockEnglish;
      return (strings[key] ?? key).replace(/\{\{(\w+)\}\}/g, (_match, name) =>
        String(options[name])
      );
    },
    i18n: mockI18n,
  }),
}));

function shown(result: unknown, language: string, version = '6.2.0') {
  mockI18n.language = language;
  const reading = readDeepCoroSyntaxCall(result, version);
  const { getByTestId, queryByTestId, unmount } = render(
    <DeepCoroSyntaxCallResult
      reading={reading!}
      result={result}
    />
  );
  return {
    call: getByTestId('deepcoro-syntax-call'),
    details: queryByTestId('deepcoro-syntax-call-method')?.textContent,
    raw: getByTestId('deepcoro-syntax-call-raw').textContent,
    unmount,
  };
}

// The sentence of the model without its flag, so the card and the model's page as shown say the same.
const sentence = (text: string) => /<strong>(.*)<\/strong>/.exec(text)?.[1];

describe('DeepCoroSyntaxCallResult', () => {
  test.each(Object.entries(storedDeepCoroSyntaxV620))(
    'gives the class first, then the score, as the page of the model (sum %s)',
    (sum, stored) => {
      for (const [language, written] of [
        ['fr', stored.modelRecommendations.fr],
        ['en-US', stored.modelRecommendations.en],
      ]) {
        const text = withoutModelFlag(written);
        const { call, details, unmount } = shown(stored, language);
        const lines = Array.from(call.querySelectorAll('p')).map(item => item.textContent);
        const advice = lines.pop();
        expect(lines.join('. ') + '.').toBe(sentence(text));
        expect(text).toBe(`<strong>${sentence(text)}</strong> ${advice}`);
        expect(call.textContent).not.toMatch(/16[.,]18|26[.,]38|<.?strong>/);
        // The model's own sum, to two decimals, is in the closed details only.
        const separator = language === 'fr' ? ',' : '.';
        expect(details).toContain(`${Number(sum).toFixed(2).replace('.', separator)}.`);
        unmount();
      }
    }
  );

  test.each([
    ['0', 'negative'],
    ['16.17', 'negative'],
    ['16.18', 'intermediate_or_higher'],
    ['26.38', 'high'],
  ] as const)('colours follow the call (sum %s)', (sum, call) => {
    const border = { negative: '#27ae60', intermediate_or_higher: '#e67e22', high: '#c0392b' };
    const card = shown(storedDeepCoroSyntaxV620[sum], 'fr').call;
    expect(card.getAttribute('data-call')).toBe(call);
    expect(card.className).toContain(border[call]);
  });

  test("the model's own sum is in the details only", () => {
    const { call, details } = shown(storedDeepCoroSyntaxV620['20.0'], 'fr');
    expect(call.textContent).not.toContain('20,0');
    expect(details).toContain(
      "Le score est mis à l'échelle pour que les seuils de dépistage du modèle tombent à 23 et à 33. Somme du modèle : 20,00."
    );
  });

  test.each([
    [16.179, '16,17'],
    [16.17, '16,17'],
  ])("the model's own sum is never rounded up to a cut-off (%s)", (modelSum, expected) => {
    const stored = storedDeepCoroSyntaxV620['16.17'];
    const syntax = { ...stored.predictions.syntax, modelSum };
    const predictions = { ...stored.predictions, syntax };
    expect(shown({ ...stored, predictions }, 'fr').details).toContain(`: ${expected}.`);
  });

  test.each([
    ['fr-CA', '26,7'],
    ['fr_CA', '26,7'],
    ['en_US', '26.7'],
    ['en-US@POSIX', '26.7'],
    ['', '26.7'],
    [undefined, '26.7'],
  ])('is shown for the language tag %s', (language, score) => {
    const { call } = shown(storedDeepCoroSyntaxV620['20.0'], language as string);
    expect(call.textContent).toContain(score);
    expect(call.textContent).toContain(
      language?.startsWith('fr') ? 'Confirmer sur les images' : 'Confirm against the images'
    );
  });

  test.each(['fr', 'en-US'])('a flagged result always asks to be confirmed (%s)', language => {
    const strings: Record<string, string> = language === 'fr' ? mockFrench : mockEnglish;
    for (const modelRecommendations of [{ en: 'Without a marked sentence.' }, undefined]) {
      const stored = { ...storedDeepCoroSyntaxV620['31.0'], modelRecommendations };
      const { call, unmount } = shown(stored, language);
      expect(call.textContent).toContain(strings.ProcessingDeepCoroSyntaxCallConfirm);
      unmount();
    }
  });

  test.each([
    [storedDeepCoroSyntaxV620['0'], 'Score estimé : 0'],
    [storedDeepCoroSyntaxV620NearZero, 'Score estimé : 0,4 (gauche 0,3 + droite 0,1)'],
  ])('a score of 0 or near it is under 23 and says nothing of lesions %#', (stored, estimate) => {
    const { call } = shown(stored, 'fr');
    const lines = Array.from(call.querySelectorAll('p')).map(item => item.textContent);
    expect(lines.slice(0, 2)).toEqual(['Score SYNTAX inférieur à 23', estimate]);
    expect(call.textContent).not.toMatch(/lésion|lesion/);
  });

  test.each([
    ['fr', 'Score SYNTAX de 23 ou plus', 'Score estimé : au moins 23 (estimation du modèle 22,9)'],
    ['en-US', 'SYNTAX score 23 or more', "Estimated score: at least 23 (model's estimate 22.9)"],
  ])('an earlier result flagged under 23 leads with the class (%s)', (language, lead, estimate) => {
    const stored = storedDeepCoroSyntaxV604(22.9, 'Low (1-22)', 1);
    const { call, raw } = shown(stored, language, '6.0.6');
    const lines = Array.from(call.querySelectorAll('p')).map(item => item.textContent);
    expect(lines.slice(0, 2)).toEqual([lead, estimate]);
    expect(call.textContent).not.toMatch(/Low|[Ff]aible/);
    // The raw data stays as stored.
    expect(raw).toContain('Low (1-22)');
  });

  test.each([
    [
      'v606',
      'fr',
      ['gauche 12,1, droite 4,0'],
      ['sa valeur prédictive positive est modeste', 'sous-estimé'],
    ],
    [
      'v606',
      'en-US',
      ['left 12.1, right 4.0'],
      ['positive predictive value is modest', 'biased downward'],
    ],
    [
      'v607SeparateTotal',
      'fr',
      ['gauche 9,0, droite 7,5', 'Total distinct du modèle : 18,2'],
      ['valeur prédictive positive modeste', 'sous-estimé', 'ne vérifie pas que les deux artères'],
    ],
    [
      'v607Sum',
      'en-US',
      ['left 20.0, right 2.0'],
      ['modest positive predictive value', 'biased downward', 'does not check that both coronary'],
    ],
  ] as const)(
    'an earlier flagged result keeps the limits of its page (%s, %s)',
    (name, language, values, limits) => {
      const { result, page } = earlierDeepCoroSyntaxPages[name];
      const { call } = shown(result, language, name === 'v606' ? '6.0.6' : '6.0.7');
      const shownText = call.textContent ?? '';
      [...values, ...limits].forEach(item => expect(shownText).toContain(item));
      // The words are those of the model's own page of that version.
      const words =
        call.querySelector('[data-testid="deepcoro-syntax-call-limits"]')?.textContent ?? '';
      const pageText = page[language === 'fr' ? 'fr' : 'en'].replace(/\s/g, ' ');
      words.split(/(?<=\.) /).forEach(item => expect(pageText).toContain(item));
      expect(shownText.includes('16.98') || shownText.includes('16,98')).toBe(false);
      expect(/separate total|Total distinct/.test(shownText)).toBe(name === 'v607SeparateTotal');
    }
  );

  const { predictions } = storedDeepCoroSyntaxV620['12.0'];
  const withoutCall = { ...predictions, screening: { ...predictions.screening, call: undefined } };
  test.each([
    ['fr', '6.2.0', { predictions: withoutCall }, 'Dépistage SYNTAX : classe non fournie'],
    ['en-US', '6.2.0', { predictions: withoutCall }, 'SYNTAX screening: call not given'],
    ['fr', '6.2.0', {}, 'Résultat SYNTAX : lecture impossible'],
    ['en-US', '6.0.6', {}, 'SYNTAX result: could not be read'],
    [
      'fr',
      '6.3.0',
      storedDeepCoroSyntaxV620['12.0'],
      'Résultat SYNTAX : version non prise en charge par cette visionneuse',
    ],
    [
      'en-US',
      '7.0.0',
      storedDeepCoroSyntaxV604(12, 'Low (1-22)', 1),
      'SYNTAX result: version not supported by this viewer',
    ],
  ])('says only why a result is not shown (%s, %s, %#)', (language, version, stored, lead) => {
    const { call, details, raw } = shown(stored, language, version);
    expect(Array.from(call.querySelectorAll('p')).map(item => item.textContent)).toEqual([lead]);
    expect(call.className).not.toMatch(/27ae60|e67e22|c0392b/);
    expect(details).toBeUndefined();
    expect(raw).toBeTruthy();
  });
});
