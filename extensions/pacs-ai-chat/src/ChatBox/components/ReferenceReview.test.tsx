import React from 'react';
import { act, fireEvent, render } from '@testing-library/react';
import { MessageBubble } from './MessageBubble';
import { MessageList } from './MessageList';
import { ReferenceList } from './ReferenceList';
import { ChatCitationHostContext, type ChatCitationHost } from '../citations/ChatCitationHost';
import { setTestLocale } from '../testUtils/chatBoxTranslation';
import type { ChatActivity, ChatCitation, Message } from '../types';
import { toCitations } from '../utils/citations';
import { mergeSources } from '../utils/listedSources';

jest.mock('react-i18next', () => ({
  useTranslation: () => require('../testUtils/chatBoxTranslation').useTranslationMock(),
}));

const web = (index: number, title: string, url: string, more: object = {}) => ({
  index,
  kind: 'web_source',
  title,
  url,
  ...more,
});
const model = (index: number, more: object = {}) => ({
  index,
  kind: 'model_result',
  modelName: 'DeepCORO-JEPA',
  modelVersion: '2.1.0',
  ...more,
});
const answer = (text: string, citations: unknown[], more: Partial<Message> = {}): Message => ({
  id: 'answer',
  sender: 'assistant',
  text,
  timestamp: new Date('2026-11-13T12:00:00Z'),
  citations: toCitations(citations) as ChatCitation[],
  ...more,
});
const show = (text: string, citations: unknown[], host: ChatCitationHost | null = null) =>
  render(
    <ChatCitationHostContext.Provider value={host}>
      <MessageBubble message={answer(text, citations)} />
    </ChatCitationHostContext.Provider>
  );
const all = (name: string, root: ParentNode = document) => [
  ...root.querySelectorAll<HTMLElement>(`[data-cy="${name}"]`),
];
const texts = (name: string) => all(name).map(el => el.textContent?.replace(/\s+/g, ' ').trim());
const hrefs = () => [...document.querySelectorAll('a')].map(link => link.getAttribute('href'));

afterEach(() => {
  setTestLocale('en-US');
  jest.restoreAllMocks();
});

describe('an address with a user or a password', () => {
  it.each([
    ['a note', 'See [5].\n\n**Sources**\n5. [Full guideline](https://user:secret@example.org/g)'],
    [
      'a remark',
      'See [5].\n\n**Sources**\n5. [ESC](https://example.org/esc)\nMore: [all](https://user:secret@example.org/)',
    ],
    ['the answer', 'See [Source](//user:secret@example.org/) [5].'],
    ['the answer, with a user only', 'See [Source](https://user@example.org/) [5].'],
  ])('is no link in %s', (_, text) => {
    show(text, [web(5, 'ESC Guidelines', 'https://example.org/esc')]);
    expect(hrefs()).toEqual(['https://example.org/esc']);
  });
});

describe('the sources an answer lists itself', () => {
  it('keeps an uncited source when a card replaces the text', () => {
    show(
      '**Summary**\n- Procedure [1]\n\n**Sources**\n1. [One](https://example.org/1)\n2. [Uncited guideline](https://example.org/2)\n\n```cardio-card\n{"type":"management","summary":["Procedure [1]"]}\n```',
      [web(1, 'One', 'https://example.org/1')]
    );
    expect(all('chat-recommendation-card')).toHaveLength(1);
    expect(hrefs()).toContain('https://example.org/2');
    expect(texts('chat-other-source')).toEqual(['2. Uncited guideline']);
  });

  it('keeps a link to a page of the viewer', () => {
    show('A [5].\n\n**Sources**\n5. [ESC Guideline](/viewer?StudyInstanceUIDs=1.2.3)', [
      web(5, 'ESC Guideline', 'https://example.org/esc'),
    ]);
    expect(hrefs()).toContain('/viewer?StudyInstanceUIDs=1.2.3');
  });

  it.each([
    ['after an empty line', '\n'],
    ['right under it', ''],
  ])('leaves the numbered steps after the list in the answer (%s)', (_, gap) => {
    const { container } = show(
      `**Sources**\n5. [ESC](https://example.org/g)\n${gap}1. Perform FFR before PCI.\n2. Start DAPT for 12 months.`,
      [model(1), web(5, 'ESC', 'https://example.org/g')]
    );
    expect(
      [...container.querySelectorAll('.markdown-content li')].map(item => item.textContent)
    ).toEqual(['Perform FFR before PCI.', 'Start DAPT for 12 months.']);
    expect(all('chat-reference-note')).toHaveLength(0);
    expect(all('chat-other-source')).toHaveLength(0);
  });

  it('leaves steps whose numbers go on after those of the sources', () => {
    show(
      '**Sources**\n1. [ESC](https://example.org/g)\n\n2. Start DAPT.\n\n3. Stop at 12 months.',
      [web(1, 'ESC', 'https://example.org/g'), model(2)]
    );
    expect(all('chat-reference-note')).toHaveLength(0);
    expect(document.querySelector('.markdown-content')?.textContent).toContain('Start DAPT.');
  });

  it('leaves what follows the list under another heading or as bullets', () => {
    show(
      '**Sources**\n5. [ESC](https://example.org/g)\n**Plan**\n- Start DAPT\n\n**Sources**\n5. [ESC](https://example.org/g)\n- Stop at 12 months',
      [web(5, 'ESC', 'https://example.org/g')]
    );
    expect(all('chat-references-remark')).toHaveLength(0);
    const prose = document.querySelector('.markdown-content')?.textContent;
    expect(prose).toContain('Plan');
    expect(prose).toContain('Start DAPT');
    expect(prose).toContain('Stop at 12 months');
  });

  it('leaves steps that name a cited model', () => {
    const { container } = show(
      '**Sources**\n5. [ESC](https://example.org/g)\n\n1. Confirm DeepCORO-JEPA findings before PCI.\n2. Start DAPT.',
      [model(1, { modelVersion: null }), web(5, 'ESC', 'https://example.org/g')]
    );
    expect(container.querySelectorAll('.markdown-content li')).toHaveLength(2);
    expect(all('chat-reference-note')).toHaveLength(0);
    expect(all('chat-other-source')).toHaveLength(0);
  });

  it('leaves the card that follows the list without an empty line', () => {
    show(
      '**Sources**\n1. [One](https://example.org/1)\n```cardio-card\n{"type":"management","summary":["Procedure [1]"]}\n```',
      [web(1, 'One', 'https://example.org/1')]
    );
    expect(all('chat-recommendation-card')).toHaveLength(1);
    expect(all('chat-references-remark')).toHaveLength(0);
  });

  it.each([
    '**Sources of embolism**\n1. Left atrium\n2. Foramen ovale',
    '## Sources of bleeding [1]\n1. Access site\n2. Ulcer',
  ])('leaves a clinical list alone: %j', list => {
    const { container } = show(list, [model(1), model(2, { modelName: 'PanEcho' })]);
    expect(container.querySelectorAll('.markdown-content li')).toHaveLength(2);
    expect(all('chat-reference-note')).toHaveLength(0);
  });

  it('gives every source the number it has in the text', () => {
    show(
      'Evidence [5], [6], [10].\n\n## Sources\n5. [G](https://example.org/g)\n6. [A](https://example.org/a)\n10. [B](https://example.org/b)',
      [web(5, 'G', 'https://example.org/g')]
    );
    expect(all('chat-reference').map(entry => entry.getAttribute('value'))).toEqual(['5']);
    expect(texts('chat-other-source')).toEqual(['6. A', '10. B']);
    expect(document.querySelector('ol[start]')).toBeNull();
  });

  it('does not cut a word that begins as the name of the source', () => {
    show('A [5].\n\n**Sources**\n5. Trials of stents', [web(5, 'Trial', 'https://example.org/t')]);
    expect(texts('chat-reference-note')).toEqual(['Trials of stents']);
  });

  it('says in French what the other sources are', () => {
    setTestLocale('fr');
    show('A [5].\n\n**Sources**\n5. [G](https://example.org/g)\n6. [A](https://example.org/a)', [
      web(5, 'G', 'https://example.org/g'),
    ]);
    expect(texts('chat-other-sources-title')).toEqual(['Autres sources écrites dans la réponse']);
  });
});

describe('a heading of sources with nothing left under it', () => {
  const LIST = '**Sources**\n5. [G](https://example.org/g)';
  const left = (text: string) =>
    mergeSources(text, toCitations([web(5, 'G', 'https://example.org/g')]) as ChatCitation[])
      .text.split('\n')
      .filter(Boolean);

  it.each([
    '## Sources',
    '###### Références',
    '# References :',
    '**Sources**',
    '**Sources :**',
    '**Références**:',
    '### **Sources**',
    '__References__',
  ])('is removed: %s', heading => {
    expect(left(`A [5].\n\n${heading}\n\n${LIST}\n\nThe end.`)).toEqual(['A [5].', 'The end.']);
    expect(left(`A [5].\n\n${heading}\n\n# Plan\nB.\n\n${LIST}`)).toEqual([
      'A [5].',
      '# Plan',
      'B.',
    ]);
    expect(left(`A [5].\n\n${heading}\n`)).toEqual(['A [5].']);
  });

  it('is removed before a card, and under another one', () => {
    const card = ['```cardio-card', '{}', '```'];
    expect(left(`A.\n**Sources**\n\n${card.join('\n')}`)).toEqual(['A.', ...card]);
    expect(left('A.\n## Sources\n### References\n')).toEqual(['A.']);
  });

  it.each([
    '**Sources**\nThe registry of the hospital.',
    '**Références**\n- Un registre',
    '## Sources\n### Guidelines\n- One',
    '## Sources\n**Guidelines**\n- One',
    '**Sources of embolism**',
    '**Plan**',
    '```\n# Sources\n```',
  ])('stays otherwise: %j', text => {
    expect(left(text)).toEqual(text.split('\n'));
  });

  it('is found in a long answer without delay', () => {
    const start = Date.now();
    left(`**${' Sources'.repeat(20000)}\n${'**Sources**\n\n'.repeat(5000)}`);
    expect(Date.now() - start).toBeLessThan(2000);
  });
});

describe('the excerpt in the card', () => {
  const excerptOf = (excerpt: string) => {
    show('A [5].', [web(5, 'Invented paper', 'https://example.org/p', { excerpt })]);
    fireEvent.click(all('chat-citation-chip')[0]);
    expect(all('chat-citation-popover')).toHaveLength(1);
    return texts('chat-citation-excerpt');
  };

  it('is not shown when it repeats the title', () => {
    expect(excerptOf('INVENTED  paper')).toEqual([]);
  });

  it('says that it goes on', () => {
    expect(excerptOf('Stents were compared with')).toEqual(['Stents were compared with…']);
  });
});

describe('the place of the card', () => {
  const PAPER = web(5, 'Invented paper', 'https://example.org/p', { excerpt: 'Invented.' });
  // The chat in a window of 360 x 640: its messages end above the input, at 556.
  function open(anchor: { top: number; left?: number }, height: number, area = [90, 548]) {
    Object.assign(window, { innerWidth: 360, innerHeight: 640 });
    const rect = (top: number, bottom: number, left: number, right: number) =>
      ({ top, bottom, left, right, width: right - left, height: bottom - top }) as DOMRect;
    jest.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function box(
      this: Element
    ) {
      return this.getAttribute('data-cy') === 'chat-messages'
        ? rect(area[0], area[1], 8, 328)
        : rect(anchor.top, anchor.top + 16, anchor.left ?? 200, (anchor.left ?? 200) + 40);
    });
    jest.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(height);
    render(
      <MessageList
        messages={[answer('A [5].', [PAPER])]}
        isLoading={false}
        errorDetails=""
        onRetry={jest.fn()}
        messageFeedback={{}}
        onFeedback={jest.fn()}
      />
    );
    fireEvent.click(all('chat-citation-chip')[0]);
    const { style } = all('chat-citation-popover')[0];
    const px = (value: string) => (value ? parseFloat(value) : null);
    const max = px(style.maxHeight) as number;
    const shown = Math.min(height, max);
    const top = px(style.top) ?? 640 - (px(style.bottom) as number) - shown;
    return { top, bottom: top + shown, max, left: px(style.left)!, width: px(style.width)! };
  }
  const size = { innerWidth: window.innerWidth, innerHeight: window.innerHeight };
  const scroll = Element.prototype.scrollIntoView;
  beforeEach(() => {
    Element.prototype.scrollIntoView = jest.fn();
  });
  afterEach(() => {
    Object.assign(window, size);
    Element.prototype.scrollIntoView = scroll;
  });

  it('goes above its mark when it would cover the input', () => {
    const card = open({ top: 470 }, 130);
    expect(card.bottom).toBeLessThanOrEqual(470);
    expect(card.bottom - card.top).toBe(130);
  });

  it.each([110, 200, 340, 500])(
    'scrolls in itself when it is taller than the room (mark at %d)',
    top => {
      const card = open({ top }, 450);
      expect(card.top).toBeGreaterThanOrEqual(90);
      expect(card.bottom).toBeLessThanOrEqual(548);
      expect(card.max).toBeGreaterThan(150);
      expect(all('chat-citation-popover')[0].className).toContain('overflow-y-auto');
    }
  );

  it('stays between the sides of the messages', () => {
    const card = open({ top: 100, left: 300 }, 130);
    expect(card.left).toBeGreaterThanOrEqual(8);
    expect(card.left + card.width).toBeLessThanOrEqual(328);
  });

  it('stays in the window when the chat is partly out of it', () => {
    const card = open({ top: 560 }, 450, [300, 900]);
    expect(card.top).toBeGreaterThanOrEqual(300);
    expect(card.bottom).toBeLessThanOrEqual(632);
  });
});

describe('the place of the reader', () => {
  const scrolled = jest.fn();
  const original = Element.prototype.scrollIntoView;
  beforeEach(() => {
    scrolled.mockReset();
    Element.prototype.scrollIntoView = scrolled;
  });
  afterEach(() => {
    Element.prototype.scrollIntoView = original;
  });

  const user = (id: string): Message => ({
    id,
    sender: 'user',
    text: 'Q',
    timestamp: new Date('2026-11-13T12:00:00Z'),
  });
  const thinking = answer('Thinking...', [], { id: 'thinking', isThinking: true });
  const steps = (count: number): ChatActivity =>
    ({
      status: 'running',
      steps: Array.from({ length: count }, () => ({ name: 'x', status: 'done' })),
    }) as unknown as ChatActivity;
  const list = (messages: Message[], progress: ChatActivity | null = null) => (
    <MessageList
      messages={messages}
      isLoading={false}
      errorDetails=""
      progress={progress}
      onRetry={jest.fn()}
      messageFeedback={{}}
      onFeedback={jest.fn()}
    />
  );
  // The messages are 2000 px high in a room of 500 px.
  function at(scrollTop: number) {
    const room = all('chat-messages')[0];
    Object.defineProperties(room, {
      scrollHeight: { value: 2000, configurable: true },
      clientHeight: { value: 500, configurable: true },
      scrollTop: { value: scrollTop, configurable: true, writable: true },
    });
    act(() => void fireEvent.scroll(room));
    scrolled.mockReset();
  }

  // Each message is 100 px high, 16 px apart, in a room of 500 px; a question may be longer.
  const scrollTo = jest.fn();
  let questionHeight = 100;
  beforeEach(() => {
    scrollTo.mockReset();
    questionHeight = 100;
    (Element.prototype as { scrollTo: unknown }).scrollTo = scrollTo;
    jest.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(500);
    jest.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function height(
      this: HTMLElement
    ) {
      return this.dataset.sender === 'user' ? questionHeight : 100;
    });
    jest.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function rect(
      this: Element
    ) {
      const index = Array.from(this.parentElement?.children ?? []).indexOf(this);
      return { top: this.hasAttribute('data-sender') ? index * 116 : 0 } as DOMRect;
    });
  });
  afterEach(() => {
    jest.restoreAllMocks();
    delete (Element.prototype as { scrollTo?: unknown }).scrollTo;
  });
  const to = (top: number) => [[{ top, behavior: 'smooth' }]];
  const floor = () => all('chat-floor')[0];

  it('is at the question just sent, and stays there while the answer comes', () => {
    const first = [user('q'), answer('A', [])];
    const { rerender } = render(list([]));
    scrolled.mockReset();
    expect(floor().hidden).toBe(true);
    rerender(list([user('q')]));
    rerender(list([user('q'), thinking]));
    expect(scrollTo.mock.calls).toEqual(to(0));
    expect(floor().hidden).toBe(false);
    expect(floor().style.top).toBe('499px');
    at(1500); // the end of the messages
    rerender(list([user('q'), thinking], steps(1)));
    rerender(list([user('q'), answer('A', [])]));
    rerender(list([user('q'), answer('A longer', [])]));
    expect(scrollTo).toHaveBeenCalledTimes(1);
    scrollTo.mockReset();
    rerender(list([...first, user('q2'), thinking]));
    expect(scrollTo.mock.calls).toEqual(to(232));
    expect(floor().style.top).toBe('731px');
    expect(scrolled).not.toHaveBeenCalled();
  });

  it('leaves half of the room to the answer of a long question', () => {
    questionHeight = 400;
    render(list([user('q'), thinking]));
    expect(scrollTo.mock.calls).toEqual(to(150));
    expect(floor().style.top).toBe('649px');
  });

  it('follows the question that other messages moved, and one asked in another tab', () => {
    const { rerender } = render(list([user('q'), answer('A', []), user('q2'), thinking]));
    scrollTo.mockReset();
    const other = [user('o'), answer('O', [], { id: 'other-answer' })];
    const failed = answer('Not sent', [], { id: 'failed' });
    rerender(list([user('q'), answer('A', []), ...other, user('q2'), failed]));
    expect(scrollTo.mock.calls).toEqual(to(464));
    scrollTo.mockReset();
    const more = [user('q3'), answer('B', [], { id: 'more' })];
    rerender(list([user('q'), answer('A', []), ...other, user('q2'), failed, ...more]));
    expect(scrollTo.mock.calls).toEqual(to(696));
    // The same messages, as they are stored.
    scrollTo.mockReset();
    const stored = [user('stored-q3'), more[1]];
    rerender(list([user('q'), answer('A', []), ...other, user('q2'), failed, ...stored]));
    expect(scrollTo).not.toHaveBeenCalled();
    expect(scrolled).not.toHaveBeenCalled();
  });

  it('has no floor in another chat', () => {
    const { rerender } = render(list([user('q'), thinking]));
    rerender(list([user('other'), answer('B', [], { id: 'other-answer' })]));
    expect(floor().hidden).toBe(true);
    expect(scrolled).toHaveBeenCalledTimes(1);
    rerender(list([user('other'), answer('B', [], { id: 'other-answer' }), user('q3'), thinking]));
    expect(floor().hidden).toBe(false);
    rerender(list([]));
    expect(floor().hidden).toBe(true);
  });

  it('is at the end of a chat that is opened, unless the reader scrolled up', () => {
    const { rerender } = render(list([user('q'), answer('A', [])]));
    expect(scrolled).toHaveBeenCalledTimes(1);
    expect(scrollTo).not.toHaveBeenCalled();
    const more = (text: string) => [user('q'), answer('A', []), answer(text, [], { id: 'more' })];
    at(1500);
    rerender(list(more('B')));
    expect(scrolled).toHaveBeenCalledTimes(1);
    at(900);
    rerender(list(more('B longer')));
    expect(scrolled).not.toHaveBeenCalled();
    at(1480);
    rerender(list(more('B longer text')));
    expect(scrolled).toHaveBeenCalledTimes(1);
  });

  it('keeps the width of an answer when its citations arrive', () => {
    const plain = answer('A [5].', []);
    const { container, rerender } = render(<MessageBubble message={plain} />);
    const width = () => /max-w-\[\d+%\]/.exec(container.innerHTML)?.[0];
    const before = width();
    rerender(<MessageBubble message={answer('A [5].', [web(5, 'G', 'https://example.org/g')])} />);
    expect(all('chat-reference')).toHaveLength(1);
    expect(width()).toBe(before);
  });
});

describe('a model result in the list', () => {
  const button = () => all('chat-reference-open-result')[0];

  it('says that a result is not available, and its card opens and closes', () => {
    show('A [1].', [model(1)], { resolveModelResult: () => ({ open: null }) });
    expect(button().textContent).toBe('This result is not available in the viewer');
    expect(button().getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(button());
    expect(button().getAttribute('aria-expanded')).toBe('true');
    expect(all('chat-citation-unavailable')).toHaveLength(1);
    fireEvent.click(button());
    expect(all('chat-citation-popover')).toHaveLength(0);
  });

  it('closes its card when it opens the result', () => {
    const open = jest.fn();
    const at = (host: ChatCitationHost) => (
      <ChatCitationHostContext.Provider value={host}>
        <MessageBubble message={answer('A [1].', [model(1)])} />
      </ChatCitationHostContext.Provider>
    );
    const view = render(at({ resolveModelResult: () => ({ open: null, loading: true }) }));
    expect(button().textContent).toBe('Open result');
    fireEvent.click(button());
    view.rerender(at({ resolveModelResult: () => ({ open }) }));
    fireEvent.click(button());
    expect(open).toHaveBeenCalledTimes(1);
    expect(all('chat-citation-popover')).toHaveLength(0);
  });
});

it('does not guess the exam of a citation that does not say it', () => {
  const resolveModelResult = jest.fn((_cited: ChatCitation) => ({ open: null }));
  show('A.', [model(1)], { resolveModelResult });
  expect(resolveModelResult.mock.calls[0][0]).toHaveProperty('studyInstanceUID', null);
});

it('draws safe links and no image whatever the renderers it is given', () => {
  const citations = toCitations([web(5, 'G', 'https://example.org/g')]) as ChatCitation[];
  render(
    <ReferenceList
      citations={citations}
      merged={mergeSources(
        '**Sources**\n5. [G](https://example.org/g)\nSee [x](https://user:secret@example.org/) [y](https://example.org/y) ![z](https://example.org/z.png)',
        citations
      )}
      markdown={{
        components: {
          a: ({ href, children }) => <a href={href}>{children}</a>,
          img: ({ src }) => <img src={src} />,
        },
      }}
    />
  );
  expect(hrefs()).toEqual(['https://example.org/g', 'https://example.org/y']);
  expect(document.querySelectorAll('a[target="_blank"][rel="noopener noreferrer"]')).toHaveLength(
    2
  );
  expect(document.querySelector('img')).toBeNull();
});

describe('a source to check', () => {
  const check = (verification: string) => {
    show('A [5].', [web(5, 'G', 'https://example.org/g', { verification })]);
    return texts('chat-citation-check');
  };
  it.each(['not_retrieved', 'NOT_RETRIEVED', 'not-retrieved'])('says why, in sight: %s', value => {
    expect(check(value)).toEqual([
      '⚠ Check this source This source was not retrieved: check it before you rely on it',
    ]);
  });
  it('is marked when its state is not known', () => {
    expect(check('a_future_state')).toEqual(['⚠ Check this source']);
  });
});
