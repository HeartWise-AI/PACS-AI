import React from 'react';
import { act, fireEvent, render, within } from '@testing-library/react';
import { CitationChip } from './CitationChip';
import { MessageBubble } from './MessageBubble';
import { ChatCitationHostContext, type ChatCitationHost } from '../citations/ChatCitationHost';
import { setTestLocale } from '../testUtils/chatBoxTranslation';
import type { ChatCitation, Message } from '../types';
import { toCitations } from '../utils/citations';

jest.mock('react-i18next', () => ({
  useTranslation: () => require('../testUtils/chatBoxTranslation').useTranslationMock(),
}));

const MODEL: ChatCitation = {
  index: 1,
  kind: 'model_result',
  modelName: 'DeepCORO-JEPA',
  modelVersion: '2.1.0',
  completedAt: '2026-11-13 09:00:00',
  studyInstanceUID: '2.25.9',
  studyServiceJobId: 'job-1',
  title: 'DeepCORO-JEPA',
  summary: 'Coronary reading: 2 significant stenosis segment(s), 1 occlusion(s)',
  outputMode: null,
};
const CTO: ChatCitation = {
  index: 2,
  kind: 'model_result',
  modelName: 'DeepCORO-CTO',
  modelVersion: '2.0.1',
  title: 'DeepCORO-CTO',
  summary: 'J-CTO 2 (RCA), difficult',
};
const SOURCE: ChatCitation = {
  index: 4,
  kind: 'web_source',
  title: '2024 ESC Guidelines for the management of chronic coronary syndromes',
  url: 'https://www.example.org/guideline?id=1',
};
const CITATIONS = [MODEL, CTO, SOURCE];

function message(text: string, citations?: ChatCitation[]): Message {
  return {
    id: 'assistant-message',
    sender: 'assistant',
    text,
    timestamp: new Date('2026-11-13T12:00:00Z'),
    ...(citations ? { citations } : {}),
  };
}

function renderMessage(text: string, citations?: ChatCitation[], host?: ChatCitationHost | null) {
  return render(
    <ChatCitationHostContext.Provider value={host ?? null}>
      <MessageBubble message={message(text, citations)} />
    </ChatCitationHostContext.Provider>
  );
}

const chips = (container: HTMLElement) =>
  Array.from(container.querySelectorAll<HTMLButtonElement>('[data-cy="chat-citation-chip"]'));
// The text of the answer itself: its marks as their numbers, without the list under it.
function prose(node: Element | null | undefined) {
  const own = node?.cloneNode(true) as HTMLElement | undefined;
  own
    ?.querySelectorAll('[data-cy="chat-references"], [data-cy="chat-citation-name"]')
    .forEach(part => part.remove());
  return own?.textContent;
}
const LINES = 'li:not([data-cy="chat-reference"])';
const popover = () => document.querySelector<HTMLElement>('[data-cy="chat-citation-popover"]');

afterEach(() => setTestLocale('en-US'));

describe('a line of a run without a marker', () => {
  const SYNTAX: ChatCitation = {
    ...MODEL,
    index: 1,
    modelName: 'DeepCORO-SYNTAX',
    modelVersion: '6.2.0',
    completedAt: '2026-12-25 14:31:24',
    title: 'DeepCORO-SYNTAX',
  } as ChatCitation;
  const items = (container: HTMLElement) =>
    [...container.querySelectorAll(LINES)].map(item => prose(item));

  it.each([
    ['en-US', 'DeepCORO-SYNTAX 6.2.0: SYNTAX global 29.3 points.', 'Completed 2026-12-25 14:31'],
    ['fr', 'DeepCORO-SYNTAX 6.2.0 : SYNTAX global 29.3 points.', 'Terminé le 2026-12-25 14:31'],
  ])('says when the run was completed, with its source (%s)', (locale, line, completed) => {
    setTestLocale(locale);
    const { container } = renderMessage(
      `## Coronary angiogram\n- DeepCORO-SYNTAX: SYNTAX 29.3\n- ${line}`,
      [SYNTAX]
    );
    const name = 'DeepCORO-SYNTAX 6.2.0';
    expect(items(container)).toEqual([
      'DeepCORO-SYNTAX: SYNTAX 29.3',
      `${name} (${completed})1${line.slice(name.length)}`,
    ]);
    fireEvent.click(chips(container)[0]);
    expect(popover()?.textContent).toContain(completed);
  });

  it('writes the dates in the language of the viewer, on the line and in its source', () => {
    setTestLocale('fr');
    const { container } = renderMessage('- DeepCORO-SYNTAX 6.2.0 : 29.3.', [
      { ...SYNTAX, completedAt: '2026-12-25T14:31:24Z' } as ChatCitation,
    ]);
    expect(items(container)[0]).toMatch(/Terminé le 25 déc\. 2026/);
    fireEvent.click(chips(container)[0]);
    expect(popover()?.textContent).toMatch(/Terminé le 25 déc\. 2026/);
  });

  it('writes the time of a message in the language of the viewer', () => {
    setTestLocale('de');
    const { container } = renderMessage('Text');
    const time = new Date('2026-11-13T12:00:00Z').toLocaleTimeString('de', {
      hour: '2-digit',
      minute: '2-digit',
    });
    expect(prose(container)).toBe(`Text${time}`);
    expect(time).not.toMatch(/[AP]M/);
  });

  it.each(['en_US', 'not a locale'])('shows a message although "%s" is not a language', locale => {
    setTestLocale(locale);
    expect(prose(renderMessage('Text').container)).toMatch(/^Text.*\d\d/);
  });

  it('keeps the number of the run', () => {
    const { container } = renderMessage('- DeepCORO-SYNTAX 6.2.0, run 1 of 3: 29.3.', [SYNTAX]);
    expect(items(container)).toEqual([
      'DeepCORO-SYNTAX 6.2.0 (Completed 2026-12-25 14:31)1, run 1 of 3: 29.3.',
    ]);
  });

  it.each([
    ['another version', '- DeepCORO-SYNTAX 6.2.01: 29.3.', [SYNTAX]],
    ['a line with its marker', '- DeepCORO-SYNTAX 6.2.0: 29.3 [1].', [SYNTAX]],
    [
      'two runs that cannot be told apart',
      '- DeepCORO-SYNTAX 6.2.0: 29.3.',
      [SYNTAX, { ...SYNTAX, index: 2, completedAt: '2026-12-24 08:00:00' }],
    ],
    ['a run without a time', '- DeepCORO-SYNTAX 6.2.0: 29.3.', [{ ...SYNTAX, completedAt: null }]],
  ])('adds no time to %s', (_, text, citations) => {
    const { container } = renderMessage(text, citations as ChatCitation[]);
    expect(prose(container)).not.toContain('Completed');
  });
});

// The text and the citations below are what the chat backend's own serializer (answer_markdown,
// read_citations, in_french; commit de80faa4) gives for invented reads.
describe('one citation per model that read something', () => {
  const cited = (index: number, modelName: string, outputId: string, more = {}) => ({
    index,
    kind: 'model_result',
    modelName,
    modelVersion: null,
    completedAt: null,
    studyInstanceUID: '2.25.4242',
    studyServiceJobId: null,
    title: modelName,
    summary: `${modelName}: 2 measured, 0 not measured`,
    outputMode: null,
    maturity: 'retrospective_evaluation',
    outputId,
    ...more,
  });
  const ENSEMBLE = cited(1, 'Echo ensemble (PanEcho + EchoAlign)', 'mo_09ca94f3a256');
  const PANECHO = cited(2, 'PanEcho', 'mo_b8b477ca53a8', {
    modelVersion: '1.3.2',
    completedAt: '2026-12-25 20:00:00',
    studyServiceJobId: 'job-pan',
  });
  const ECHOALIGN = cited(3, 'EchoAlign', 'mo_418e2773b3f4', {
    modelVersion: '0.1.12',
    completedAt: '2026-12-25 20:05:00',
    studyServiceJobId: 'job-ea',
  });
  const JEPA = cited(1, 'DeepCORO-JEPA', 'mo_15d9472b91fd', {
    modelVersion: '2.2.12',
    completedAt: '2026-12-25 21:00:00',
    studyServiceJobId: 'job-j',
  });
  // A run that is not the model's default run: same model and version, no time, no job.
  const JEPA_OTHER_RUN = cited(2, 'DeepCORO-JEPA', 'mo_bd38598b136d', { modelVersion: '2.2.12' });
  const show = (lines: string[], citations: unknown[]) =>
    renderMessage(lines.join('\n'), toCitations(citations));
  // The own text of each line, without that of the lines under it.
  const lines = (container: HTMLElement) =>
    [...container.querySelectorAll(LINES)].map(item => {
      const own = item.cloneNode(true) as HTMLElement;
      own.querySelectorAll('ul').forEach(list => list.remove());
      return prose(own)?.trim();
    });

  it.each([
    [
      'en-US',
      [
        '## Echocardiogram',
        '- Echo ensemble (PanEcho + EchoAlign): Value 0 0; Value 1 1.',
        '- PanEcho 1.3.2: Value 0 0; Value 1 1. 1 not measured.',
        '- EchoAlign 0.1.12: Value 0 0.',
      ],
      [
        'Echo ensemble (PanEcho + EchoAlign): Value 0 0; Value 1 1.',
        'PanEcho 1.3.2 (Completed 2026-12-25 20:00)2: Value 0 0; Value 1 1. 1 not measured.',
        'EchoAlign 0.1.12 (Completed 2026-12-25 20:05)3: Value 0 0.',
      ],
    ],
    [
      'fr',
      [
        '## Échocardiogramme',
        '- Lecture combinée (PanEcho + EchoAlign) : Value 0 0; Value 1 1.',
        '- PanEcho 1.3.2 : Value 0 0; Value 1 1. 1 non mesuré.',
        '- EchoAlign 0.1.12 : Value 0 0.',
      ],
      [
        'Lecture combinée (PanEcho + EchoAlign) : Value 0 0; Value 1 1.',
        'PanEcho 1.3.2 (Terminé le 2026-12-25 20:00)2 : Value 0 0; Value 1 1. 1 non mesuré.',
        'EchoAlign 0.1.12 (Terminé le 2026-12-25 20:05)3 : Value 0 0.',
      ],
    ],
  ])(
    'gives each echo model its own time and the combined read none (%s)',
    (locale, text, shown) => {
      setTestLocale(locale);
      // The order of the citations says nothing about the order of the lines.
      const { container } = show(text, [ECHOALIGN, ENSEMBLE, PANECHO]);
      expect(lines(container)).toEqual(shown);
    }
  );

  it('finds the models whose numbers do not follow each other', () => {
    const { container } = show(
      [
        '## Coronary angiogram',
        '- DeepCORO-JEPA 2.2.12:',
        '  - Value 0 0',
        '- DeepCORO-SYNTAX 6.2.0:',
        '  - Value 0 0',
        '- DeepCORO-SCAD:',
        '  - nothing measured',
      ],
      [
        JEPA,
        { index: 2, kind: 'web_source', title: 'A guideline', url: 'https://example.org/g' },
        { index: 3, kind: 'web_source', title: 'A trial', url: 'https://example.org/t' },
        cited(4, 'DeepCORO-SYNTAX', 'mo_ca2e786e4719', {
          modelVersion: '6.2.0',
          completedAt: '2026-12-24 09:00:00',
          studyServiceJobId: 'job-s',
        }),
      ]
    );
    expect(lines(container)).toEqual([
      'DeepCORO-JEPA 2.2.12 (Completed 2026-12-25 21:00)1:',
      'Value 0 0',
      'DeepCORO-SYNTAX 6.2.0 (Completed 2026-12-24 09:00)4:',
      'Value 0 0',
      'DeepCORO-SCAD:',
      'nothing measured',
    ]);
  });

  it.each([
    ['en-US', '- DeepCORO-JEPA 2.2.12:', '- DeepCORO-JEPA 2.2.12, run 1 of 2:'],
    ['fr', '- DeepCORO-JEPA 2.2.12 :', '- DeepCORO-JEPA 2.2.12, exécution 1 sur 2 :'],
  ])('does not give the time of one run to another of the same version (%s)', (locale, a, b) => {
    setTestLocale(locale);
    const { container } = show(
      [a, '  - Value 0 0', b, '  - Value 0 0', '  - Value 1 1'],
      [JEPA, JEPA_OTHER_RUN]
    );
    expect(chips(container)).toHaveLength(0);
    expect(prose(container)).not.toMatch(/Completed|Terminé/);
  });

  it('does not give the time of the cited run to one that measured nothing and is not cited', () => {
    const { container } = show(
      ['- DeepCORO-JEPA 2.2.12:', '- DeepCORO-JEPA 2.2.12, run 1 of 2:', '  - nothing measured'],
      [JEPA]
    );
    expect(lines(container)).toEqual([
      'DeepCORO-JEPA 2.2.12 (Completed 2026-12-25 21:00)1:',
      'DeepCORO-JEPA 2.2.12, run 1 of 2:',
      'nothing measured',
    ]);
  });

  it('does not choose between two studies read by one version at the same time', () => {
    const { container } = show(
      [
        '## Echocardiogram (study 1 of 2)',
        '- PanEcho 1.3.2: Value 0 0.',
        '',
        '## Echocardiogram (study 2 of 2)',
        '- PanEcho 1.3.2: Value 0 0; Value 1 1.',
      ],
      [
        { ...PANECHO, index: 1 },
        { ...PANECHO, index: 2, outputId: 'mo_15b896c461d9', studyInstanceUID: '2.25.4343' },
      ]
    );
    expect(chips(container)).toHaveLength(0);
  });

  it('keeps the source of a read that is cited twice', () => {
    const { container } = show(
      ['- PanEcho 1.3.2: Value 0 0.'],
      [
        { ...PANECHO, index: 1 },
        { ...PANECHO, index: 2 },
      ]
    );
    expect(chips(container).map(chip => prose(chip))).toEqual(['1']);
  });

  it.each([
    [
      'a study that measured nothing beside the one that is cited',
      [
        '## Echocardiogram (study 1 of 2)',
        '- PanEcho 1.3.2: Value 0 0.',
        '',
        '## Echocardiogram (study 2 of 2)',
        '- PanEcho 1.3.2: nothing measured.',
      ],
    ],
    [
      'two runs of which one is cited',
      ['- PanEcho 1.3.2, run 1 of 3: Value 0 0.', '- PanEcho 1.3.2, run 2 of 3: nothing measured.'],
    ],
    [
      'the same in separate cards',
      [
        '**Summary — invented**',
        '- PanEcho 1.3.2: Value 0 0.',
        '',
        '**Second study**',
        '- PanEcho 1.3.2: nothing measured.',
      ],
    ],
  ])('gives no line a time it may not have: %s', (_, text) => {
    const { container } = show(text, [{ ...PANECHO, index: 1 }]);
    expect(chips(container)).toHaveLength(0);
    expect(prose(container)).not.toContain('Completed');
  });

  it('knows the line of the default run in another card', () => {
    const { container } = show(
      [
        '**Summary — invented**',
        '- PanEcho 1.3.2: Value 0 0.',
        '',
        '**Other runs**',
        '- PanEcho 1.3.2, run 1 of 2: nothing measured.',
      ],
      [{ ...PANECHO, index: 1 }]
    );
    expect(container.querySelector('[data-cy="chat-summary-card"]')).not.toBeNull();
    expect(lines(container)).toEqual([
      'PanEcho 1.3.2 (Completed 2026-12-25 20:00)1: Value 0 0.',
      'PanEcho 1.3.2, run 1 of 2: nothing measured.',
    ]);
  });

  it.each([
    ['en-US', 'run 2 of 3', 'run 1 of 3', 'Completed'],
    ['fr', 'exécution 2 sur 3', 'exécution 1 sur 3', 'Terminé'],
  ])('uses the number of the run when the source has it (%s)', (locale, own, other, completed) => {
    setTestLocale(locale);
    const numbered = [{ ...PANECHO, index: 1, runNumber: 2, runOf: 3 }];
    const { container } = show([`- PanEcho 1.3.2, ${own}: Value 0 0.`], numbered);
    expect(chips(container)).toHaveLength(1);
    expect(prose(container)).toContain(completed);
    const wrong = show([`- PanEcho 1.3.2, ${other}: x.`, '- PanEcho 1.3.2: x.'], numbered);
    expect(chips(wrong.container)).toHaveLength(0);
  });

  it.each(['[1, 2]', '[1-2]', '[2][1]'])('does not repeat a source of the group %s', group => {
    const { container } = show(
      [`- PanEcho 1.3.2: Value 0 0 ${group}.`],
      [
        { ...PANECHO, index: 1 },
        { ...ECHOALIGN, index: 2 },
      ]
    );
    expect(chips(container).map(chip => prose(chip))).toEqual(['1', '2']);
    expect(prose(container)).not.toContain('Completed');
  });

  it('adds nothing for the single grouped citation of an answer stored before', () => {
    const { container } = show(
      ['- DeepCORO-JEPA 2.2.12:', '- DeepCORO-SYNTAX 6.2.0:'],
      [cited(1, 'Angiogram models', 'mo_000000000000', { outputId: undefined })]
    );
    expect(lines(container)).toEqual(['DeepCORO-JEPA 2.2.12:', 'DeepCORO-SYNTAX 6.2.0:']);
  });

  it('shows the source of the combined read without a time and with its summary as written', () => {
    setTestLocale('fr');
    const summary = 'Lecture combinée (PanEcho + EchoAlign) : 2 valeurs mesurées, 0 non mesurée';
    const { container } = show(['Fraction conservée [1].'], [{ ...ENSEMBLE, summary }, PANECHO]);
    fireEvent.click(chips(container)[0]);
    expect(popover()?.textContent).toContain(summary);
    expect(popover()?.textContent).not.toContain('Terminé');
  });
});

describe('the address of a source', () => {
  const UNSAFE = [
    'javascript:alert(1)',
    ' java\nscript:alert(1)',
    'data:text/html,x',
    'vbscript:x',
    'file:///etc/x',
    'mailto:a@example.org',
  ];
  const web = (url: string) => ({ index: 1, kind: 'web_source', title: 'Invented guide', url });
  const cardOf = `Text [1].\n\n\`\`\`cardio-card\n${JSON.stringify({
    type: 'management',
    summary: ['Invented [1]'],
  })}\n\`\`\``;

  it.each(UNSAFE)('is plain text in every place when it is %j', url => {
    const { container } = renderMessage(cardOf, toCitations([web(url)]));
    const sources = container.querySelector('[data-cy="chat-references"]');
    expect(sources?.textContent).toContain('Invented guide');
    fireEvent.click(chips(container)[0]);
    expect(document.querySelectorAll('a')).toHaveLength(0);
  });

  it.each(UNSAFE)('is plain text in a Markdown link when it is %j', url => {
    const { container } = renderMessage(`See [Invented guide](<${url.trim()}>).`);
    expect(container.querySelector('a')).toBeNull();
    expect(prose(container)).toContain('Invented guide');
  });

  it('is a link on the web and in the viewer', () => {
    const { container } = renderMessage(cardOf, toCitations([web('https://example.org/g')]));
    expect(container.querySelector('[data-cy="chat-references"] a')?.getAttribute('href')).toBe(
      'https://example.org/g'
    );
    const { container: text } = renderMessage('[a](http://example.org/g) [b](/viewer?x=1)');
    expect([...text.querySelectorAll('a')].map(link => link.getAttribute('href'))).toEqual([
      'http://example.org/g',
      '/viewer?x=1',
    ]);
  });
});

describe('citation markers in an answer', () => {
  it('renders the markers that have a citation as chips, in the middle of Markdown', () => {
    const { container } = renderMessage(
      [
        '**Coronary findings**',
        '- Significant stenosis: LAD 80% (severe) [1]',
        '- **J-CTO 2 (RCA), difficult [2]**',
        '',
        'Revascularization is reasonable [1][4].',
      ].join('\n'),
      CITATIONS
    );

    const found = chips(container);
    expect(found.map(chip => prose(chip))).toEqual(['1', '2', '1', '4']);
    expect(found.map(chip => chip.getAttribute('aria-label'))).toEqual([
      'Source 1: DeepCORO-JEPA 2.1.0',
      'Source 2: DeepCORO-CTO 2.0.1',
      'Source 1: DeepCORO-JEPA 2.1.0',
      'Source 4: 2024 ESC Guidelines for the management of chronic coronary syndromes',
    ]);

    // Markdown is intact around the chips.
    const items = container.querySelectorAll(LINES);
    expect(items).toHaveLength(2);
    expect(items[0].contains(found[0])).toBe(true);
    expect(prose(items[0])).toBe('Significant stenosis: LAD 80% (severe) 1');
    // A marker inside bold text.
    expect(items[1].querySelector('strong')?.contains(found[1])).toBe(true);
    // Adjacent markers.
    const paragraph = found[2].closest('p');
    expect(paragraph?.contains(found[3])).toBe(true);
    expect(prose(paragraph)).toBe('Revascularization is reasonable 14.');
    expect(container.querySelector('strong')?.textContent).toBe('Coronary findings');
    expect(prose(container)).not.toContain('[1]');
  });

  it('renders a group of markers as adjacent chips in ascending order, each once', () => {
    // Live MHI check: "[5][3]" showed as the chips 5 then 3, and "[5, 3]" stayed text.
    const { container } = renderMessage('A [4][1], B [4, 2], C [1-2], D [2][2] [1].', CITATIONS);

    expect(chips(container).map(chip => prose(chip))).toEqual([
      '1',
      '4',
      '2',
      '4',
      '1',
      '2',
      '1',
      '2',
    ]);
    expect(prose(container)).toContain('A 14, B 24, C 12, D 12.');
  });

  it('keeps a group with a member that has no citation as it was written', () => {
    const { container } = renderMessage('A [2, 3] and B [4][3].', CITATIONS);

    expect(chips(container).map(chip => prose(chip))).toEqual(['4']);
    expect(prose(container)).toContain('A [2, 3] and B 4[3].');
  });

  it('keeps a range with more than two bounds as text', () => {
    // Codex review of #548: "[1-2-4]" became chips 1 and 2 and dropped 4.
    const { container } = renderMessage('A [1-2-4] and B [1-2].', CITATIONS);

    expect(chips(container).map(chip => prose(chip))).toEqual(['1', '2']);
    expect(prose(container)).toContain('A [1-2-4] and B 12.');
  });

  it('leaves a marker without a citation, and ordinary brackets, as text', () => {
    const { container } = renderMessage(
      'Seen in [3] and [1]. Published [2024], range [0], list [12], [01], [a] and array[x].',
      [MODEL]
    );

    expect(chips(container).map(chip => prose(chip))).toEqual(['1']);
    expect(prose(container)).toContain(
      'Seen in [3] and 1. Published [2024], range [0], list [12], [01], [a] and array[x].'
    );
  });

  it('leaves the markers of code and of links alone', () => {
    const { container } = renderMessage(
      'Inline `scores[1]` and a [link [1]](https://example.org) then [1].\n\n```\nrow[1]\n```',
      [MODEL]
    );

    expect(chips(container)).toHaveLength(1);
    expect(container.querySelector('code')?.textContent).toBe('scores[1]');
    expect(container.querySelector('pre')?.textContent).toContain('row[1]');
    expect(container.querySelector('a')?.textContent).toBe('link [1]');
  });

  it('keeps tables and headings working with chips in them', () => {
    const { container } = renderMessage(
      '#### Scores [2]\n\n| Score | Value |\n| --- | --- |\n| SYNTAX | 8.0 [1] |',
      CITATIONS
    );

    expect(
      container.querySelector('h4')?.querySelector('[data-cy="chat-citation-chip"]')
    ).not.toBeNull();
    expect(prose(container.querySelectorAll('td')[1])).toBe('8.0 1');
    expect(chips(container)).toHaveLength(2);
  });

  it('shows plain markers for a message without citations (old message, older backend)', () => {
    const { container } = renderMessage('LAD 80% (severe) [1]\n\n- J-CTO 2 [2]');

    expect(chips(container)).toHaveLength(0);
    expect(prose(container)).toContain('LAD 80% (severe) [1]');
    expect(prose(container)).toContain('J-CTO 2 [2]');
    expect(container.querySelector('sup')).toBeNull();
  });

  it('never makes chips in a user message', () => {
    const { container } = render(
      <MessageBubble message={{ ...message('see [1]', [MODEL]), sender: 'user' }} />
    );
    expect(chips(container)).toHaveLength(0);
    expect(prose(container)).toContain('see [1]');
  });
});

describe('citation chips by kind', () => {
  it('styles model results and published sources differently, with their kind as tooltip', () => {
    const { container } = renderMessage('LAD 80% [1], J-CTO 2 [2], guideline [4].', CITATIONS);

    const [model, cto, source] = chips(container);
    for (const chip of [model, cto]) {
      expect(chip.classList.contains('chat-citation-chip-model')).toBe(true);
      expect(chip.getAttribute('title')).toBe('AI model result');
    }
    expect(source.classList.contains('chat-citation-chip-source')).toBe(true);
    expect(source.classList.contains('chat-citation-chip-model')).toBe(false);
    expect(source.getAttribute('title')).toBe('Published source');
    // The number and the accessible name are unchanged.
    expect(prose(source)).toBe('4');
    expect(source.getAttribute('aria-label')).toBe(
      'Source 4: 2024 ESC Guidelines for the management of chronic coronary syndromes'
    );
  });

  it('gives the tooltip in French', () => {
    setTestLocale('fr');
    const { container } = renderMessage('LAD [1], guideline [4].', CITATIONS);

    expect(chips(container).map(chip => chip.getAttribute('title'))).toEqual([
      "Résultat de modèle d'IA",
      'Source publiée',
    ]);
  });

  it('keeps the neutral style for a citation of an unknown kind', () => {
    const other = { index: 3, kind: 'report', title: 'Echo report' } as unknown as ChatCitation;
    const { container } = render(<CitationChip citation={other} />);

    const chip = chips(container)[0];
    expect(chip.className).not.toMatch(/chat-citation-chip-(model|source)/);
    expect(chip.classList.contains('bg-white/10')).toBe(true);
    expect(chip.hasAttribute('title')).toBe(false);
  });
});

describe('citation popover', () => {
  function host(overrides: Partial<ReturnType<ChatCitationHost['resolveModelResult']>> = {}) {
    const open = jest.fn();
    const resolveModelResult = jest.fn(() => ({ open, loadRawResult: null, ...overrides }));
    return { open, resolveModelResult, host: { resolveModelResult } as ChatCitationHost };
  }

  it('shows a model result and opens that result in the viewer', () => {
    const viewer = host();
    const { container } = renderMessage('LAD 80% [1]', CITATIONS, viewer.host);
    const chip = chips(container)[0];
    expect(chip.getAttribute('aria-expanded')).toBe('false');
    expect(popover()).toBeNull();

    fireEvent.click(chip);

    const dialog = popover()!;
    expect(chip.getAttribute('aria-expanded')).toBe('true');
    expect(dialog.getAttribute('role')).toBe('dialog');
    expect(dialog.getAttribute('aria-label')).toBe('Source 1: DeepCORO-JEPA 2.1.0');
    expect(dialog.textContent).toContain('AI model result');
    expect(dialog.textContent).toContain('DeepCORO-JEPA');
    expect(dialog.textContent).toContain('v2.1.0');
    expect(dialog.textContent).toContain('Completed 2026-11-13 09:00');
    expect(dialog.textContent).toContain(
      'Coronary reading: 2 significant stenosis segment(s), 1 occlusion(s)'
    );
    expect(viewer.resolveModelResult).toHaveBeenCalledWith(MODEL);
    // The viewer has no raw data accessor for this result: no such action.
    expect(within(dialog).queryByText('Raw result')).toBeNull();

    fireEvent.click(within(dialog).getByText('Open result'));

    expect(viewer.open).toHaveBeenCalledTimes(1);
    expect(popover()).toBeNull();
  });

  it('disables "Open result", with the reason, when the viewer does not hold the result', () => {
    const viewer = host({ open: null });
    const { container } = renderMessage('LAD 80% [1]', CITATIONS, viewer.host);
    fireEvent.click(chips(container)[0]);

    const action = within(popover()!).getByText('Open result');
    expect(action.getAttribute('aria-disabled')).toBe('true');
    expect(action.getAttribute('title')).toBe('This result is not available in the viewer');
    fireEvent.click(action);
    expect(viewer.open).not.toHaveBeenCalled();
    expect(popover()).not.toBeNull();
  });

  it('does the same outside a viewer (no host)', () => {
    const { container } = renderMessage('LAD 80% [1]', CITATIONS);
    fireEvent.click(chips(container)[0]);

    const action = within(popover()!).getByText('Open result');
    expect(action.getAttribute('aria-disabled')).toBe('true');
    expect(within(popover()!).queryByText('Raw result')).toBeNull();
  });

  it('shows the stored raw result on request, and hides it again', async () => {
    const loadRawResult = jest.fn().mockResolvedValue({
      result: {
        syntax_score: 8,
        vessels: ['LAD'],
        line: 'D1 ~20% (flagged by the model, to verify)',
      },
    });
    const viewer = host({ loadRawResult });
    const { container } = renderMessage('LAD 80% [1]', CITATIONS, viewer.host);
    fireEvent.click(chips(container)[0]);
    const raw = within(popover()!).getByText('Raw result');
    expect(raw.getAttribute('aria-expanded')).toBe('false');
    expect(loadRawResult).not.toHaveBeenCalled();

    await act(async () => {
      fireEvent.click(raw);
    });

    expect(loadRawResult).toHaveBeenCalledTimes(1);
    expect(raw.getAttribute('aria-expanded')).toBe('true');
    const data = popover()!.querySelector('[data-cy="chat-citation-raw-data"]')!;
    expect(data.textContent).toContain('"line": "D1 ~20%"');
    expect(JSON.parse(data.textContent!)).toEqual({
      syntax_score: 8,
      vessels: ['LAD'],
      line: 'D1 ~20%',
    });

    fireEvent.click(raw);
    expect(popover()!.querySelector('[data-cy="chat-citation-raw-data"]')).toBeNull();
  });

  it('says so when the raw result cannot be loaded', async () => {
    const viewer = host({ loadRawResult: jest.fn().mockRejectedValue(new Error('gone')) });
    const { container } = renderMessage('LAD 80% [1]', CITATIONS, viewer.host);
    fireEvent.click(chips(container)[0]);

    await act(async () => {
      fireEvent.click(within(popover()!).getByText('Raw result'));
    });

    expect(within(popover()!).getByRole('alert').textContent).toBe(
      'The raw result could not be loaded.'
    );
  });

  it('shows a published source with its title and an external link to its domain', () => {
    const viewer = host();
    const { container } = renderMessage('Evidence [4]', CITATIONS, viewer.host);
    fireEvent.click(chips(container)[0]);

    const dialog = popover()!;
    expect(dialog.textContent).toContain('Published source');
    expect(dialog.textContent).toContain(
      '2024 ESC Guidelines for the management of chronic coronary syndromes'
    );
    const link = dialog.querySelector('a')!;
    expect(link.getAttribute('href')).toBe('https://www.example.org/guideline?id=1');
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
    expect(link.textContent).toContain('example.org');
    expect(link.textContent).not.toContain('www.');
    expect(within(dialog).queryByText('Open result')).toBeNull();
  });

  it('does not link a source whose address is not a web link', () => {
    const { container } = renderMessage('Evidence [4]', [
      { index: 4, kind: 'web_source', title: 'Odd source', url: 'javascript:alert(1)' },
    ]);
    fireEvent.click(chips(container)[0]);

    expect(popover()!.querySelector('a')).toBeNull();
    expect(popover()!.textContent).toContain('Odd source');
  });

  it('is usable with the keyboard', () => {
    const viewer = host();
    const { container } = renderMessage('LAD 80% [1]', CITATIONS, viewer.host);
    const chip = chips(container)[0];

    // A chip is a button: focusable, and Enter / Space activate it natively.
    expect(chip.tagName).toBe('BUTTON');
    expect(chip.getAttribute('type')).toBe('button');
    expect(chip.tabIndex).toBe(0);
    expect(chip.getAttribute('aria-haspopup')).toBe('dialog');
    chip.focus();
    fireEvent.click(chip);

    // Focus moves into the popover, whose actions are buttons too.
    expect(document.activeElement).toBe(popover());
    expect(within(popover()!).getByText('Open result').tagName).toBe('BUTTON');
    expect(within(popover()!).getByLabelText('Close').tagName).toBe('BUTTON');

    // Escape closes it and gives the focus back to the chip.
    fireEvent.keyDown(popover()!, { key: 'Escape' });
    expect(popover()).toBeNull();
    expect(document.activeElement).toBe(chip);

    fireEvent.click(chip);
    fireEvent.click(within(popover()!).getByLabelText('Close'));
    expect(popover()).toBeNull();
    expect(document.activeElement).toBe(chip);
  });

  it('closes on a click elsewhere and toggles from its chip', () => {
    const { container } = renderMessage('LAD 80% [1] and CTO [2]', CITATIONS, host().host);
    const [first, second] = chips(container);

    fireEvent.click(first);
    fireEvent.mouseDown(popover()!);
    expect(popover()).not.toBeNull();
    fireEvent.mouseDown(document.body);
    expect(popover()).toBeNull();

    fireEvent.click(first);
    fireEvent.mouseDown(first);
    fireEvent.click(first);
    expect(popover()).toBeNull();

    fireEvent.click(first);
    fireEvent.mouseDown(second);
    fireEvent.click(second);
    expect(document.querySelectorAll('[data-cy="chat-citation-popover"]')).toHaveLength(1);
    expect(popover()!.getAttribute('aria-label')).toBe('Source 2: DeepCORO-CTO 2.0.1');
  });

  it('keeps an open popover when the message is rendered again', () => {
    const view = renderMessage('LAD 80% [1]', CITATIONS, host().host);
    fireEvent.click(chips(view.container)[0]);
    const before = popover();

    view.rerender(
      <ChatCitationHostContext.Provider value={host().host}>
        <MessageBubble message={message('LAD 80% [1]', CITATIONS)} />
      </ChatCitationHostContext.Provider>
    );

    expect(popover()).toBe(before);
  });

  it('is in French', () => {
    setTestLocale('fr');
    const { container } = renderMessage(
      'LAD 80 % [1] et source [4]',
      CITATIONS,
      host({ open: null }).host
    );
    const [model, source] = chips(container);
    expect(model.getAttribute('aria-label')).toBe('Source 1 : DeepCORO-JEPA 2.1.0');

    fireEvent.click(model);
    expect(popover()!.textContent).toContain("Résultat de modèle d'IA");
    expect(popover()!.textContent).toContain('Terminé le 2026-11-13 09:00');
    const action = within(popover()!).getByText('Ouvrir le résultat');
    expect(action.getAttribute('title')).toBe(
      "Ce résultat n'est pas disponible dans la visionneuse"
    );
    expect(within(popover()!).getByLabelText('Fermer')).not.toBeNull();

    fireEvent.mouseDown(source);
    fireEvent.click(source);
    expect(popover()!.textContent).toContain('Source publiée');
  });
});

describe('citation popover and the results of the host', () => {
  it('tells the host a model result is shown and waits while it loads its results', () => {
    const onModelResultShown = jest.fn();
    const viewer: ChatCitationHost = {
      resolveModelResult: () => ({ open: null, loadRawResult: null, loading: true }),
      onModelResultShown,
    };
    const { container } = renderMessage('LAD 80% [1] and evidence [4]', CITATIONS, viewer);
    expect(onModelResultShown).not.toHaveBeenCalled();

    fireEvent.click(chips(container)[0]);

    expect(onModelResultShown).toHaveBeenCalledTimes(1);
    expect(onModelResultShown).toHaveBeenCalledWith(MODEL);
    const action = within(popover()!).getByText('Open result');
    expect(action.getAttribute('aria-disabled')).toBe('true');
    expect(action.getAttribute('aria-busy')).toBe('true');
    // Not "unavailable" yet: the host is still looking.
    expect(action.getAttribute('title')).toBeNull();

    fireEvent.mouseDown(chips(container)[1]);
    fireEvent.click(chips(container)[1]);
    expect(onModelResultShown).toHaveBeenCalledTimes(1);
  });

  it('enables "Open result" once the host holds the result', () => {
    const open = jest.fn();
    const view = renderMessage('LAD 80% [1]', CITATIONS, {
      resolveModelResult: () => ({ open: null, loading: true }),
    });
    fireEvent.click(chips(view.container)[0]);

    view.rerender(
      <ChatCitationHostContext.Provider value={{ resolveModelResult: () => ({ open }) }}>
        <MessageBubble message={message('LAD 80% [1]', CITATIONS)} />
      </ChatCitationHostContext.Provider>
    );

    const action = within(popover()!).getByText('Open result');
    expect(action.getAttribute('aria-disabled')).toBeNull();
    fireEvent.click(action);
    expect(open).toHaveBeenCalledTimes(1);
  });
});
