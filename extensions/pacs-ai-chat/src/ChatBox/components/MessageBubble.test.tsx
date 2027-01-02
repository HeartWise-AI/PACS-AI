import React from 'react';
import { act, fireEvent, render } from '@testing-library/react';
import { MessageBubble } from './MessageBubble';
import type { Message } from '../types';

const renderAssistantMessage = (
  text: string,
  citations = undefined as Message['citations'],
  openQuestionId?: string
) => {
  const message: Message = {
    id: 'assistant-message',
    sender: 'assistant',
    text,
    timestamp: new Date('2026-11-13T12:00:00Z'),
    ...(citations ? { citations } : {}),
  };

  return render(
    <MessageBubble
      message={message}
      openQuestionIds={openQuestionId ? [openQuestionId] : []}
    />
  );
};

describe('MessageBubble Markdown rendering', () => {
  it('renders structured model results as a level-four heading and GFM table', () => {
    const { container } = renderAssistantMessage(`#### Vessel findings

| Vessel | Stenosis | Stenosis % | CTO | Thrombus | Calcification |
| --- | --- | --- | --- | --- | --- |
| Left Main Branch | blocked | 48.88% | normal | normal | normal |`);

    expect(container.querySelector('h4')?.textContent).toBe('Vessel findings');

    const table = container.querySelector('table');
    expect(table).not.toBeNull();
    expect(table?.parentElement?.classList.contains('markdown-table-wrapper')).toBe(true);
    // The arrow keys scroll it: focusable, and named for a screen reader.
    expect(table?.parentElement?.getAttribute('tabindex')).toBe('0');
    expect(table?.parentElement?.getAttribute('role')).toBe('region');
    expect(table?.parentElement?.getAttribute('aria-label')).toBe('TableScrolls');
    expect(table?.querySelectorAll('th')).toHaveLength(6);
    expect(table?.querySelectorAll('td')).toHaveLength(6);
    expect(table?.textContent).toContain('Left Main Branch');
    expect(container.textContent).not.toContain('$1');
  });

  it('shows an answer, also an earlier one, without the flag of the model', () => {
    const line = 'LCx 42 % (mild to moderate, flagged by the model, to check)';
    const { container } = renderAssistantMessage(
      `- ${line}\n- IVA légère ~20 % (signalée par le modèle, à vérifier) ; D1`
    );
    expect(Array.from(container.querySelectorAll('li'), item => item.textContent)).toEqual([
      'LCx 42 % (mild to moderate)',
      'IVA légère ~20 % ; D1',
    ]);
    const user: Message = { id: 'u', sender: 'user', text: line, timestamp: new Date() };
    expect(render(<MessageBubble message={user} />).container.textContent).toContain(line);
  });

  it('preserves existing Markdown formatting', () => {
    const { container } = renderAssistantMessage(
      '# Result\n\n**Important**\n\n- First\n- Second\n\n[Details](https://example.com)'
    );

    expect(container.querySelector('h1')?.textContent).toBe('Result');
    expect(container.querySelector('strong')?.textContent).toBe('Important');
    expect(container.querySelectorAll('li')).toHaveLength(2);
    const link = container.querySelector('a');
    expect(link?.getAttribute('href')).toBe('https://example.com');
    expect(link?.getAttribute('target')).toBe('_blank');
    expect(link?.getAttribute('rel')).toBe('noopener noreferrer');
  });

  it('does not inject raw HTML from message content', () => {
    const { container } = renderAssistantMessage('<img src=x onerror="alert(1)">');

    expect(container.querySelector('img')).toBeNull();
  });

  it('does not load images from Markdown URLs', () => {
    const { container } = renderAssistantMessage(
      '![External result](https://untrusted.example/result.png)'
    );

    expect(container.querySelector('img')).toBeNull();
    expect(container.textContent).toContain('[Image: External result]');
  });

  it('renders Synthesis / Summary answers in a dedicated summary card separate from model cards', () => {
    const answer = [
      '**What the evidence suggests for these findings**',
      [
        '**Synthesis — 3 vessels with significant disease; 3 CTO (Proximal LCx (LCx); Mid LCx (LCx); Mid RCA (RCA)); SYNTAX 23.7 (Intermediate (23-32)); LVEF 55% (preserved) (AI estimates) [1][3]**',
        '- SYNTAX trial notes CABG has been considered standard of care in three-vessel disease [5].',
        '- Intermediate 23.7 does not settle it alone; guidelines give Heart Team Class IC [5].',
      ].join('\n'),
      [
        '**DeepCORO-JEPA — stenoses and physiology — LAD: Proximal LAD 70% (severe) (AI estimates) [1]**',
        '- FREEDOM compared CABG with PCI in diabetic patients with multivessel stenosis [5].',
      ].join('\n'),
      [
        '**DeepCORO-CTO — Proximal LCx, Mid LCx (LCx); Mid RCA (RCA); J-CTO 1 (RCA), intermediate (AI estimates) [1][2]**',
        '- Guidelines recommend CTO-PCI in selected symptomatic patients with ischemia [6].',
      ].join('\n'),
      [
        '**What cannot be decided from this data**',
        '- Multiple or discordant CTO flags (Proximal LCx 89%, Mid LCx 23% (LCx)).',
      ].join('\n'),
      'These are published options, not a recommendation.',
      [
        '**Sources**',
        '5. [2021 ACC/AHA/SCAI Guideline](https://www.ahajournals.org/doi/10.1161/CIR.0000000000001038)',
        '6. [Chronic Total Occlusions](https://pubmed.ncbi.nlm.nih.gov/40649068/)',
      ].join('\n'),
    ].join('\n\n');

    const { container } = renderAssistantMessage(answer, [
      { index: 1, kind: 'model_result', modelName: 'DeepCORO-JEPA' },
      { index: 2, kind: 'model_result', modelName: 'DeepCORO-CTO' },
      { index: 3, kind: 'model_result', modelName: 'DeepCORO-SYNTAX' },
      {
        index: 5,
        kind: 'web_source',
        title: '2021 ACC/AHA/SCAI Guideline',
        url: 'https://www.ahajournals.org/doi/10.1161/CIR.0000000000001038',
      },
      {
        index: 6,
        kind: 'web_source',
        title: 'Chronic Total Occlusions',
        url: 'https://pubmed.ncbi.nlm.nih.gov/40649068/',
      },
    ]);

    const summaryCard = container.querySelector('[data-cy="chat-summary-card"]');
    expect(summaryCard).not.toBeNull();
    expect(summaryCard?.querySelector('[data-cy="chat-summary-badge"]')?.textContent).toBe(
      'Synthesis'
    );
    const pills = Array.from(summaryCard?.querySelectorAll('.chat-summary-pill') || []).map(
      el => el.textContent
    );
    expect(pills).toEqual([
      '3 vessels with significant disease',
      '3 CTO (Proximal LCx (LCx); Mid LCx (LCx); Mid RCA (RCA))',
      'SYNTAX 23.7 (Intermediate (23-32))',
      'LVEF 55% (preserved)',
    ]);
    expect(
      summaryCard?.querySelectorAll('[data-cy="chat-citation-chip"]').length
    ).toBeGreaterThanOrEqual(3);

    const sectionCards = container.querySelectorAll('[data-cy="chat-section-card"]');
    expect(sectionCards).toHaveLength(2);
    expect(sectionCards[0].querySelector('.chat-section-title')?.textContent).toBe('DeepCORO-JEPA');
    expect(sectionCards[1].querySelector('.chat-section-title')?.textContent).toBe('DeepCORO-CTO');

    expect(container.querySelector('[data-cy="chat-caveats-card"]')).not.toBeNull();
    // Its sources are in the references under it.
    expect(container.querySelector('[data-cy="chat-sources-card"]')).toBeNull();
    expect(container.querySelectorAll('[data-cy="chat-reference"]')).toHaveLength(5);
    expect(container.querySelector('.chat-answer-footer')?.textContent).toContain(
      'These are published options, not a recommendation.'
    );
  });

  describe('has one list of its sources', () => {
    const paper = (index: number, title: string, path: string) => ({
      index,
      kind: 'web_source' as const,
      title,
      url: `https://example.org/${path}`,
    });
    const REVIEW = paper(5, 'Myocardial revascularization guideline', 'multivessel');
    const CTO = paper(10, 'CTO PCI consensus', 'cto');
    const text = (root: Element | null, name: string) =>
      Array.from(root?.querySelectorAll(`[data-cy="${name}"]`) ?? []).map(el => el.textContent);
    const answer = (...sources: string[]) =>
      ['**Summary**\n- Guidelines weigh PCI and CABG [5][10].', sources.join('\n')].join('\n\n');
    const LINE_5 = '5. [Myocardial revascularization guideline](https://example.org/multivessel)';
    const LINE_10 = '10. [CTO PCI consensus](https://example.org/cto)';

    it('replaces a Sources card that lists the citations', () => {
      const { container } = renderAssistantMessage(answer('**Sources**', LINE_5, LINE_10), [
        REVIEW,
        CTO,
      ]);
      expect(container.querySelector('[data-cy="chat-sources-card"]')).toBeNull();
      expect(text(container, 'chat-reference')).toHaveLength(2);
      expect(text(container, 'chat-reference-note')).toEqual([]);
      expect(container.querySelectorAll('a')).toHaveLength(2);
    });

    it('moves what only the card said to the reference, and its remark under the list', () => {
      const { container } = renderAssistantMessage(
        answer('**Sources**', `${LINE_5} — Eur Heart J, 2024`, LINE_10, 'Retrieved today.'),
        [REVIEW, { ...CTO, publisher: 'Invented Heart Journal', year: 2023 }]
      );
      expect(container.querySelector('[data-cy="chat-sources-card"]')).toBeNull();
      expect(text(container, 'chat-reference-note').map(note => note?.trim())).toEqual([
        'Eur Heart J, 2024',
      ]);
      expect(
        container.querySelector('[data-cy="chat-reference"][value="5"]')?.textContent
      ).toContain('Eur Heart J, 2024');
      expect(text(container, 'chat-references-remark')[0]).toContain('Retrieved today.');
    });

    it('does not repeat the journal and the year the reference has', () => {
      const { container } = renderAssistantMessage(
        answer('**Sources**', `${LINE_10} — Invented Heart Journal, 2023`),
        [{ ...CTO, publisher: 'Invented heart journal', year: 2023 }]
      );
      expect(text(container, 'chat-reference-note')).toEqual([]);
    });

    it('keeps another address or title of the card with the reference', () => {
      const { container } = renderAssistantMessage(
        answer('**Sources**', '5. [Another title](https://example.org/other_(2))'),
        [REVIEW]
      );
      const note = container.querySelector('[data-cy="chat-reference-note"] a');
      expect(note?.textContent).toBe('Another title');
      expect(note?.getAttribute('href')).toBe('https://example.org/other_(2)');
    });

    it('lists what is no citation apart, and says so', () => {
      const { container } = renderAssistantMessage(
        answer('**Sources**', LINE_5, '6. [Uncited page](https://example.org/uncited)', LINE_10),
        [REVIEW, CTO]
      );
      expect(container.querySelector('[data-cy="chat-sources-card"]')).toBeNull();
      expect(text(container, 'chat-other-sources-title')).toEqual([
        'Other sources written in the answer',
      ]);
      expect(text(container, 'chat-other-source')).toHaveLength(1);
      expect(text(container, 'chat-other-source')[0]).toMatch(/^6\.\s+Uncited page/);
      expect(text(container, 'chat-reference')).toHaveLength(2);
    });

    it('keeps the card of an answer without citations as it is', () => {
      const { container } = renderAssistantMessage(answer('**Sources**', LINE_5));
      expect(container.querySelector('[data-cy="chat-sources-card"]')?.textContent).toBe(
        'Sources5. Myocardial revascularization guideline'
      );
      expect(container.querySelector('.chat-section-subtitle')).toBeNull();
    });

    it.each([
      ['a title and an empty line', `Text [5].\n\n## Sources\n\n${LINE_5}\n\n${LINE_10}\n\nEnd.`],
      [
        'numbers in brackets',
        'Text [5].\n\n**Sources**\n[5] Myocardial revascularization guideline\n\nEnd.',
      ],
    ])('does the same in an answer without cards: %s', (_, markdown) => {
      const { container } = renderAssistantMessage(markdown, [REVIEW, CTO]);
      expect(container.textContent).not.toContain('Sources');
      expect(container.textContent).toContain('End.');
      // Once in the list; the mark has a shorter name.
      expect(container.textContent?.split(REVIEW.title)).toHaveLength(2);
      expect(text(container, 'chat-citation-name').map(name => name?.trim())).toEqual([
        'Myocardial revascularization',
      ]);
      expect(text(container, 'chat-reference')).toHaveLength(2);
    });

    it('reads a link over two lines and a reference link', () => {
      const { container } = renderAssistantMessage(
        answer(
          '**Sources**',
          '5. [Myocardial revascularization guideline](',
          '  https://example.org/multivessel)',
          '10. [CTO PCI consensus][c] — see [more][m]',
          '',
          '[c]: https://example.org/cto',
          '[m]: https://example.org/more'
        ),
        [REVIEW, CTO]
      );
      expect(container.querySelector('[data-cy="chat-sources-card"]')).toBeNull();
      expect(text(container, 'chat-reference-note').map(note => note?.trim())).toEqual([
        'see more',
      ]);
      expect(
        container.querySelector('[data-cy="chat-reference-note"] a')?.getAttribute('href')
      ).toBe('https://example.org/more');
    });

    it('says the colour of each kind when both are cited', () => {
      const model = { index: 1, kind: 'model_result' as const, modelName: 'DeepCORO-JEPA' };
      const { container } = renderAssistantMessage('A [1][5].', [model, REVIEW]);
      expect(text(container, 'chat-citation-key')).toEqual(['AI model resultPublished source']);
      const { container: one } = renderAssistantMessage('A [5].', [REVIEW]);
      expect(text(one, 'chat-citation-key')).toEqual([]);
    });
  });

  it('renders findings_summary lead Summary section in its own summary card', () => {
    const summaryText = [
      '**Summary**\n- Proximal LAD 70% severe with LCx and RCA CTO flags; SYNTAX 23.7, LVEF 55% [1][2]',
      '**Coronary findings**\n- LAD: proximal LAD 70% severe [1]',
      '**Limitations that apply here**\n- Estimates do not replace invasive measurement.',
      '_AI model estimates for clinician review._',
    ].join('\n\n');

    const { container } = renderAssistantMessage(summaryText, [
      { index: 1, kind: 'model_result', modelName: 'DeepCORO-JEPA' },
      { index: 2, kind: 'model_result', modelName: 'DeepCORO-SYNTAX' },
    ]);

    expect(container.querySelector('[data-cy="chat-summary-badge"]')?.textContent).toBe('Summary');
    expect(container.querySelectorAll('[data-cy="chat-section-card"]')).toHaveLength(1);
    expect(container.querySelectorAll('[data-cy="chat-caveats-card"]')).toHaveLength(1);
  });
  it('recognises a French Résumé heading, alone or with pills', () => {
    // Codex review of #539: "\b" after "é" never matched, so Résumé fell back to plain Markdown.
    for (const heading of ['**Résumé**', '**Résumé — FEVG 55 %**']) {
      const { container, unmount } = renderAssistantMessage(
        `${heading}\n- Sténose IVA proximale 70 %.`
      );
      expect(container.querySelector('[data-cy="chat-summary-badge"]')?.textContent).toBe('Résumé');
      unmount();
    }
  });

  it('keeps further paragraphs of a summary in the summary card, before the next card', () => {
    // Codex review of #539: the second paragraph was shown under every card.
    const { container } = renderAssistantMessage(
      '**Summary**\nInitial finding.\n\nAdditional explanation.\n\n**Limitations**\nCaution.'
    );

    const summary = container.querySelector('[data-cy="chat-summary-card"]');
    expect(summary?.textContent).toContain('Additional explanation.');
    expect(container.querySelector('[data-cy="chat-caveats-card"]')?.textContent).not.toContain(
      'Additional explanation.'
    );
    expect(container.querySelector('.chat-answer-footer')).toBeNull();
  });

  it('resolves a reference-style link whose definition is in another block', () => {
    // Codex review of #539: each card is its own Markdown document.
    const { container } = renderAssistantMessage(
      '**Summary**\nSee [guideline][acc].\n\n**Limitations**\nCaution.\n\n[acc]: https://example.org/guideline'
    );

    const link = container.querySelector('[data-cy="chat-summary-card"] a');
    expect(link?.getAttribute('href')).toBe('https://example.org/guideline');
    expect(container.textContent).not.toContain('[acc]');
  });
});

describe('MessageBubble clinical cards', () => {
  const management = {
    type: 'management',
    summary: ['Procedure for the lesion [1]', 'Drug A and drug B [2]'],
    strategy: ['Within 24 h [1]'],
    medications: [
      { drug: 'Drug A', loading_dose: 'X mg', maintenance: 'Y mg daily', duration: '12 months' },
      { drug: 'Drug B', maintenance: 'Z mg daily', notes: 'alternative C if contraindicated' },
    ],
    checks: ['If condition, then other drug'],
  };
  const dictation = {
    type: 'dictation',
    title: 'Dictation',
    sections: [
      { label: 'Indication', body: '50-year-old man.' },
      { label: 'Recommendations', body: '1. Procedure.\n2. Drug A X mg.' },
    ],
    footer: 'Draft for review.',
  };
  const text =
    '**Summary**\n- Procedure for the lesion [1]\n\n**Sources**\n1. [One](https://example.org/1)\n2. [Two](https://example.org/2)\n\n' +
    '```cardio-card\n' +
    JSON.stringify(management) +
    '\n```\n\n---\n\n**Dictation**\n\n**Indication:** 50-year-old man.\n\n```cardio-card\n' +
    JSON.stringify(dictation) +
    '\n```';
  const citations = [
    { index: 1, kind: 'web_source' as const, title: 'One', url: 'https://example.org/1' },
    { index: 2, kind: 'web_source' as const, title: 'Two', url: 'https://example.org/2' },
  ];

  it('renders a recommendation card with a medications table and a dictation card', () => {
    const { container } = renderAssistantMessage(text, citations);
    const recommendation = container.querySelector('[data-cy="chat-recommendation-card"]');
    expect(recommendation).not.toBeNull();
    expect(
      recommendation?.querySelector('[data-cy="chat-recommendation-summary"]')?.textContent
    ).toContain('Procedure for the lesion');
    const rows = recommendation?.querySelectorAll('[data-cy="chat-medication-row"]');
    expect(rows).toHaveLength(2);
    expect(rows?.[0].textContent).toContain('X mg');
    // A dose that is not given is left out, not shown empty.
    expect(rows?.[1].textContent).not.toContain('Loading dose');
    expect(recommendation?.querySelector('[data-cy="chat-recommendation-checks"]')).not.toBeNull();
    const dictationCard = container.querySelector('[data-cy="chat-dictation-card"]');
    expect(dictationCard?.textContent).toContain('Recommendations');
    expect(dictationCard?.querySelector('[data-cy="chat-dictation-copy"]')).not.toBeNull();
    // One list for the text and its cards.
    expect(container.querySelectorAll('[data-cy="chat-reference"]')).toHaveLength(2);
    expect(container.querySelectorAll('details summary')).toHaveLength(2);
    expect(container.textContent).not.toContain('Sources');
    // The card blocks are never shown as code.
    expect(container.textContent).not.toContain('cardio-card');
    expect(container.textContent).not.toContain('"type"');
  });

  // Review vw-prov2, 1: the text around a card is not drawn, and a dictation is copied alone.
  it.each([
    "Résultat provisoire : 6 séries lues sur 14. Le résultat final suivra quand l'examen sera complet.",
    'Provisional result: 6 of 14 series read. The final result will follow when the exam is complete.',
  ])('says on each card, and in the copied dictation, that it is from: %s', async notice => {
    const writeText = jest.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    const block = (card: object) =>
      `\`\`\`cardio-card\n${JSON.stringify({ ...card, notice })}\n\`\`\``;
    const { container } = renderAssistantMessage(
      `${notice}\n\nPlan.\n\n${block(management)}\n\n---\n\nDictation.\n\n${block(dictation)}`
    );
    const notices = [...container.querySelectorAll('[data-cy="chat-card-notice"]')];
    expect(notices.map(one => one.textContent)).toEqual([notice, notice]);
    expect(notices[0].closest('[data-cy="chat-recommendation-card"]')).not.toBeNull();
    expect(notices[1].closest('[data-cy="chat-dictation-card"]')).not.toBeNull();
    await act(async () => {
      fireEvent.click(container.querySelector('[data-cy="chat-dictation-copy"]')!);
    });
    expect(writeText.mock.calls[0][0]).toMatch(`Dictation\n\n${notice}\n\nIndication:`);

    // A card from final results says nothing.
    const { container: final } = renderAssistantMessage(text, citations);
    expect(final.querySelector('[data-cy="chat-card-notice"]')).toBeNull();
  });

  // As Python writes it: every accent is escaped.
  const ascii = (value: unknown) =>
    JSON.stringify(value).replace(
      /[^\x20-\x7e]/g,
      letter => `\\u${letter.charCodeAt(0).toString(16).padStart(4, '0')}`
    );
  const flagged = 'Cx légère ~20 % (signalée par le modèle, à vérifier)';

  it.each([
    ['dictation', { sections: [{ label: 'Cx', body: flagged }] }],
    ['management', { summary: [flagged], checks: [flagged] }],
    [
      'question',
      {
        id: 'q',
        questions: [{ question: flagged, options: [{ label: 'x', description: flagged }] }],
      },
    ],
  ])('shows a %s card without the flag of the model', (type, fields) => {
    const card = ascii({ type, ...fields });
    expect(card).toContain('\\u00e9');
    const { container } = renderAssistantMessage(
      `Texte.\n\n\`\`\`cardio-card\n${card}\n\`\`\``,
      undefined,
      'q'
    );
    // In each of its places.
    expect(container.textContent?.split('Cx légère ~20 %').length).toBe(
      type === 'dictation' ? 2 : 3
    );
    expect(container.textContent).not.toContain('par le modèle');
  });

  it('keeps a card whose text ends in an open quote', () => {
    const card =
      '{"type":"dictation","sections":[{"label":"A","body":"mot avec la mention « signalée par le modèle, à vérifier"}]}';
    const { container } = renderAssistantMessage(`\`\`\`cardio-card\n${card}\n\`\`\``);
    expect(container.querySelector('[data-cy="chat-dictation-card"]')?.textContent).toContain(
      'mot avec la mention « signalée par le modèle, à vérifier'
    );
  });

  it('falls back to Markdown when a card block cannot be read', () => {
    const { container } = renderAssistantMessage(
      '**Summary**\n- a\n\n```cardio-card\n{not json\n```'
    );
    expect(container.querySelector('[data-cy="chat-recommendation-card"]')).toBeNull();
    expect(container.textContent).toContain('a');
    expect(container.textContent).not.toContain('not json');
  });
});
