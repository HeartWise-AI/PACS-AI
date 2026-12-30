import React from 'react';
import { act, createEvent, fireEvent, render, within } from '@testing-library/react';
import { MessageBubble } from './MessageBubble';
import { MessageList } from './MessageList';
import { ChatCitationHostContext, type ChatCitationHost } from '../citations/ChatCitationHost';
import { setTestLocale } from '../testUtils/chatBoxTranslation';
import type { ChatCitation, Message } from '../types';
import { toCitations } from '../utils/citations';

jest.mock('react-i18next', () => ({
  useTranslation: () => require('../testUtils/chatBoxTranslation').useTranslationMock(),
}));

const MODEL = {
  index: 1,
  kind: 'model_result',
  modelName: 'DeepCORO-JEPA',
  modelVersion: '2.1.0',
  completedAt: '2026-11-13 09:00:00',
  studyDate: '20261112',
};
const PAPER = {
  index: 2,
  kind: 'web_source',
  title: 'An invented trial of invented stents',
  authors: ['Berg AB', 'Doe C', 'Roe D', 'Poe E'],
  publisher: 'Invented Heart Journal',
  year: null,
  publishedDate: '02/23/2013',
  doi: '10.1000/invented.2',
  pmid: '12345678',
  docType: 'meta-analysis',
  excerpt: 'Invented <b>text</b> of the paper.',
  verification: 'read',
  url: 'https://example.org/trial',
};

const message = (text: string, citations: unknown[]): Message => ({
  id: 'answer',
  sender: 'assistant',
  text,
  timestamp: new Date('2026-11-13T12:00:00Z'),
  citations: toCitations(citations) as ChatCitation[],
});
const show = (text: string, citations: unknown[], host: ChatCitationHost | null = null) =>
  render(
    <ChatCitationHostContext.Provider value={host}>
      <textarea data-testid="typing" />
      <MessageBubble message={message(text, citations)} />
    </ChatCitationHostContext.Provider>
  );
const all = (selector: string, root: ParentNode = document) => [
  ...root.querySelectorAll<HTMLElement>(`[data-cy="${selector}"]`),
];
const chip = (idx = 0) => all('chat-citation-chip')[idx];
const cards = () => all('chat-citation-popover');
const entries = () => all('chat-reference');
const wait = (ms: number) => act(() => void jest.advanceTimersByTime(ms));

beforeEach(() => jest.useFakeTimers());
afterEach(() => {
  jest.useRealTimers();
  setTestLocale('en-US');
});

describe('the mark of a citation', () => {
  it('shows the short name of its source and its number', () => {
    show('A [1] and B [2].', [MODEL, PAPER]);
    expect(all('chat-citation-chip').map(mark => mark.textContent)).toEqual([
      'DeepCORO-JEPA 1',
      'Berg 2013 2',
    ]);
    expect(chip().getAttribute('aria-label')).toBe('Source 1: DeepCORO-JEPA 2.1.0');
  });

  it('opens its card after 250 ms and closes it 200 ms after the pointer left', () => {
    show('B [2].', [PAPER]);
    fireEvent.pointerEnter(chip());
    wait(249);
    expect(cards()).toHaveLength(0);
    wait(1);
    expect(cards()).toHaveLength(1);
    expect(chip().getAttribute('aria-expanded')).toBe('true');

    fireEvent.pointerLeave(chip());
    wait(199);
    expect(cards()).toHaveLength(1);
    // The pointer reached the card in time.
    fireEvent.pointerEnter(cards()[0]);
    wait(1000);
    expect(cards()).toHaveLength(1);
    fireEvent.pointerLeave(cards()[0]);
    wait(199);
    expect(cards()).toHaveLength(1);
    wait(1);
    expect(cards()).toHaveLength(0);
    expect(chip().getAttribute('aria-expanded')).toBe('false');
  });

  it('opens nothing when the pointer only passes', () => {
    show('B [2].', [PAPER]);
    fireEvent.pointerEnter(chip());
    wait(100);
    fireEvent.pointerLeave(chip());
    wait(1000);
    expect(cards()).toHaveLength(0);
  });

  it('leaves the focus where someone is typing, also when Escape closes the card', () => {
    const { getByTestId } = show('B [2].', [PAPER]);
    getByTestId('typing').focus();
    fireEvent.pointerEnter(chip());
    wait(250);
    expect(cards()).toHaveLength(1);
    expect(document.activeElement).toBe(getByTestId('typing'));
    fireEvent.keyDown(getByTestId('typing'), { key: 'Escape' });
    expect(cards()).toHaveLength(0);
    expect(document.activeElement).toBe(getByTestId('typing'));
  });

  it('moves the focus nowhere when nothing had it', () => {
    show('B [2].', [PAPER]);
    fireEvent.pointerEnter(chip());
    wait(250);
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(cards()).toHaveLength(0);
    expect(document.activeElement).toBe(document.body);
  });

  it('keeps the card open after a click, until Escape gives the focus back', () => {
    show('B [2].', [PAPER]);
    fireEvent.pointerEnter(chip());
    wait(250);
    fireEvent.click(chip());
    expect(document.activeElement).toBe(cards()[0]);
    fireEvent.pointerLeave(chip());
    wait(1000);
    expect(cards()).toHaveLength(1);
    fireEvent.keyDown(cards()[0], { key: 'Escape' });
    expect(cards()).toHaveLength(0);
    expect(document.activeElement).toBe(chip());
  });

  it('keeps the card open after a press in it', () => {
    show('B [2].', [PAPER]);
    fireEvent.pointerEnter(chip());
    wait(250);
    fireEvent.mouseDown(cards()[0]);
    fireEvent.pointerLeave(cards()[0]);
    wait(1000);
    expect(cards()).toHaveLength(1);
  });

  it('toggles with a tap, which is no hover', () => {
    show('B [2].', [PAPER]);
    const enter = createEvent.pointerEnter(chip());
    const over = createEvent.pointerOver(chip());
    for (const event of [enter, over]) {
      Object.defineProperty(event, 'pointerType', { value: 'touch' });
    }
    fireEvent(chip(), over);
    fireEvent(chip(), enter);
    wait(1000);
    expect(cards()).toHaveLength(0);
    fireEvent.click(chip());
    expect(cards()).toHaveLength(1);
    fireEvent.click(chip());
    wait(1000);
    expect(cards()).toHaveLength(0);
  });

  it('has one card at a time, and a passing pointer does not replace one kept open', () => {
    show('A [1] and B [2].', [MODEL, PAPER]);
    fireEvent.click(chip(0));
    fireEvent.pointerEnter(chip(1));
    wait(1000);
    expect(cards().map(card => card.getAttribute('aria-label'))).toEqual([
      'Source 1: DeepCORO-JEPA 2.1.0',
    ]);
    // With the keyboard: no press outside the first card.
    fireEvent.click(chip(1));
    expect(cards().map(card => card.getAttribute('aria-label'))).toEqual([
      'Source 2: An invented trial of invented stents',
    ]);
  });

  it('leaves no timer behind when the answer goes away', () => {
    const { unmount } = show('B [2].', [PAPER]);
    fireEvent.pointerEnter(chip());
    unmount();
    expect(jest.getTimerCount()).toBe(0);
  });

  it('asks the viewer to load its results after a click, not for a hover or for the list', () => {
    const onModelResultShown = jest.fn();
    show('A [1].', [MODEL], { resolveModelResult: () => ({ open: null }), onModelResultShown });
    fireEvent.pointerEnter(chip());
    wait(250);
    expect(cards()).toHaveLength(1);
    expect(onModelResultShown).not.toHaveBeenCalled();
    fireEvent.click(chip());
    expect(onModelResultShown).toHaveBeenCalledTimes(1);
  });
});

describe('the card of a paper', () => {
  const card = (more: object = {}) => {
    show('B [2].', [{ ...PAPER, ...more }]);
    fireEvent.click(chip());
    return cards()[0];
  };

  it('says what the paper is, as text, with its links', () => {
    const open = card();
    for (const text of [
      'Published source · Meta-analysis',
      'An invented trial of invented stents',
      'Berg AB, Doe C, et al.',
      'Invented Heart Journal, 2013',
      'Invented <b>text</b> of the paper.',
    ]) {
      expect(open.textContent).toContain(text);
    }
    expect(open.querySelector('b')).toBeNull();
    expect(all('chat-citation-check', open)).toHaveLength(0);
    const links = [...open.querySelectorAll('a')];
    expect(links.map(link => [link.textContent, link.getAttribute('href')])).toEqual([
      ['PubMed ↗', 'https://pubmed.ncbi.nlm.nih.gov/12345678/'],
      ['DOI 10.1000/invented.2 ↗', 'https://doi.org/10.1000/invented.2'],
      ['example.org ↗', 'https://example.org/trial'],
    ]);
    for (const link of links) {
      expect(link.getAttribute('target')).toBe('_blank');
      expect(link.getAttribute('rel')).toBe('noopener noreferrer');
    }
  });

  it('marks a source that was not retrieved, in the card and in the list', () => {
    card({ verification: 'not_retrieved' });
    expect(all('chat-citation-check').map(mark => mark.textContent)).toEqual([
      expect.stringMatching(/^⚠ Check this source/),
      expect.stringMatching(/^⚠ Check this source/),
    ]);
  });

  it.each(['read', 'listed'])('carries "%s" as an attribute only', verification => {
    expect(card({ verification }).dataset.verification).toBe(verification);
    expect(entries()[0].dataset.verification).toBe(verification);
    expect(all('chat-citation-check')).toHaveLength(0);
  });

  it('links nothing unsafe', () => {
    card({ pmid: '1;2', doi: 'x', url: 'https://user:secret@example.org/' });
    expect(document.querySelectorAll('a')).toHaveLength(0);
    expect(document.body.textContent).not.toContain('secret');
  });

  it('is shown for a source with a number only', () => {
    show('B [2].', [{ index: 2, kind: 'web_source' }]);
    fireEvent.click(chip());
    expect(chip().textContent).toBe('2');
    expect(cards()[0].getAttribute('aria-label')).toBe('Source 2');
    expect(entries()[0].textContent).toBe('2Published source');
  });
});

describe('the list of references', () => {
  const papers = (count: number) =>
    Array.from({ length: count }, (_, idx) => ({
      index: idx + 1,
      kind: 'web_source',
      title: `Invented paper ${idx + 1}`,
    }));

  it('is a named list with the numbers of the text, also of what the text does not cite', () => {
    const { getByRole } = show('B [7].', [{ ...PAPER, index: 7 }, MODEL]);
    const list = getByRole('list', { name: 'References' });
    expect(list.tagName).toBe('OL');
    expect(entries().map(entry => entry.getAttribute('value'))).toEqual(['1', '7']);
    expect(all('chat-reference-number').map(mark => mark.textContent)).toEqual(['1', '7']);
    expect(entries()[0].textContent).toContain('DeepCORO-JEPAv2.1.0');
    expect(entries()[0].textContent).toContain('Exam 2026-11-12 · Completed 2026-11-13 09:00');
    expect(entries()[1].textContent).toContain('Berg AB, Doe C, et al.');
    // Each link says of which source it is.
    expect(
      within(entries()[1]).getByRole('link', { name: /PubMed.*An invented trial/ })
    ).toBeTruthy();
  });

  it('opens the card of an entry from its number', () => {
    show('Text.', [PAPER]);
    fireEvent.click(all('chat-reference-number')[0]);
    expect(cards()[0].textContent).toContain('Invented <b>text</b> of the paper.');
  });

  it('opens a model result through the viewer', () => {
    const open = jest.fn();
    show('A [1].', [MODEL], { resolveModelResult: () => ({ open }) });
    fireEvent.click(
      within(entries()[0]).getByRole('button', { name: 'Open result DeepCORO-JEPA v2.1.0' })
    );
    expect(open).toHaveBeenCalledTimes(1);
    expect(cards()).toHaveLength(0);
  });

  it('asks for a result the viewer does not hold, and says that it is not there', () => {
    const onModelResultShown = jest.fn();
    show('A [1].', [MODEL], { resolveModelResult: () => ({ open: null }), onModelResultShown });
    expect(onModelResultShown).not.toHaveBeenCalled();
    fireEvent.click(all('chat-reference-open-result')[0]);
    expect(onModelResultShown).toHaveBeenCalledTimes(1);
    expect(all('chat-citation-open-result', cards()[0])[0].title).toBe(
      'This result is not available in the viewer'
    );
  });

  it('shows 15 in full, and the first ten of 16 until all are asked for', () => {
    const { unmount } = show('Text.', papers(15));
    expect(entries()).toHaveLength(15);
    expect(all('chat-references-toggle')).toHaveLength(0);
    unmount();

    show('Text.', papers(16));
    expect(entries()).toHaveLength(10);
    const [toggle] = all('chat-references-toggle');
    expect(toggle.textContent).toBe('Show all 16 references');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(toggle);
    expect(entries()).toHaveLength(16);
    expect(toggle.textContent).toBe('Show fewer references');
    fireEvent.click(toggle);
    expect(entries()).toHaveLength(10);
  });

  it.each([
    ['a question', { sender: 'user' as const }],
    ['an answer being written', { isThinking: true }],
    ['a stopped answer', { stopped: true }],
    ['an answer without sources', { citations: undefined }],
  ])('is not under %s', (_, more) => {
    render(<MessageBubble message={{ ...message('A [1].', [MODEL]), ...more }} />);
    expect(all('chat-references')).toHaveLength(0);
  });

  it('is in French, as is the card', () => {
    setTestLocale('fr');
    show('Texte [2].', [
      MODEL,
      { ...PAPER, verification: 'not_retrieved' },
      ...papers(20).slice(2),
    ]);
    expect(all('chat-references-title')[0].textContent).toBe('Références');
    expect(all('chat-references-toggle')[0].textContent).toBe('Afficher les 20 références');
    expect(entries()[0].textContent).toContain('Examen du 2026-11-12 · Terminé le 2026-11-13');
    expect(entries()[0].textContent).toContain("n'est pas disponible dans la visionneuse");
    fireEvent.click(chip());
    expect(cards()[0].textContent).toContain('Source publiée · Méta-analyse');
    const [mark] = all('chat-citation-check', cards()[0]);
    expect(mark.textContent).toContain('⚠ Source à vérifier');
    expect(mark.textContent).toContain('récupérée : vérifiez-la');
  });
});

describe('the place of the reader', () => {
  const scrollIntoView = jest.fn();
  const original = Element.prototype.scrollIntoView;
  beforeEach(() => {
    scrollIntoView.mockReset();
    Element.prototype.scrollIntoView = function scroll(this: Element, options) {
      scrollIntoView(this.getAttribute('data-cy'), options);
    };
  });
  afterEach(() => {
    Element.prototype.scrollIntoView = original;
    jest.restoreAllMocks();
  });
  const list = (messages: Message[]) => (
    <MessageList
      messages={messages}
      isLoading={false}
      errorDetails=""
      onRetry={jest.fn()}
      messageFeedback={{}}
      onFeedback={jest.fn()}
    />
  );

  it('is kept when the citations of an answer arrive after its text', () => {
    const answer = message('A [1].', [MODEL]);
    const { rerender } = render(list([{ ...answer, citations: undefined }]));
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
    rerender(list([answer]));
    expect(entries()).toHaveLength(1);
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
    rerender(list([answer, { ...answer, id: 'next' }]));
    expect(scrollIntoView).toHaveBeenCalledTimes(2);
  });

  it('is at the end of the answer when its list is long', () => {
    jest.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(400);
    jest.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(600);
    render(list([message('A [1].', [MODEL])]));
    expect(scrollIntoView).toHaveBeenLastCalledWith('chat-references-title', {
      behavior: 'smooth',
      block: 'end',
    });
  });
});

describe('a result read on part of an exam', () => {
  const PARTIAL = { kind: 'partial', seriesRead: 6, seriesAnnounced: 14, reason: 'viewer' };
  const RESULT = { ...MODEL, studyInstanceUID: '2.25.1', studyServiceJobId: 'job-1' };
  const viewer = (over = {}): ChatCitationHost => ({
    resolveModelResult: () => ({ open: jest.fn(), loadRawResult: null, ...over }),
  });
  const RAW = {
    examCoverage: {
      schema: 'pacs-ai-exam-coverage-v1',
      kind: 'partial',
      seriesRead: 6,
      seriesAnnounced: 14,
    },
  };

  it.each([
    [
      'fr',
      'Provisoire',
      'Provisoire — examen en cours de réception (6 séries sur 14)',
      'Résultat brut',
    ],
    ['en-US', 'Provisional', 'Provisional — exam still arriving (6 of 14 series)', 'Raw result'],
  ])('is marked on every line and card that names it (%s)', async (locale, word, text, rawName) => {
    setTestLocale(locale);
    const loadRawResult = jest.fn().mockResolvedValue({ result: RAW });
    show(
      '- DeepCORO-JEPA 2.1.0: LAD 80%.',
      [RESULT],
      viewer({ examCoverage: PARTIAL, loadRawResult })
    );
    expect(all('chat-citation-provisional', entries()[0]).map(mark => mark.textContent)).toEqual([
      text,
    ]);

    // Beside the date of the run, in the answer.
    expect(all('chat-run-provisional').map(mark => mark.textContent)).toEqual([` ${word}`]);

    fireEvent.click(chip());
    expect(all('chat-citation-provisional', cards()[0])[0].textContent).toBe(text);
    await act(async () => {
      fireEvent.click(within(cards()[0]).getByText(rawName));
    });
    expect(all('chat-citation-raw-provisional', cards()[0])[0].textContent).toBe(text);
  });

  it('is marked by what the chat kept, when the viewer does not list the run any more', () => {
    show('LAD 80% [1]', [{ ...RESULT, examCoverage: PARTIAL }]);
    expect(all('chat-citation-provisional', entries()[0])).toHaveLength(1);
  });

  it.each([
    ['the stored result', { result: RAW }],
    ['api-pacs beside it', { result: { lad: 80 }, examCoverage: PARTIAL }],
  ])('is marked over its raw result by %s alone', async (_by, loaded) => {
    show('LAD 80% [1]', [RESULT], viewer({ loadRawResult: jest.fn().mockResolvedValue(loaded) }));
    fireEvent.click(chip());
    expect(all('chat-citation-provisional')).toHaveLength(0);
    await act(async () => {
      fireEvent.click(within(cards()[0]).getByText('Raw result'));
    });
    expect(all('chat-citation-raw-provisional')[0].textContent).toBe(
      'Provisional — exam still arriving (6 of 14 series)'
    );
  });

  it('a result of the whole exam, or without the rule, is not marked', () => {
    show(
      'A [1] and B [2].',
      [RESULT, { ...RESULT, index: 2, examCoverage: { ...PARTIAL, kind: 'whole' } }],
      viewer()
    );
    expect(all('chat-citation-provisional')).toHaveLength(0);
    expect(all('chat-run-provisional')).toHaveLength(0);
  });
});
