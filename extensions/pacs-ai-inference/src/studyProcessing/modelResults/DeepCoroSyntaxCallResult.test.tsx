import React from 'react';
import { render } from '@testing-library/react';
import mockEnglish from '@pacs-ai/extension-core/src/locales/en-US/StudyList.json';
import mockFrench from '@pacs-ai/extension-core/src/locales/fr/StudyList.json';
import { DeepCoroSyntaxCallResult } from './DeepCoroSyntaxCallResult';
import { readDeepCoroSyntaxCall } from './deepCoroSyntaxContract';
import {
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

function shown(result: unknown, language: string) {
  mockI18n.language = language;
  const reading = readDeepCoroSyntaxCall(result);
  const { getByTestId, queryByTestId } = render(
    <DeepCoroSyntaxCallResult
      reading={reading!}
      result={result}
    />
  );
  return {
    call: getByTestId('deepcoro-syntax-call'),
    details: queryByTestId('deepcoro-syntax-call-method')?.textContent,
    raw: getByTestId('deepcoro-syntax-call-raw').textContent,
  };
}

// The sentence of the model, so the card and the model's own page say the same.
const sentence = (text: string) => /<strong>(.*)<\/strong>/.exec(text)?.[1];

describe('DeepCoroSyntaxCallResult', () => {
  test.each(Object.entries(storedDeepCoroSyntaxV620))(
    'gives the class first, then the score, as the model writes them (sum %s)',
    (_sum, stored) => {
      for (const [language, text] of [
        ['fr', stored.modelRecommendations.fr],
        ['en-US', stored.modelRecommendations.en],
      ]) {
        const { call, details } = shown(stored, language);
        const lines = Array.from(call.querySelectorAll('p')).map(item => item.textContent);
        const advice = lines.pop();
        expect(lines.join('. ') + '.').toBe(sentence(text));
        expect(text).toBe(`<strong>${sentence(text)}</strong> ${advice}`);
        expect(call.textContent).not.toMatch(/16[.,]18|26[.,]38|<.?strong>/);
        expect(details).not.toMatch(/16[.,]18|26[.,]38/);
        document.body.innerHTML = '';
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
      "Le score est mis à l'échelle pour que les seuils de dépistage du modèle tombent à 23 et à 33. Somme du modèle : 20,0."
    );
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
    [
      'fr',
      'Score SYNTAX de 23 ou plus (signalé par le modèle, à vérifier)',
      'Score estimé : au moins 23 (estimation du modèle 22,9)',
    ],
    [
      'en-US',
      'SYNTAX score 23 or more (flagged by the model, to verify)',
      "Estimated score: at least 23 (model's estimate 22.9)",
    ],
  ])('an earlier result flagged under 23 leads with the class (%s)', (language, lead, estimate) => {
    const { call, raw } = shown(storedDeepCoroSyntaxV604(22.9, 'Low (1-22)', 1), language);
    const lines = Array.from(call.querySelectorAll('p')).map(item => item.textContent);
    expect(lines.slice(0, 2)).toEqual([lead, estimate]);
    expect(call.textContent).not.toMatch(/Low|[Ff]aible/);
    // The raw data stays as stored.
    expect(raw).toContain('Low (1-22)');
  });
});
