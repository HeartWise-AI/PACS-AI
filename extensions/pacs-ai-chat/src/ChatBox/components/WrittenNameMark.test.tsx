import React from 'react';
import { fireEvent, render } from '@testing-library/react';
import { MessageBubble } from './MessageBubble';
import type { ChatCitation } from '../types';

jest.mock('react-i18next', () => ({
  useTranslation: () => require('../testUtils/chatBoxTranslation').useTranslationMock(),
}));

const model = (index: number, modelName: string, modelVersion: string | null = null) =>
  ({ index, kind: 'model_result', modelName, modelVersion, title: modelName }) as ChatCitation;
const JEPA = model(1, 'DeepCORO-JEPA', '2.2.6');
const PANECHO = model(2, 'PanEcho', '1.3.3');
const COMBINED = model(1, 'Echo ensemble (PanEcho + EchoAlign)');
const PAPER: ChatCitation = {
  index: 3,
  kind: 'web_source',
  title: 'An invented trial',
  authors: ['Berg AB'],
  year: 2024,
  url: 'https://example.org/trial',
} as ChatCitation;

const bubble = (text: string, citations?: ChatCitation[]) => (
  <MessageBubble
    message={{
      id: 'answer',
      sender: 'assistant',
      text,
      timestamp: new Date('2026-12-27T12:00:00Z'),
      ...(citations ? { citations } : {}),
    }}
  />
);
const marks = (container: HTMLElement) => [
  ...container.querySelectorAll<HTMLButtonElement>('[data-cy="chat-citation-chip"]'),
];
const written = (container: HTMLElement) =>
  marks(container).map(
    mark =>
      mark.querySelector('[data-cy="chat-citation-written-name"]')?.textContent?.trim() ?? null
  );
/** The text of the answer, all of it: a name that is there twice shows. */
const answer = (container: HTMLElement) => {
  const own = container.querySelector('.markdown-content')?.cloneNode(true) as HTMLElement;
  return own.textContent?.trim();
};

const COMBINED_FR = 'Lecture combinée (PanEcho + EchoAlign)';

describe('the written name of a model is its mark', () => {
  it.each<[string, ChatCitation, string]>([
    ['(DeepCORO-JEPA [1])', JEPA, 'DeepCORO-JEPA'],
    ['DeepCORO-JEPA [1]: Severe stenosis of the LAD', JEPA, 'DeepCORO-JEPA'],
    ['DeepCORO-JEPA 2.2.6, run 1 of 7 [1]:', JEPA, 'DeepCORO-JEPA 2.2.6, run 1 of 7'],
    ['PanEcho report [2]: 34.3 %', PANECHO, 'PanEcho report'],
    ['(PanEcho + EchoAlign [1])', COMBINED, 'PanEcho + EchoAlign'],
    ['(PanEcho + EchoAlign [1])', model(1, 'PanEcho + EchoAlign'), 'PanEcho + EchoAlign'],
    ['DeepCORO-JEPA [1] : sténose sévère', JEPA, 'DeepCORO-JEPA'],
    ['DeepCORO-JEPA 2.2.6, exécution 1 de 7 [1] :', JEPA, 'DeepCORO-JEPA 2.2.6, exécution 1 de 7'],
    ['Rapport PanEcho [2] : 34,3 %', PANECHO, 'Rapport PanEcho'],
    [`(${COMBINED_FR} [1])`, COMBINED, COMBINED_FR],
    ['(Echo ensemble (PanEcho + EchoAlign) [1])', COMBINED, 'Echo ensemble (PanEcho + EchoAlign)'],
    ['Severe stenosis. See deepcoro-jepa [1].', JEPA, 'deepcoro-jepa'],
  ])('%s', (line, citation, name) => {
    const { container } = render(bubble(line, [citation]));
    expect(written(container)).toEqual([name]);
    // Nothing is dropped, moved or said twice.
    expect(answer(container)).toBe(line.replace(/\[(\d)\]/, '$1'));
    expect(marks(container)[0].getAttribute('aria-label')).toBe(`${name} ${citation.index}`);
    expect(marks(container)[0].dataset.citationKind).toBe('model_result');
    fireEvent.click(marks(container)[0]);
    expect(document.querySelector('[data-cy="chat-citation-popover"]')).not.toBeNull();
  });

  it.each([
    ['a list item', '- DeepCORO-JEPA [1]: severe', 'li'],
    ['bold with its number', '**DeepCORO-JEPA [1]**: severe', 'strong'],
    ['bold before its number', '**DeepCORO-JEPA** [1]: severe', 'strong'],
    ['bold with a version after it', '- **DeepCORO-JEPA** 2.2.6 [1]: severe', 'strong'],
    ['a table cell', '| Model | Value |\n| --- | --- |\n| DeepCORO-JEPA [1] | 70 |', 'td'],
  ])('in %s', (_, text, element) => {
    const { container } = render(bubble(text, [JEPA]));
    expect(written(container)[0]).toMatch(/^DeepCORO-JEPA( 2\.2\.6)?$/);
    expect(container.querySelector(element)?.textContent).toContain('DeepCORO-JEPA');
    expect(answer(container)?.match(/DeepCORO-JEPA/g)).toHaveLength(1);
  });

  it('keeps the text around a name that begins inside a bold text', () => {
    const { container } = render(bubble('**Read by DeepCORO-JEPA** [1]: severe', [JEPA]));
    expect(answer(container)).toBe('Read by DeepCORO-JEPA 1: severe');
    expect([...container.querySelectorAll('strong')].map(bold => bold.textContent)).toEqual([
      'Read by ',
      'DeepCORO-JEPA',
    ]);
  });

  it('marks two names of one line', () => {
    const { container } = render(
      bubble('LAD (DeepCORO-JEPA [1]) and LVEF, PanEcho report [2]: 34.3 %', [JEPA, PANECHO])
    );
    expect(written(container)).toEqual(['DeepCORO-JEPA', 'PanEcho report']);
    expect(answer(container)).toBe('LAD (DeepCORO-JEPA 1) and LVEF, PanEcho report 2: 34.3 %');
  });

  it('writes the name once before two reads of one model', () => {
    const { container } = render(
      bubble('DeepCORO-JEPA [1][2]: severe', [JEPA, { ...JEPA, index: 2 }])
    );
    expect(answer(container)).toBe('DeepCORO-JEPA 12: severe');
  });

  it('draws a line whose number has not arrived yet, then its mark', () => {
    const { container, rerender } = render(bubble('- DeepCORO-JEPA 2.2.6, run 1', [JEPA]));
    expect(answer(container)).toBe('DeepCORO-JEPA 2.2.6, run 1');
    for (const text of [
      '- DeepCORO-JEPA 2.2.6, run 1 of 7 [',
      '- DeepCORO-JEPA 2.2.6, run 1 of 7 [1',
    ]) {
      rerender(bubble(text, [JEPA]));
      expect(marks(container)).toHaveLength(0);
    }
    rerender(bubble('- DeepCORO-JEPA 2.2.6, run 1 of 7 [1]', [JEPA]));
    expect(written(container)).toEqual(['DeepCORO-JEPA 2.2.6, run 1 of 7']);
  });

  it('writes the name of a card title once', () => {
    const { container } = render(
      bubble('**Summary**\nText.\n\n**DeepCORO-JEPA [1]**\nSevere.', [JEPA])
    );
    const card = container.querySelector('.chat-section-card');
    expect(card?.textContent?.match(/DeepCORO-JEPA/g)).toHaveLength(1);
  });
});

describe('a mark keeps its own name', () => {
  it('beside a card title that names a longer model', () => {
    const { container } = render(
      bubble('**Summary**\nText.\n\n**DeepCORO-JEPA [1]**\nSevere.', [model(1, 'DeepCORO')])
    );
    expect(container.querySelector('[data-cy="chat-citation-name"]')?.textContent).toBe(
      'DeepCORO '
    );
  });

  it.each<[string, string, ChatCitation[], string]>([
    ['no name before it', 'Severe stenosis [1]', [JEPA], 'Severe stenosis DeepCORO-JEPA 1'],
    ['a paper', 'As shown (Berg 2024 [3])', [PAPER], 'As shown (Berg 2024 Berg 2024 3)'],
    [
      'a name in the sentence before',
      'DeepCORO-JEPA ran. Severe stenosis [1]',
      [JEPA],
      'DeepCORO-JEPA ran. Severe stenosis DeepCORO-JEPA 1',
    ],
    [
      'a name on the line before',
      'DeepCORO-JEPA\nSevere stenosis [1]',
      [JEPA],
      'DeepCORO-JEPA\nSevere stenosis DeepCORO-JEPA 1',
    ],
    [
      'the name of a longer model',
      'DeepCORO-JEPA [1]',
      [model(1, 'DeepCORO')],
      'DeepCORO-JEPA DeepCORO 1',
    ],
    [
      'the name of another model between',
      'PanEcho after DeepCORO-JEPA [2]',
      [JEPA, PANECHO],
      'PanEcho after DeepCORO-JEPA PanEcho 2',
    ],
  ])('%s', (_, text, citations, shown) => {
    const { container } = render(bubble(text, citations));
    expect(written(container)).toEqual([null]);
    expect(answer(container)).toBe(shown);
  });
});
