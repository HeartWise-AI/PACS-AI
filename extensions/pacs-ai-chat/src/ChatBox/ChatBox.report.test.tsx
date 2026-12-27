import React, { useState } from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import HotkeysManager from '@ohif/core/src/classes/HotkeysManager';
import orchestratorRepository from '@pacs-ai/extension-core/src/api/orchestratorRepository';
import templatesRepository from '@pacs-ai/extension-core/src/api/reportTemplatesRepository';
import { setUpReportStrings } from '@pacs-ai/extension-core/src/reportTemplates/testUtils/i18n';
import coro from '@pacs-ai/extension-core/src/reportTemplates/testUtils/coro.json';
import ChatBox from './ChatBox';
import { setTestLocale } from './testUtils/chatBoxTranslation';
import type { Message } from './types';

// ".coro" in the chat: questions, then a report card. The report was made by api-pacs from
// invented results (testUtils/coro.json).

jest.mock('react-i18next', () => ({
  useTranslation: () => require('./testUtils/chatBoxTranslation').useTranslationMock(),
}));
jest.mock('@pacs-ai/extension-core/src/api/orchestratorRepository', () => ({
  __esModule: true,
  default: {
    CreateThread: jest.fn(),
    CreateMessage: jest.fn(),
    UploadDicomPayload: jest.fn(),
    ListChatThreads: jest.fn(),
    GetChatThreadHistory: jest.fn(),
    GetChatProgress: jest.fn(),
  },
}));
jest.mock('@pacs-ai/extension-core/src/api/reportTemplatesRepository', () => ({
  __esModule: true,
  default: { List: jest.fn(), Render: jest.fn() },
}));
jest.mock('@pacs-ai/extension-core/src/hooks/useStudyContext', () => ({
  __esModule: true,
  default: () => ({ selectedModalities: {} }),
}));
jest.mock('../seriesSelection/SelectSeriesModal', () => ({
  __esModule: true,
  default: () => null,
}));
let mockStudy: string | null = '2.25.4242';
jest.mock('./utils/getOpenStudyContext', () => ({
  ...jest.requireActual('./utils/getOpenStudyContext'),
  getOpenStudyContext: () =>
    mockStudy && { studyInstanceUID: mockStudy, modality: 'XA', seriesInstanceUIDs: [] },
}));

const chatApi = orchestratorRepository as jest.Mocked<typeof orchestratorRepository>;
const templates = templatesRepository as jest.Mocked<typeof templatesRepository>;
const clone = (value: unknown) => JSON.parse(JSON.stringify(value));
const { content: _content, ...listed } = coro.template;
const other = {
  ...listed,
  id: 't2',
  dotPhrase: '.conge',
  name: { fr: 'Congé', en: '' },
  languages: ['fr'],
};

let config: unknown;
let writeText: jest.Mock;

beforeEach(() => {
  jest.resetAllMocks();
  setUpReportStrings('fr');
  setTestLocale('fr');
  mockStudy = '2.25.4242';
  config = (window as any).config;
  (window as any).config = { reportTemplates: { enabled: true } };
  Element.prototype.scrollIntoView = jest.fn();
  writeText = jest.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  chatApi.CreateThread.mockResolvedValue({ success: true, data: { thread_id: 'thread-1' } } as any);
  chatApi.ListChatThreads.mockResolvedValue({ success: true, data: { threads: [] } } as any);
  templates.List.mockResolvedValue(clone([listed, other]));
  templates.Render.mockImplementation(async (_id, _study, answers) =>
    clone(Object.keys(answers).length ? coro.filled : coro.asked)
  );
});
afterEach(() => {
  (window as any).config = config;
  window.localStorage.clear();
});

function Chat({ isOpen = true }: { isOpen?: boolean }) {
  const [messages, setMessages] = useState<Message[]>([]);
  return (
    <ChatBox
      servicesManager={{ services: {} }}
      isOpen={isOpen}
      onClose={() => {}}
      messages={messages}
      onMessagesChange={setMessages}
      onClearChat={() => setMessages([])}
    />
  );
}

const input = () => document.querySelector<HTMLTextAreaElement>('[data-cy="chat-input"]')!;
const type = (value: string) => fireEvent.change(input(), { target: { value } });
const enter = () => fireEvent.keyDown(input(), { key: 'Enter' });
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const card = () => document.querySelector<HTMLElement>('[data-cy="chat-report-card"]')!;
const line = (label: string) =>
  within(card())
    .getAllByRole('listitem')
    .find(item => item.textContent?.startsWith(label))!;

const plain = (text: string | null) => (text ?? '').replace(/[\u00a0\u202f]/g, ' ');
/** The filled report, its values of 22 December, a model of which has a newer run. */
function withNewerRun(model: string, newerRun: Record<string, string>) {
  const report = clone(coro.filled);
  report.sections
    .flatMap(section => section.sentences)
    .flatMap(sentence => [sentence.source, ...sentence.sources])
    .filter(source => source.modelName)
    .forEach(source => {
      source.completedAt = '2026-12-22T15:04:00Z';
      if (source.modelName === model) {
        source.newerRun = { modelVersion: source.modelVersion, ...newerRun };
      }
    });
  return report;
}
async function copied(): Promise<string> {
  await act(async () => {
    fireEvent.click(button(/^Copi(er|é)$/));
  });
  return writeText.mock.calls[writeText.mock.calls.length - 1][0];
}

async function start() {
  const view = render(<Chat />);
  await act(async () => {});
  type('.coro');
  await screen.findByRole('option');
  await act(async () => {
    enter();
  });
  return view;
}
async function toCard() {
  await start();
  await act(async () => {
    fireEvent.click(button('Passer'));
  });
  await waitFor(() => expect(card()).not.toBeNull());
}

describe('the chat around a report', () => {
  it('is never wider than the window', async () => {
    render(<Chat />);
    await act(async () => {});
    const panel = input().closest<HTMLElement>('.fixed')!;
    expect(panel.style.width).toBe('400px');
    // 32 px on its right, 8 px on its left.
    expect(panel.style.right).toBe('32px');
    expect(panel.style.maxWidth).toBe('calc(100vw - 40px)');
  });

  it.each([
    ['fr', 'Écrivez votre message…', 'Aucun message'],
    ['en-US', 'Type your message...', 'No messages yet'],
    ['es', 'Escriba su mensaje…', 'Aún no hay mensajes'],
    ['de', 'Nachricht schreiben…', 'Noch keine Nachrichten'],
    ['ar', 'اكتب رسالتك…', 'لا توجد رسائل بعد'],
  ])('speaks the language of the app (%s)', async (locale, placeholder, empty) => {
    setTestLocale(locale);
    render(<Chat />);
    await act(async () => {});
    expect(screen.getByPlaceholderText(placeholder)).not.toBeNull();
    expect(screen.getByText(empty)).not.toBeNull();
    // Every string of the chat has words: no key is shown.
    expect(document.body.innerHTML).not.toMatch(/Chat(Title|Empty|Input|Add|Close|Start)[A-Z]?\w*/);
  });
});

describe('a dot phrase', () => {
  it('is an ordinary message while the feature is off', async () => {
    (window as any).config = {};
    render(<Chat />);
    await act(async () => {});
    type('.coro');
    await act(async () => {
      enter();
    });
    expect(templates.List).not.toHaveBeenCalled();
    expect(chatApi.CreateMessage).toHaveBeenCalledTimes(1);
  });

  it('offers the matching templates; arrows, Enter and Escape act on the list', async () => {
    render(<Chat />);
    await act(async () => {});
    type('.');
    const options = await screen.findAllByRole('option');
    expect(options.map(option => option.textContent)).toEqual([
      '.congeCongé',
      '.coroCoronarographie diagnostique',
    ]);
    fireEvent.keyDown(input(), { key: 'ArrowDown' });
    expect(options[1].getAttribute('aria-selected')).toBe('true');
    expect(input().getAttribute('aria-activedescendant')).toBe(options[1].id);
    fireEvent.keyDown(input(), { key: 'Escape' });
    expect(screen.queryByRole('option')).toBeNull();
    type('.cor');
    expect(screen.getAllByRole('option')).toHaveLength(1);
    type('bonjour .coro');
    expect(screen.queryByRole('option')).toBeNull();
    type('.coro');
    await act(async () => {
      enter();
    });
    expect(templates.Render).toHaveBeenCalledWith('builtin-coro', '2.25.4242', {});
    expect(input().value).toBe('');
    expect(chatApi.CreateMessage).not.toHaveBeenCalled();
  });

  it('typed before the list is there is not sent to the chat', async () => {
    let answer: (list: any) => void = () => {};
    templates.List.mockReturnValue(new Promise(resolve => (answer = resolve)));
    render(<Chat />);
    await act(async () => {});
    type('.coro');
    enter();
    expect(chatApi.CreateMessage).not.toHaveBeenCalled();
    expect(input().value).toBe('.coro');
    await act(async () => answer(clone([listed])));
    await act(async () => {
      enter();
    });
    expect(templates.Render).toHaveBeenCalledTimes(1);
  });

  it('is not sent to the chat when the list cannot be read', async () => {
    templates.List.mockRejectedValue({ status: 503 });
    render(<Chat />);
    await act(async () => {});
    for (const phrase of ['.coro', '.coro ']) {
      type(phrase);
      await act(async () => {
        enter();
      });
      expect(chatApi.CreateMessage).not.toHaveBeenCalled();
      expect(input().value).toBe(phrase);
      expect(screen.getByRole('alert').textContent).toContain('ne peuvent pas être lus');
    }
    // Enter reads the list again.
    templates.List.mockResolvedValue(clone([listed]));
    await act(async () => {
      enter();
    });
    expect(screen.queryByRole('alert')).toBeNull();
    await act(async () => {
      enter();
    });
    expect(templates.Render).toHaveBeenCalledTimes(1);
    expect(chatApi.CreateMessage).not.toHaveBeenCalled();
  });

  it('works when the chat backend is down, and needs an open exam', async () => {
    chatApi.CreateThread.mockRejectedValue({ status: 401, message: 'down' });
    mockStudy = null;
    await start();
    expect(card().textContent).toContain('Ouvrez d’abord un examen'.replace('’', "'"));
    expect(templates.Render).not.toHaveBeenCalled();
  });
});

describe('the questions of a template', () => {
  it('are asked on a card, and the answers fill the report', async () => {
    await start();
    expect(screen.getByRole('group', { name: "Voie d'abord" })).not.toBeNull();
    fireEvent.click(button('radiale droite'));
    fireEvent.click(
      within(screen.getByRole('group', { name: 'Recommandation' })).getByText('Autre…')
    );
    fireEvent.change(screen.getByRole('textbox', { name: /Recommandation/ }), {
      target: { value: '  Suivi  en clinique ' },
    });
    await act(async () => {
      fireEvent.click(button('Continuer'));
    });
    expect(templates.Render).toHaveBeenLastCalledWith('builtin-coro', '2.25.4242', {
      access: { option: 'right-radial' },
      treatment: { text: 'Suivi en clinique' },
    });
    expect(card()).not.toBeNull();
    expect(document.activeElement).toBe(input());
    expect(chatApi.CreateMessage).not.toHaveBeenCalled();
  });

  it('wait while a question of the assistant is open', async () => {
    const question = {
      type: 'question',
      id: 'q-1',
      questions: [{ id: 'a', question: 'Pourquoi ?', options: [{ label: 'Douleur' }] }],
    };
    chatApi.ListChatThreads.mockResolvedValue({
      success: true,
      data: { threads: [{ thread_id: 'thread-1', title: 'Bilan', message_count: 2 }] },
    } as any);
    chatApi.GetChatThreadHistory.mockResolvedValue({
      success: true,
      data: {
        thread_id: 'thread-1',
        messages: ['Analyse', `\`\`\`cardio-card\n${JSON.stringify(question)}\n\`\`\``].map(
          (content, i) => ({
            message_id: `m${i}`,
            role: i ? 'assistant' : 'user',
            content,
            created_at: '2026-12-20T10:00:00',
          })
        ),
        feedback: [],
      },
    } as any);
    render(<Chat />);
    await act(async () => {});
    // The list stays closed and the phrase is held, like any text, until the question is answered.
    expect(button('Douleur')).not.toBeNull();
    type('.');
    await act(async () => {});
    expect(screen.queryByRole('option')).toBeNull();
    type('.coro');
    enter();
    expect(templates.Render).not.toHaveBeenCalled();
    expect(input().value).toBe('.coro');
    expect(button('Douleur')).not.toBeNull();
    expect(document.querySelector('[data-cy="chat-question-hint"]')).not.toBeNull();
    expect(chatApi.CreateMessage).not.toHaveBeenCalled();
  });

  const answered = () => {
    const report = clone(coro.asked);
    report.pending = report.pending.filter((question: any) => question.id !== 'access');
    return report;
  };

  it('left without an answer hold the confirmation until they are answered or skipped', async () => {
    templates.Render.mockImplementation(async (_id, _study, answers) =>
      Object.values(answers).some((answer: any) => answer.skipped)
        ? clone(coro.filled)
        : Object.keys(answers).length
          ? answered()
          : clone(coro.asked)
    );
    await start();
    fireEvent.click(button('radiale droite'));
    await act(async () => {
      fireEvent.click(button('Continuer'));
    });
    expect(card().textContent).toContain('à préciser');
    expect(button('Tout confirmer')).toHaveProperty('disabled', true);
    fireEvent.click(button('Tout confirmer'));
    expect(card().textContent).toContain('Brouillon');
    expect(card().textContent).toContain('Répondez aux questions');
    fireEvent.click(button('Répondre'));
    expect(screen.queryByRole('button', { name: 'radiale droite' })).toBeNull();
    fireEvent.click(button('sans complication'));
    await act(async () => {
      fireEvent.click(button('Passer'));
    });
    expect(templates.Render).toHaveBeenLastCalledWith('builtin-coro', '2.25.4242', {
      access: { option: 'right-radial' },
      complication: { option: 'none' },
      treatment: { skipped: true },
      antiplatelet: { skipped: true },
    });
    fireEvent.click(button('Tout confirmer'));
    expect(card().textContent).not.toContain('Brouillon');
  });

  it('can also be settled in the text, and later answers never move an edit to another line', async () => {
    templates.Render.mockImplementation(async (_id, _study, answers) => {
      if (!Object.keys(answers).length) {
        return clone(coro.asked);
      }
      if (Object.keys(answers).length === 1) {
        return answered();
      }
      // An answer added a line before the others.
      const report = clone(coro.filled);
      const [first] = report.sections[1].sentences;
      report.sections[1].sentences = [
        { ...first, label: { fr: 'Nouvelle', en: 'New' } },
        ...report.sections[1].sentences,
      ].map((sentence, index) => ({ ...sentence, id: `findings.${index + 1}` }));
      return report;
    });
    await start();
    fireEvent.click(button('radiale droite'));
    await act(async () => {
      fireEvent.click(button('Continuer'));
    });
    fireEvent.click(button('Modifier'));
    fireEvent.change(screen.getByRole('textbox', { name: 'Modifier : IVA' }), {
      target: { value: 'sténose revue' },
    });
    fireEvent.click(button('Terminé'));
    fireEvent.click(button('Répondre'));
    await act(async () => {
      fireEvent.click(button('Passer'));
    });
    expect(line('IVA').textContent).toContain('sténose revue');
    expect(line('Tronc commun').textContent).not.toContain('sténose revue');
    expect(line('Cx').textContent).not.toContain('sténose revue');
  });

  it('that fail to load can be tried again', async () => {
    templates.Render.mockRejectedValueOnce({ status: 503 });
    await start();
    expect(within(card()).getByRole('alert').textContent).toContain('ne peuvent pas être lus');
    await act(async () => {
      fireEvent.click(button('Réessayer'));
    });
    expect(button('radiale droite')).not.toBeNull();
  });

  it('a report of another exam is refused', async () => {
    templates.Render.mockResolvedValue({ ...clone(coro.filled), studyInstanceUID: '9.9' });
    await start();
    expect(within(card()).getByRole('alert')).not.toBeNull();
    expect(card().textContent).not.toContain('IVA');
  });
});

describe('the report card', () => {
  it('shows each line with its source; predicted physiology alone, in its colour', async () => {
    await toCard();
    expect(
      within(card())
        .getAllByRole('heading')
        .map(item => item.textContent)
    ).toEqual([
      'Coronarographie diagnostique',
      'Procédure',
      'Résultats',
      'Conclusion',
      'Recommandation',
    ]);
    expect(line('IVA').textContent?.replace(/\u00a0/g, ' ')).toContain(
      'IVA : proximale sévère ~80 %, puis moyenne légère à modérée ~40 %'
    );
    expect(line('IVA').textContent).toContain('DeepCORO-JEPA');
    expect(line('Coronarographie par voie').dataset.kind).toBe('question');
    const rule = line('Maladie coronarienne de 3 vaisseaux avec atteinte du tronc commun');
    expect(rule.dataset.kind).toBe('rule');
    const physiology = card().querySelectorAll('[data-kind="predicted"]');
    expect(physiology).toHaveLength(1);
    expect(physiology[0].textContent).toMatch(/^Physiologie prédite \(IVA\) : /);
    expect(physiology[0].textContent).not.toMatch(/sévère/i);
  });

  it('writes "non évalué" for a value nobody gave', async () => {
    templates.Render.mockResolvedValue(clone(coro.singleVessel));
    await start();
    const missing = card().querySelectorAll('[data-state="not_assessed"]');
    expect(missing).toHaveLength(1);
    expect(missing[0].textContent).toContain('non évalué');
  });

  it('is confirmed once; writing to the exam is not possible yet', async () => {
    await toCard();
    expect(card().textContent).toContain('Brouillon');
    fireEvent.click(button('Tout confirmer'));
    expect(card().textContent).not.toContain('Brouillon');
    expect(screen.queryByRole('button', { name: 'Tout confirmer' })).toBeNull();
    const write = button("Écrire dans l'examen");
    expect(write.getAttribute('aria-disabled')).toBe('true');
    expect(write.title).toBe('Bientôt');
    const calls = templates.Render.mock.calls.length;
    fireEvent.click(write);
    expect(templates.Render).toHaveBeenCalledTimes(calls);
    expect(chatApi.CreateMessage).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(input());
  });

  it('an edited line belongs to the user, in both languages, and the report is a draft again', async () => {
    await toCard();
    fireEvent.click(button('Tout confirmer'));
    fireEvent.click(button('Modifier'));
    fireEvent.change(screen.getByRole('textbox', { name: 'Modifier : IVA' }), {
      target: { value: 'sténose ~70 % ' },
    });
    fireEvent.change(screen.getByRole('textbox', { name: 'Modifier : Dominance' }), {
      target: { value: '' },
    });
    fireEvent.click(button('Terminé'));
    expect(card().textContent).toContain('Brouillon');
    expect(line('IVA').dataset.kind).toBe('you');
    expect(line('IVA').textContent).toContain('Modifié par vous');
    expect(line('IVA').textContent).not.toContain('DeepCORO');
    expect(line('Dominance')).toBeUndefined();
    expect(document.querySelector('[data-cy="chat-report-left-out"]')?.textContent).toBe(
      'Lignes retirées : Dominance (retirée à la relecture)'
    );
    fireEvent.click(button('English'));
    expect(line('LAD').textContent?.replace(/\u00a0/g, ' ')).toContain('sténose ~70 %');
    expect(line('LCx').textContent).toContain('mid severe');
  });

  describe('with a conclusion of several lines', () => {
    const NOTE = {
      fr: 'Fonction VG normale.\nNote : fraction inventée, à vérifier',
      en: 'Normal LV function.\nNote: invented fraction, to verify',
    };
    const PHYSIOLOGY = coro.filled.sections[1].sentences.find(({ id }) => id === 'findings.6')!.text
      .fr;
    const field = () =>
      screen.getAllByRole<HTMLTextAreaElement>('textbox', { name: 'Modifier : Conclusion' })[0];
    const shown = () =>
      [...card().querySelectorAll<HTMLElement>('.chat-report-text')].find(text =>
        plain(text.textContent).includes('Note')
      )!;
    const write = (value: string) => fireEvent.change(field(), { target: { value } });
    /** Dictation or a paste that the browser does not hold to maxLength; the caret is after it. */
    const paste = (added: string, at: number, caret: number | null = at + added.length) => {
      const { value } = field();
      fireEvent.change(field(), {
        target: {
          value: value.slice(0, at) + added + value.slice(at),
          ...(caret === null ? {} : { selectionStart: caret, selectionEnd: caret }),
        },
      });
    };
    const lengths = () => card().querySelectorAll('[data-cy="chat-report-length"]');
    const said = () =>
      within(card())
        .queryAllByRole('alert')
        .map(alert => plain(alert.textContent))
        .filter(Boolean);
    async function open(text: { fr?: string; en?: string } = NOTE) {
      const report = clone(coro.filled);
      report.sections[2].sentences[0].label = undefined;
      report.sections[2].sentences[0].text = text;
      templates.Render.mockResolvedValue(report);
      return start();
    }

    it('shows its line breaks, with a label or without, and copies them', async () => {
      await open();
      expect(plain(shown().textContent)).toBe(NOTE.fr);
      const texts = card().querySelectorAll('.chat-report-text');
      expect(texts).toHaveLength(within(card()).getAllByRole('listitem').length);
      texts.forEach(text => {
        expect(getComputedStyle(text).whiteSpace).toBe('pre-line');
        // A long word or address goes on the next line, not out of the card.
        expect(getComputedStyle(text).overflowWrap).toBe('anywhere');
      });
      expect(await copied()).toContain(NOTE.fr);
      fireEvent.click(button('English'));
      expect(plain(shown().textContent)).toBe(NOTE.en);
    });

    it('keeps its line breaks when it is edited', async () => {
      await open();
      fireEvent.click(button('Modifier'));
      expect(field().value).toBe(NOTE.fr);
      write(`  ${NOTE.fr.replace('normale', 'normale  basse')} \n\nSuivi. \n`);
      fireEvent.click(button('Terminé'));
      const edited = 'Fonction VG normale basse.\nNote : fraction inventée, à vérifier\n\nSuivi.';
      expect(plain(shown().textContent)).toBe(edited);
      expect(await copied()).toContain(`\n${edited}\n`);
      fireEvent.click(button('Modifier'));
      expect(field().value).toBe(edited);
    });

    it('takes a break or a space at either end of the text of a model, key by key', async () => {
      await open();
      fireEvent.click(button('Modifier'));
      const keys = ['\n', '\nS', '\n', '\n\n', '\n', ' ', ' b', ' '].map(end => NOTE.fr + end);
      for (const value of [...keys, `\n${NOTE.fr}`, ` ${NOTE.fr}`]) {
        write(value);
        expect(field().value).toBe(value);
      }
      write(`${NOTE.fr}\nSuivi.`);
      fireEvent.click(button('Terminé'));
      expect(plain(shown().textContent)).toBe(`${NOTE.fr}\nSuivi.`);
    });

    it('stays the text of the model when only spaces were typed', async () => {
      await open();
      fireEvent.click(button('Modifier'));
      write(NOTE.fr.split('\n').join(' \n'));
      fireEvent.change(screen.getByRole('textbox', { name: /^Modifier : Physiologie prédite/ }), {
        target: { value: `${PHYSIOLOGY.replace('FFR prédite', 'FFR  prédite')}\n` },
      });
      fireEvent.click(button('Terminé'));
      expect(card().textContent).not.toContain('Modifié par vous');
      expect(line('Physiologie prédite').dataset.kind).toBe('predicted');
      expect(line('Physiologie prédite').textContent).toContain('ne remplace pas une mesure');
      fireEvent.click(button('English'));
      expect(plain(shown().textContent)).toBe(NOTE.en);
    });

    it.each([
      ['U+2028', '\u2028'],
      ['U+2029', '\u2029'],
      ['a vertical tab', '\v'],
      ['a form feed', '\f'],
    ])('keeps a pasted line break written as %s', async (_name, lineBreak) => {
      await open();
      fireEvent.click(button('Modifier'));
      const wide = ['a'.repeat(42), 'b'.repeat(42)];
      write(wide.join(lineBreak));
      expect(field().rows).toBe(2);
      write(`FE revue.${lineBreak}Note : à vérifier`);
      fireEvent.click(button('Terminé'));
      expect(plain(shown().textContent)).toBe('FE revue.\nNote : à vérifier');
    });

    it.each([
      ['CRLF', '\r\n'],
      ['CR', '\r'],
    ])('reads the line breaks of the service written as %s', async (_name, lineBreak) => {
      const rows = ['a'.repeat(42), 'b'.repeat(42)];
      const read = rows.join('\n');
      await open({ fr: rows.join(lineBreak), en: 'c' });
      const text = await copied();
      expect(text).toContain(`\n${read}\n`);
      expect(text).not.toContain('\r');
      fireEvent.click(button('Modifier'));
      expect(field().rows).toBe(2);
      write(`${field().value} plus`);
      write(read);
      fireEvent.click(button('Terminé'));
      expect(card().textContent).not.toContain('Modifié par vous');
    });

    it.each([
      ['CRLF', '\r\n'],
      ['CR', '\r'],
    ])('counts and limits a text of the service with %s as it is read', async (_n, lineBreak) => {
      const lines = [...Array(3000).fill(''), 'Fonction VG normale.', 'Sténose de 95 %.', 'Suivi.'];
      const read = `Note${lines.join('\n')}`;
      await open({ fr: read.replace(/\n/g, lineBreak), en: 'c' });
      fireEvent.click(button('Modifier'));
      expect(Number(field().dataset.max)).toBe(read.length + 1000);
      expect(lengths()).toHaveLength(0);
      // Before the text, more than there is room for.
      paste(`Antécédents : ${'x'.repeat(1500)}`, 0);
      expect(field().value).toHaveLength(read.length + 1000);
      expect(field().value.endsWith(read)).toBe(true);
    });

    it('has a row for each line, and scrolls when it is long', async () => {
      await open();
      fireEvent.click(button('Modifier'));
      write('A.\nB.\n\nC.');
      expect(field().rows).toBe(4);
      write('a'.repeat(43));
      expect(field().rows).toBe(2);
      write('a'.repeat(4000));
      expect(field().rows).toBe(12);
      write('\n'.repeat(4000));
      expect(field().rows).toBe(12);
    });

    it('is still being edited when the chat is closed and opened again', async () => {
      const { rerender } = await open({ fr: 'à préciser', en: 'to be specified' });
      fireEvent.click(button('Modifier'));
      write(' \n \n');
      rerender(<Chat isOpen={false} />);
      expect(card()).toBeNull();
      await act(async () => rerender(<Chat />));
      // Nothing to confirm or to copy yet, and what was typed is still there.
      expect(screen.queryByRole('button', { name: 'Tout confirmer' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Copier' })).toBeNull();
      expect(field().value).toBe(' \n \n');
      fireEvent.click(button('Terminé'));
      expect(document.querySelector('[data-cy="chat-report-left-out"]')?.textContent).toContain(
        'Conclusion (retirée à la relecture)'
      );
    });

    it('without any text is not shown, and does not break the card', async () => {
      const report = clone(coro.filled);
      report.sections[2].sentences[0].text = undefined;
      report.sections[2].sentences[1].text = null;
      templates.Render.mockResolvedValue(report);
      await start();
      expect(line('IVA')).not.toBeUndefined();
      fireEvent.click(button('Modifier'));
      expect(screen.getByRole('textbox', { name: 'Modifier : IVA' })).not.toBeNull();
    });

    it('is removed when only blank lines are left', async () => {
      await open();
      fireEvent.click(button('Modifier'));
      write(' \n \n');
      fireEvent.click(button('Terminé'));
      expect(card().textContent).not.toContain('Fonction VG');
      expect(document.querySelector('[data-cy="chat-report-left-out"]')?.textContent).toContain(
        'Conclusion (retirée à la relecture)'
      );
    });

    it('has room for more than the longest text of a model', async () => {
      await open({ fr: `${'a'.repeat(1060)}\nNote : b`, en: 'c' });
      fireEvent.click(button('Modifier'));
      expect(Number(field().dataset.max)).toBe(4000);
      expect(card().querySelector('[data-cy="chat-report-length"]')).toBeNull();
    });

    it('can be added to when it is longer than the limit', async () => {
      await open({ fr: 'a'.repeat(4100), en: 'b'.repeat(4200) });
      fireEvent.click(button('Modifier'));
      expect(Number(field().dataset.max)).toBe(5200);
      const longer = `${'a'.repeat(4100)} suite`;
      write(longer);
      fireEvent.click(button('Terminé'));
      expect(await copied()).toContain(`\n${longer}\n`);
    });

    it('never goes over the limit, and only what was added is cut', async () => {
      await open();
      fireEvent.click(button('Modifier'));
      // All of the text replaced by one that does not fit.
      write('a'.repeat(5000));
      expect(field().value).toBe(NOTE.fr);
      // Dictation or a correction in the middle: the browser does not hold it to maxLength.
      const [before, after] = ['b'.repeat(2000), 'c'.repeat(1990)];
      write(before + after);
      write(`${before}${'d'.repeat(50)}${after}`);
      expect(field().value).toBe(`${before}${'d'.repeat(10)}${after}`);
      expect(said()).toHaveLength(1);
      write(`${before}${after}`);
      expect(field().value).toBe(`${before}${after}`);
    });

    describe('over the limit, with words like those that are there', () => {
      const NEGATIVE = 'pas de maladie significative';
      const room = 100;
      const near = `${'b'.repeat(4000 - room - NEGATIVE.length - 1)}\n${NEGATIVE}`;
      const added = `pas de symptôme.\n${'d'.repeat(300)}`;
      const at = near.indexOf(NEGATIVE);

      it.each([
        ['at the start', `${NEGATIVE}\n${near.slice(0, at - 1)}`, 0],
        ['in the middle', near, at],
        ['at the end', near, near.length],
      ])('cuts what was added %s', async (_name, text, place) => {
        await open();
        fireEvent.click(button('Modifier'));
        write(text);
        paste(added, place);
        expect(field().value).toBe(text.slice(0, place) + added.slice(0, room) + text.slice(place));
        // Without the part that was added, what was there is there to the letter.
        expect(field().value.slice(0, place) + field().value.slice(place + room)).toBe(text);
      });

      it('takes nothing when it is not known where it was added', async () => {
        await open();
        fireEvent.click(button('Modifier'));
        write(near);
        // A program that writes the whole field leaves the caret at its end.
        paste(added, at, null);
        expect(field().value).toBe(near);
      });

      it('refuses a replaced selection that does not fit', async () => {
        await open();
        fireEvent.click(button('Modifier'));
        write(near);
        const value = `${near.slice(0, at - 50)}${added}${near.slice(at)}`;
        const caret = at - 50 + added.length;
        fireEvent.change(field(), {
          target: { value, selectionStart: caret, selectionEnd: caret },
        });
        expect(field().value).toBe(near);
      });
    });

    it.each([
      ['fr', "Limite atteinte : la modification n'a pas été appliquée"],
      ['en', 'Limit reached: the change was not applied'],
    ])('says that a change was refused (%s)', async (language, notice) => {
      const text = `Fonction VG normale.\n${'a'.repeat(3930)}\nSténose critique de 95 %.`;
      await open({ fr: text, en: text });
      if (language === 'en') {
        fireEvent.click(button('English'));
      }
      fireEvent.click(button(/^(Modifier|Edit)$/));
      const [area] = screen.getAllByRole<HTMLTextAreaElement>('textbox', {
        name: /Conclusion|Impression/,
      });
      const maxLength = Number(area.dataset.max);
      // The browser must not cut a paste itself: it would remove selected words unnoticed.
      expect(area.hasAttribute('maxlength')).toBe(false);
      const shown = jest.fn();
      Element.prototype.scrollIntoView = shown;
      const change = (value: string) => fireEvent.change(area, { target: { value } });
      // Of each line, there before it has words, and polite.
      const status = within(area.closest('li')!).getByRole('status');
      expect(status.textContent).toBe('');
      // Dictated at the start, and a line break added at the end by the same change.
      const added = 'x'.repeat(maxLength - text.length);
      change(`${added}\n${text}\n`);
      expect(area.value).toBe(text);
      expect(plain(status.textContent)).toBe(notice);
      expect(within(area.closest('li')!).getByRole('status')).toBe(status);
      expect(shown).toHaveBeenCalledWith({ block: 'nearest' });
      // Shown again at a second refusal of the same line.
      change(`${added}\n${text}\n`);
      expect(shown).toHaveBeenCalledTimes(2);
      const statuses = [...card().querySelectorAll('[data-cy="chat-report-refused"]')];
      expect(statuses.filter(({ textContent }) => textContent)).toEqual([status]);
      // Ten characters too many, typed after the fifth: what fits is kept, and the caret stays
      // after it, not at the end of the line (the next Backspace would delete report text).
      area.focus();
      const tooMany = `${added}yyyyyyyyyy`;
      fireEvent.change(area, {
        target: {
          value: `${text.slice(0, 5)}${tooMany}${text.slice(5)}`,
          selectionStart: 5 + tooMany.length,
        },
      });
      expect(area.value).toBe(`${text.slice(0, 5)}${added}${text.slice(5)}`);
      expect(area.selectionStart).toBe(5 + added.length);
      // Gone with the next change that is taken.
      change(`${text} Suivi.`);
      expect(area.value).toBe(`${text} Suivi.`);
      expect(status.textContent).toBe('');
    });

    describe('keeps the caret where the user was writing', () => {
      const caret = () => [field().selectionStart, field().selectionEnd];
      async function edit(text: string, start: number, end = start) {
        const view = await open({ fr: 'a', en: 'a' });
        fireEvent.click(button('Modifier'));
        write(text);
        field().focus();
        field().setSelectionRange(start, end);
        return view;
      }
      /** As a browser does: `beforeinput` with the old selection, then the changed field. */
      const input = (value: string, start: number, isComposing = false, end = start) => {
        fireEvent(field(), new InputEvent('beforeinput', { bubbles: true, isComposing }));
        // Not through React, which sees the change by itself.
        const { set } = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!;
        set!.call(field(), value);
        HTMLTextAreaElement.prototype.setSelectionRange.call(field(), start, end);
        const event = new InputEvent('input', { bubbles: true, isComposing });
        expect(event.isComposing).toBe(isComposing);
        fireEvent(field(), event);
      };
      const replace = (added: string) => {
        const { value, selectionStart, selectionEnd } = field();
        input(
          value.slice(0, selectionStart) + added + value.slice(selectionEnd),
          selectionStart + added.length
        );
      };

      it('after the kept part, when the replaced words end the added text', async () => {
        const text = `Sténose sévère 80 %.\n${'a'.repeat(3974)}`;
        await edit(text, 0, 20);
        replace('Progression : Sténose sévère 80 %.');
        expect(field().value).toBe(`Progr${text}`);
        expect(caret()).toEqual([5, 5]);
      });

      it('after the kept part, when a program leaves the caret at the end', async () => {
        const text = `Fonction VG normale.\n${'a'.repeat(3951)}\nSténose critique de 95 %.`;
        await edit(text, 0);
        const room = 4000 - text.length;
        const added = 'Antécédents : HTA.\n';
        input(added + text, added.length + text.length);
        expect(field().value).toBe(added.slice(0, room) + text);
        expect(caret()).toEqual([room, room]);
      });

      it('when a change in two places is refused', async () => {
        const text = `Fonction VG normale.\n${'a'.repeat(3930)}\nSténose critique de 95 %.`;
        await edit(text, 21);
        input(`${text.slice(0, 21)}${'x'.repeat(25)}${text.slice(21)}\n`, 46);
        expect(field().value).toBe(text);
        expect(caret()).toEqual([21, 21]);
      });

      it('and the selection, when its replacement is refused: a shorter one replaces it', async () => {
        const rest = `\n${'a'.repeat(3954)}`;
        await edit(`Sténose critique de 95 %.${rest}`, 0, 25);
        replace('x'.repeat(50));
        expect(field().value).toBe(`Sténose critique de 95 %.${rest}`);
        expect(caret()).toEqual([0, 25]);
        replace('Pas de sténose.');
        expect(field().value).toBe(`Pas de sténose.${rest}`);
      });

      it('also when the browser says only that the selection changed', async () => {
        const text = 'a'.repeat(4000);
        await edit(text, 10, 12);
        fireEvent(document, new Event('selectionchange'));
        fireEvent.change(field(), {
          target: { value: `${text}xyz`, selectionStart: 4003, selectionEnd: 4003 },
        });
        expect(field().value).toBe(text);
        expect(caret()).toEqual([10, 12]);
      });

      it('once: what the user selects next stays selected', async () => {
        const text = 'a'.repeat(4000);
        await edit(text, 10);
        replace('x');
        expect(field().value).toBe(text);
        expect(caret()).toEqual([10, 10]);
        field().setSelectionRange(3900, 3950);
        await act(async () => {
          await new Promise(resolve => window.requestAnimationFrame(resolve));
          await new Promise(resolve => window.requestAnimationFrame(resolve));
        });
        expect(caret()).toEqual([3900, 3950]);
        // Nor by a later render of the card.
        fireEvent.change(screen.getByRole('textbox', { name: 'Modifier : IVA' }), {
          target: { value: 'IVA revue' },
        });
        expect(caret()).toEqual([3900, 3950]);
      });

      it('leaves dictation alone until it ends, then applies the limit once', async () => {
        const text = `maladie coronarienne sévère.\n${'a'.repeat(3968)}`;
        await edit(text, 0);
        const room = 4000 - text.length;
        const setSelection = jest.spyOn(field(), 'setSelectionRange');
        fireEvent.compositionStart(field());
        for (const heard of ['pas', 'sévère']) {
          input(heard + text, heard.length, true);
          expect(field().value).toBe(heard + text);
          expect(caret()).toEqual([heard.length, heard.length]);
          // Not in the report yet: the count is that of the text before.
          expect(plain(lengths()[0].textContent)).toContain(
            plain(text.length.toLocaleString('fr-CA'))
          );
        }
        expect(setSelection).not.toHaveBeenCalled();
        fireEvent.compositionEnd(field(), { data: 'sévère' });
        // Nothing of "pas", which was only a guess.
        expect(field().value).toBe('sévère'.slice(0, room) + text);
        expect(caret()).toEqual([room, room]);
        expect(setSelection).toHaveBeenCalledTimes(1);
      });

      it.each([
        ['that fits is taken', 'ê', 3999],
        ['that does not fit is refused', 'ê', 4000],
      ])('a composed character %s', async (_name, character, length) => {
        const text = 'a'.repeat(length);
        await edit(text, 20);
        const typed = (added: string) => text.slice(0, 20) + added + text.slice(20);
        fireEvent.compositionStart(field());
        for (const step of ['^', '^e', character]) {
          input(typed(step), 20 + step.length, true);
          expect(field().value).toBe(typed(step));
          expect(card().textContent).not.toContain('Limite atteinte');
        }
        fireEvent.compositionEnd(field(), { data: character });
        const fits = length < 4000;
        expect(field().value).toBe(fits ? typed(character) : text);
        expect(caret()).toEqual(fits ? [21, 21] : [20, 20]);
        expect(!!card().textContent?.includes('Limite atteinte')).toBe(!fits);
      });

      it('gives back the selection that a refused composition replaced', async () => {
        const text = `Sténose critique.\n${'a'.repeat(3982)}`;
        await edit(text, 0, 17);
        fireEvent.compositionStart(field());
        input(`p${text.slice(17)}`, 1, true);
        const heard = 'pas de lésion significative';
        input(heard + text.slice(17), heard.length, true);
        fireEvent.compositionEnd(field(), { data: heard });
        expect(field().value).toBe(text);
        expect(caret()).toEqual([0, 17]);
      });

      it('takes a composition that the field loses the focus in', async () => {
        await edit(NOTE.fr, 0);
        fireEvent.compositionStart(field());
        input(`Revu. ${NOTE.fr}`, 6, true);
        fireEvent.blur(field());
        fireEvent.click(button('Terminé'));
        expect(await copied()).toContain(`\nRevu. ${NOTE.fr}\n`);
      });

      it('takes a composition when "Terminé" is used without leaving the field', async () => {
        await edit(NOTE.fr, 0);
        fireEvent.change(screen.getByRole('textbox', { name: 'Modifier : Dominance' }), {
          target: { value: '   ' },
        });
        fireEvent.change(screen.getByRole('textbox', { name: /^Modifier : Physiologie prédite/ }), {
          target: { value: `${PHYSIOLOGY}  ` },
        });
        fireEvent.compositionStart(field());
        input(`Revu.  ${NOTE.fr}`, 7, true);
        fireEvent.click(button('Terminé'));
        expect(plain(shown().textContent)).toBe(`Revu. ${NOTE.fr}`);
        expect(line('Dominance')).toBeUndefined();
        expect(line('Physiologie prédite').dataset.kind).toBe('predicted');
        expect(line('Physiologie prédite').textContent).toContain('ne remplace pas une mesure');
      });

      describe('and stops a change before the browser makes it, so that undo still works', () => {
        const NOTICE = 'la modification n';
        let execCommand: jest.Mock;
        beforeEach(() => {
          // As a browser: the text replaces the selection, and `input` says so.
          execCommand = jest.fn((command, _ui, added: string) => {
            replace(command === 'delete' ? '' : added);
            return true;
          });
          (document as any).execCommand = execCommand;
        });
        afterEach(() => {
          delete (document as any).execCommand;
        });
        /** Whether the change was stopped. */
        const isStopped = (
          inputType: string,
          data: string | null,
          { pasted, ...init }: InputEventInit & { pasted?: string } = {}
        ) => {
          const event = new InputEvent('beforeinput', {
            bubbles: true,
            cancelable: true,
            data,
            ...init,
          });
          Object.defineProperty(event, 'inputType', { value: inputType });
          Object.defineProperty(event, 'dataTransfer', {
            value: pasted === undefined ? null : { getData: () => pasted },
          });
          fireEvent(field(), event);
          return event.defaultPrevented;
        };
        const isNoticeShown = () => !!card().textContent?.includes(NOTICE);

        it.each<[string, string, string | null, number, number, number]>([
          ['a key', 'insertText', 'x', 3999, 5, 5],
          ['a line break', 'insertLineBreak', null, 3999, 5, 5],
          ['a paste', 'insertFromPaste', 'x'.repeat(10), 3990, 5, 5],
          ['CRLF as one character', 'insertFromPaste', 'a\r\nb', 3997, 5, 5],
          ['a paste over a selection', 'insertFromPaste', 'x'.repeat(20), 4000, 5, 25],
          ['a drop', 'insertFromDrop', 'x'.repeat(10), 3990, 5, 25],
          ['a deletion', 'deleteContentBackward', null, 4000, 5, 5],
          ['undo', 'historyUndo', null, 4000, 5, 5],
          ['a correction of a word not selected', 'insertReplacementText', 'xx', 4000, 5, 5],
          ['a drop that fits in part: its place is not known', 'insertFromDrop', 'xyz', 3999, 5, 5],
        ])('not %s', async (_name, inputType, data, length, start, end) => {
          await edit('a'.repeat(length), start, end);
          expect(isStopped(inputType, data)).toBe(false);
          expect(execCommand).not.toHaveBeenCalled();
          expect(isNoticeShown()).toBe(false);
        });

        it.each<[string, string, string | null, number, number, number]>([
          ['a key at the limit', 'insertText', 'x', 4000, 10, 10],
          ['a line break at the limit', 'insertLineBreak', null, 4000, 10, 10],
          ['a drop at the limit', 'insertFromDrop', 'x', 4000, 10, 20],
          ['a paste over a selection', 'insertFromPaste', 'x'.repeat(50), 3980, 0, 25],
          ['an emoji without room for all of it', 'insertText', '😀', 3999, 5, 5],
          ['a dropped emoji without room for all of it', 'insertFromDrop', '😀', 3999, 5, 5],
        ])('refuses %s', async (_name, inputType, data, length, start, end) => {
          const text = 'a'.repeat(length);
          await edit(text, start, end);
          const shown = jest.fn();
          Element.prototype.scrollIntoView = shown;
          const setSelection = jest.spyOn(field(), 'setSelectionRange');
          expect(isStopped(inputType, data)).toBe(true);
          expect(isNoticeShown()).toBe(true);
          // Shown again at a second refusal.
          expect(isStopped(inputType, data)).toBe(true);
          expect(shown).toHaveBeenCalledTimes(2);
          expect(field().value).toBe(text);
          expect(caret()).toEqual([start, end]);
          expect(setSelection).not.toHaveBeenCalled();
          expect(execCommand).not.toHaveBeenCalled();
        });

        it('takes what is typed after a composition that did not say it began or ended', async () => {
          const text = 'a'.repeat(3998);
          const { rerender } = await edit(text, 0);
          input(`ê${text}`, 1, true);
          input(`êx${text}`, 2);
          expect(said()).toEqual([expect.stringContaining('Limite de 4 000')]);
          expect(isStopped('insertText', 'y')).toBe(true);
          expect(isNoticeShown()).toBe(true);
          // The chat is closed by a shortcut: the field goes without a blur.
          rerender(<Chat isOpen={false} />);
          await act(async () => rerender(<Chat />));
          expect(field().value).toBe(`êx${text}`);
        });

        describe('at the end of a composition', () => {
          const compose = (steps: string[], at: number) => {
            const text = field().value;
            fireEvent.compositionStart(field());
            for (const step of steps) {
              input(text.slice(0, at) + step + text.slice(at), at + step.length, true);
              expect(execCommand).not.toHaveBeenCalled();
            }
          };
          /** What is written into the field by React, not by the browser. */
          const written = () => {
            const area = field();
            const own = Object.getOwnPropertyDescriptor(area, 'value')!;
            const values: string[] = [];
            Object.defineProperty(area, 'value', {
              ...own,
              set(value: string) {
                values.push(value);
                own.set!.call(area, value);
              },
            });
            return values;
          };

          it.each([
            ['a dead key that fits', ['^', 'ê'], 3999, 'ê', null],
            ['a dead key at the limit', ['^', 'ê'], 4000, '', [20, 21]],
            ['words that fit in part', ['p', 'pas', 'pas de'], 3996, 'pas ', [24, 26]],
            ['an emoji without room for all of it', ['😀'], 3999, '', [20, 22]],
            ['an emoji after a letter that fits', ['x😀'], 3998, 'x', [21, 23]],
          ])('deletes what is over the limit: %s', async (_name, steps, length, kept, deleted) => {
            const text = 'b'.repeat(20) + 'a'.repeat(length - 20);
            await edit(text, 20);
            const values = written();
            compose(steps, 20);
            const selections = jest.spyOn(field(), 'setSelectionRange');
            fireEvent.compositionEnd(field(), { data: steps[steps.length - 1] });
            expect(field().value).toBe(text.slice(0, 20) + kept + text.slice(20));
            expect(caret()).toEqual([20 + kept.length, 20 + kept.length]);
            expect(execCommand.mock.calls).toEqual(deleted ? [['delete']] : []);
            expect(selections.mock.calls[0]).toEqual(deleted ?? undefined);
            expect(values).toEqual([]);
            expect(isNoticeShown()).toBe(!kept);
            fireEvent.click(button('Terminé'));
            expect(await copied()).toContain(`\n${'b'.repeat(20)}${kept}a`);
          });

          it.each<[string, (() => boolean) | undefined]>([
            ['has no execCommand', undefined],
            ['refuses execCommand', () => false],
            [
              'deletes something else',
              () => {
                input('a', 1);
                return true;
              },
            ],
          ])('writes the text back when the browser %s', async (_name, command) => {
            (document as any).execCommand = undefined;
            const text = 'b'.repeat(20) + 'a'.repeat(3978);
            await edit(text, 20);
            fireEvent.compositionStart(field());
            input(`${text.slice(0, 20)}xyz${text.slice(20)}`, 23, true);
            (document as any).execCommand = command;
            fireEvent.compositionEnd(field(), { data: 'xyz' });
            expect(field().value).toBe(`${text.slice(0, 20)}xy${text.slice(20)}`);
            expect(caret()).toEqual([22, 22]);
          });

          it.each([
            ['historyUndo', 'undo', 'b'.repeat(4000), 20, [20, 20]],
            ['historyRedo', 'redo', `${'b'.repeat(20)}ê${'b'.repeat(3979)}`, 21, [21, 21]],
          ])('%s goes past the text over the limit', async (type, command, next, at, place) => {
            await edit('b'.repeat(4000), 20);
            const over = `${next.slice(0, 20)}êê${next.slice(20)}`;
            // The field had these texts before.
            write(next);
            field().setSelectionRange(20, 20);
            compose(['êê'], 20);
            fireEvent.compositionEnd(field(), { data: 'êê' });
            write(next);
            execCommand.mockClear();
            write(`${next.slice(0, -1)} `);
            const values = written();
            const step = (inputType: string, value: string, start: number, end: number) => {
              const { set } = Object.getOwnPropertyDescriptor(
                HTMLTextAreaElement.prototype,
                'value'
              )!;
              fireEvent(field(), new InputEvent('beforeinput', { bubbles: true }));
              set!.call(field(), value);
              field().setSelectionRange(start, end);
              const event = new InputEvent('input', { bubbles: true });
              Object.defineProperty(event, 'inputType', { value: inputType });
              fireEvent(field(), event);
            };
            execCommand.mockImplementation(() => {
              // Chrome selects text behind the place of what it took away.
              step(type, next, at, command === 'undo' ? at + 2 : at);
              return true;
            });
            step(type, over, 20, 22);
            // Not while the browser is still busy with the first step.
            expect(execCommand).not.toHaveBeenCalled();
            expect(field().value).toBe(over);
            await act(async () => {
              await new Promise(resolve => setTimeout(resolve, 5));
            });
            expect(execCommand.mock.calls).toEqual([[command]]);
            expect(field().value).toBe(next);
            expect(caret()).toEqual(place);
            expect(values).toEqual([]);
            expect(isNoticeShown()).toBe(false);
          });
        });

        describe('at the end of a composition over a selection', () => {
          const text = `Titre.\nSténose critique.\n${'a'.repeat(3975)}`;
          const heard = 'pas de lésion significative';
          const compose = () => {
            fireEvent.compositionStart(field());
            input(text.slice(0, 7) + heard + text.slice(24), 7 + heard.length, true);
          };

          it('puts back what it replaced, as an edit of the browser', async () => {
            await edit(text, 7, 24);
            compose();
            expect(execCommand).not.toHaveBeenCalled();
            fireEvent.compositionEnd(field(), { data: heard });
            expect(execCommand.mock.calls).toEqual([['insertText', false, 'Sténose critique.']]);
            expect(field().value).toBe(text);
            expect(caret()).toEqual([7, 24]);
            expect(isNoticeShown()).toBe(true);
          });

          it.each([
            ['with execCommand', true, false],
            ['without it', false, false],
            ['when the chat is closed', true, true],
          ])('is refused also when it begins with the selected words: %s', async (...row) => {
            const [, hasCommand, isClosed] = row;
            const words = `paroles\n${'a'.repeat(3989)}`;
            const { rerender } = await edit(words, 0, 7);
            if (!hasCommand) {
              (document as any).execCommand = undefined;
            }
            fireEvent.compositionStart(field());
            input(`paroles inventées${words.slice(7)}`, 17, true);
            if (isClosed) {
              rerender(<Chat isOpen={false} />);
              await act(async () => rerender(<Chat />));
            } else {
              fireEvent.compositionEnd(field(), { data: 'paroles inventées' });
              expect(caret()).toEqual([0, 7]);
              expect(isNoticeShown()).toBe(true);
            }
            expect(field().value).toBe(words);
          });

          it('undo pressed again before undo is done goes back one more', async () => {
            await edit(text, 7, 24);
            const before = 'a';
            compose();
            const over = field().value;
            fireEvent.compositionEnd(field(), { data: heard });
            const steps = [over, text, before];
            const undo = () => {
              const { set } = Object.getOwnPropertyDescriptor(
                HTMLTextAreaElement.prototype,
                'value'
              )!;
              set!.call(field(), steps.shift()!);
              const event = new InputEvent('input', { bubbles: true });
              Object.defineProperty(event, 'inputType', { value: 'historyUndo' });
              fireEvent(field(), event);
              return true;
            };
            execCommand.mockReset().mockImplementation(undo);
            undo();
            expect(isStopped('historyUndo', null)).toBe(true);
            await waitFor(() => expect(steps).toEqual([]));
            expect(execCommand.mock.calls).toEqual([['undo'], ['undo']]);
            expect(field().value).toBe(before);
          });

          it.each<[string, (over: string) => void, number]>([
            ['an undo that cannot be stopped', () => {}, 1],
            [
              'a composition',
              () => {
                fireEvent.compositionStart(field());
                input(`ê${field().value}`, 1, true);
                fireEvent.compositionEnd(field(), { data: 'ê' });
              },
              0,
            ],
            [
              'a composition that does not say its start',
              over => {
                input(`ê${over.slice(100)}`, 1, true);
                act(() => field().blur());
                act(() => field().focus());
              },
              0,
            ],
            ['another change', over => input(over.slice(100), 0), 0],
            [
              'a blur',
              () => {
                act(() => field().blur());
                act(() => field().focus());
              },
              1,
            ],
          ])('no undo is left waiting after %s', async (name, interrupt, calls) => {
            await edit(text, 7, 24);
            compose();
            const over = field().value;
            fireEvent.compositionEnd(field(), { data: heard });
            const undoTo = (value: string) => {
              const { set } = Object.getOwnPropertyDescriptor(
                HTMLTextAreaElement.prototype,
                'value'
              )!;
              set!.call(field(), value);
              const event = new InputEvent('input', { bubbles: true });
              Object.defineProperty(event, 'inputType', { value: 'historyUndo' });
              fireEvent(field(), event);
              return true;
            };
            execCommand.mockReset().mockImplementation(() => undoTo(text));
            const settle = () =>
              act(async () => {
                await new Promise(resolve => setTimeout(resolve, 10));
              });
            undoTo(over);
            const cancelable = name !== 'an undo that cannot be stopped';
            expect(isStopped('historyUndo', null, { cancelable })).toBe(cancelable);
            interrupt(over);
            await settle();
            expect(execCommand.mock.calls.filter(([command]) => command === 'undo')).toHaveLength(
              calls
            );
            // Nothing made of a text that was not in the report is stored.
            expect(field().value).toBe(text);
            // The next undo is one step.
            execCommand.mockClear();
            undoTo(over);
            await settle();
            expect(execCommand.mock.calls).toEqual([['undo']]);
            expect(field().value).toBe(text);
            expect(isStopped('deleteContentBackward', null)).toBe(false);
          });

          describe('when undo is broken off', () => {
            const settle = () =>
              act(async () => {
                await new Promise(resolve => setTimeout(resolve, 10));
              });
            /** A change by the browser, as it says it. */
            const change = (value: string, inputType: string, at = 0) => {
              const { set } = Object.getOwnPropertyDescriptor(
                HTMLTextAreaElement.prototype,
                'value'
              )!;
              set!.call(field(), value);
              HTMLTextAreaElement.prototype.setSelectionRange.call(field(), at, at);
              const event = new InputEvent('input', { bubbles: true });
              Object.defineProperty(event, 'inputType', { value: inputType });
              fireEvent(field(), event);
              return true;
            };
            const over = text.slice(0, 7) + heard + text.slice(24);
            /** Undo is at the text over the limit, and will go one step more. */
            async function undoToOver() {
              const view = await edit(text, 7, 24);
              compose();
              fireEvent.compositionEnd(field(), { data: heard });
              expect(field().value).toBe(text);
              execCommand.mockReset().mockImplementation(() => change('a', 'historyUndo'));
              change(over, 'historyUndo', 34);
              return view;
            }
            /** Keys and compositions are taken as before. */
            const isAlive = () => {
              const { value } = field();
              const typed = `x${value.slice(1)}`;
              change(typed, 'insertText', 1);
              expect(field().value).toBe(typed);
              field().setSelectionRange(0, 1);
              fireEvent.keyUp(field());
              fireEvent.compositionStart(field());
              input(`ê${typed.slice(1)}`, 1, true);
              fireEvent.compositionEnd(field(), { data: 'ê' });
              expect(field().value).toBe(`ê${typed.slice(1)}`);
              expect(isNoticeShown()).toBe(false);
              // The limit still acts first.
              expect(isStopped('insertFromPaste', 'y'.repeat(4001))).toBe(true);
            };

            it.each(['historyUndo', 'historyRedo'])(
              'by a %s that cannot be stopped and gives stray text, it goes no further',
              async inputType => {
                await undoToOver();
                expect(isStopped(inputType, null, { cancelable: false })).toBe(false);
                change(`${text}s`, inputType);
                expect(field().value).toBe(text);
                await settle();
                expect(execCommand).not.toHaveBeenCalled();
                expect(field().value).toBe(text);
                isAlive();
              }
            );

            it('by a composition, the field is not written into before that ends', async () => {
              await undoToOver();
              const selections = jest.spyOn(field(), 'setSelectionRange');
              fireEvent.compositionStart(field());
              expect(field().value).toBe(over);
              expect(selections).not.toHaveBeenCalled();
              input(`${over.slice(0, 34)}ê${over.slice(34)}`, 35, true);
              fireEvent.compositionEnd(field(), { data: 'ê' });
              expect(field().value).toBe(text);
              expect(caret()).toEqual([7, 24]);
              expect(isNoticeShown()).toBe(true);
              await settle();
              expect(execCommand).not.toHaveBeenCalledWith('undo');
              isAlive();
            });

            it('by a composition that never ends, only the next key is refused', async () => {
              const { rerender } = await undoToOver();
              fireEvent.compositionStart(field());
              change(`${over.slice(0, 34)}y${over.slice(34)}`, 'insertText', 35);
              expect(field().value).toBe(text);
              expect(isNoticeShown()).toBe(true);
              isAlive();
              const { value } = field();
              rerender(<Chat isOpen={false} />);
              await act(async () => rerender(<Chat />));
              expect(field().value).toBe(value);
            });

            it.each([
              ['undo', 0],
              ['undo that waited', 1],
            ])('by an error of the browser at the %s, the text is put back', async (_name, at) => {
              await undoToOver();
              if (at) {
                expect(isStopped('historyUndo', null)).toBe(true);
                expect(isStopped('historyUndo', null)).toBe(true);
                execCommand.mockImplementationOnce(() => change(text, 'historyUndo'));
              }
              execCommand.mockImplementationOnce(() => {
                throw new Error('NS_ERROR_FAILURE');
              });
              await settle();
              expect(execCommand).toHaveBeenCalledTimes(at + 1);
              expect(field().value).toBe(text);
              // Nothing is left waiting for a later undo.
              execCommand.mockReset().mockImplementation(() => change(text, 'historyUndo'));
              change(over, 'historyUndo');
              await settle();
              expect(execCommand).toHaveBeenCalledTimes(1);
              isAlive();
            });
          });

          it('the text is written back when the browser fails to put it back', async () => {
            await edit(text, 7, 24);
            compose();
            execCommand.mockImplementation(() => {
              throw new Error('NS_ERROR_FAILURE');
            });
            fireEvent.compositionEnd(field(), { data: heard });
            expect(field().value).toBe(text);
            expect(caret()).toEqual([7, 24]);
            expect(isNoticeShown()).toBe(true);
          });

          it('undo does not stop at words that were only heard for a moment', async () => {
            const { rerender } = await edit(text, 7, 24);
            fireEvent.compositionStart(field());
            const partly = `${text.slice(0, 7)}pas de${text.slice(24)}`;
            input(partly, 13, true);
            const over = text.slice(0, 7) + heard + text.slice(24);
            input(over, 7 + heard.length, true);
            fireEvent.compositionEnd(field(), { data: heard });
            const steps = [over, partly, text];
            const undo = () => {
              const { set } = Object.getOwnPropertyDescriptor(
                HTMLTextAreaElement.prototype,
                'value'
              )!;
              set!.call(field(), steps.shift()!);
              const event = new InputEvent('input', { bubbles: true });
              Object.defineProperty(event, 'inputType', { value: 'historyUndo' });
              fireEvent(field(), event);
              return true;
            };
            execCommand.mockReset().mockImplementation(undo);
            undo();
            // The next key waits until undo is done.
            expect(isStopped('insertText', 'x')).toBe(true);
            await waitFor(() => expect(steps).toEqual([]));
            expect(execCommand.mock.calls).toEqual([['undo'], ['undo']]);
            expect(field().value).toBe(text);
            expect(isStopped('deleteContentBackward', null)).toBe(false);
            // Closed in the middle of it: the report has its own text.
            steps.push(partly);
            undo();
            rerender(<Chat isOpen={false} />);
            await act(async () => rerender(<Chat />));
            expect(field().value).toBe(text);
          });

          it.each([
            ['is at its end', 'historyUndo', null],
            ['is at its end', 'historyRedo', null],
            ['makes stray text', 'historyUndo', `${text}s`],
            ['makes stray text', 'historyRedo', `${text}s`],
          ])('gives the caret back when the history %s (%s)', async (_name, inputType, stray) => {
            await edit(text, 7, 24);
            compose();
            const over = field().value;
            // Before its end: the text is written back, and the browser does not know it.
            act(() => field().blur());
            expect(field().value).toBe(text);
            const { set } = Object.getOwnPropertyDescriptor(
              HTMLTextAreaElement.prototype,
              'value'
            )!;
            const step = (value: string | null) => {
              fireEvent(field(), new InputEvent('beforeinput', { bubbles: true }));
              if (value !== null) {
                set!.call(field(), value);
                field().setSelectionRange(7, 34);
                const event = new InputEvent('input', { bubbles: true });
                Object.defineProperty(event, 'inputType', { value: inputType });
                fireEvent(field(), event);
                // The browser says the new selection after the change.
                fireEvent.keyUp(field());
              }
              return true;
            };
            execCommand.mockReset().mockImplementation(() => step(stray));
            act(() => field().focus());
            for (const place of [
              [3500, 3500],
              [7, 24],
            ]) {
              field().setSelectionRange(place[0], place[1]);
              execCommand.mockClear();
              step(over);
              await waitFor(() => expect(execCommand).toHaveBeenCalledTimes(1));
              await act(async () => {});
              expect(field().value).toBe(text);
              expect(caret()).toEqual(place);
            }
          });

          it.each(['historyUndo', 'historyRedo'])(
            'stores no stray text of a later %s when the text was written back',
            async inputType => {
              const { rerender } = await edit(text, 7, 24);
              execCommand.mockImplementation(() => false);
              compose();
              fireEvent.compositionEnd(field(), { data: heard });
              expect(field().value).toBe(text);
              expect(caret()).toEqual([7, 24]);
              const step = (value: string) => {
                fireEvent(field(), new InputEvent('beforeinput', { bubbles: true }));
                const { set } = Object.getOwnPropertyDescriptor(
                  HTMLTextAreaElement.prototype,
                  'value'
                )!;
                set!.call(field(), value);
                const event = new InputEvent('input', { bubbles: true });
                Object.defineProperty(event, 'inputType', { value: inputType });
                fireEvent(field(), event);
              };
              // A piece of an older text, within the limit and over it.
              for (const stray of [`${text}s`, `${text.slice(0, 50)}Sténose${text.slice(90)}`]) {
                step(stray);
                expect(field().value).toBe(text);
                expect(caret()).toEqual([7, 24]);
                step(text + stray);
                expect(field().value).toBe(text);
              }
              // A text that the field had is taken.
              step('a');
              expect(field().value).toBe('a');
              rerender(<Chat isOpen={false} />);
              await act(async () => rerender(<Chat />));
              expect(field().value).toBe('a');
            }
          );
        });

        describe('after a composition that did not say it began or ended', () => {
          const text = 'a'.repeat(3998);
          const compose = (added: string) => {
            const { value, selectionStart, selectionEnd } = field();
            const start = selectionStart + added.length;
            input(value.slice(0, selectionStart) + added + value.slice(selectionEnd), start, true);
          };

          it.each([
            ['at the limit', 4000, 'pas de lésion significative', true],
            ['below the limit', 3990, 'pas de lésion significative.', true],
            ['without execCommand', 3990, 'pas de lésion significative.', false],
          ])('no other composition replaces what a refusal gave back: %s', async (...row) => {
            const [, length, first, hasCommand] = row;
            const finding = `Sténose critique.\n${'a'.repeat(length - 18)}`;
            const { rerender } = await edit(finding, 0, 17);
            if (!hasCommand) {
              (document as any).execCommand = undefined;
            }
            compose(first);
            const start = () => {
              fireEvent.compositionStart(field());
              expect(field().value).toBe(finding);
              expect(caret()).toEqual([0, 17]);
              compose('ê');
              expect(field().value).toBe(`ê${finding.slice(17)}`);
            };
            start();
            fireEvent.compositionEnd(field(), { data: 'ê' });
            expect(field().value).toBe(finding);
            expect(caret()).toEqual([0, 17]);
            expect(isNoticeShown()).toBe(true);
            // Nor when the chat is closed in the middle of it.
            compose(first);
            start();
            rerender(<Chat isOpen={false} />);
            await act(async () => rerender(<Chat />));
            expect(field().value).toBe(finding);
            // The user can still replace it.
            field().focus();
            field().setSelectionRange(0, 17);
            fireEvent.compositionStart(field());
            compose('ê');
            fireEvent.compositionEnd(field(), { data: 'ê' });
            expect(field().value).toBe(`ê${finding.slice(17)}`);
          });

          it.each([
            ['its end', () => fireEvent.compositionEnd(field(), { data: 'ê' })],
            [
              'a blur',
              () => {
                act(() => field().blur());
                act(() => field().focus());
              },
            ],
          ])('only that composition is refused: after %s the next is taken', async (_name, end) => {
            const finding = `Sténose critique.\n${'a'.repeat(3972)}`;
            await edit(finding, 0, 17);
            compose('pas de lésion significative.');
            fireEvent.compositionStart(field());
            compose('ê');
            end();
            expect(field().value).toBe(finding);
            // In the same field: a new one would not know of the refusal.
            field().setSelectionRange(0, 17);
            fireEvent.compositionStart(field());
            compose('ê');
            fireEvent.compositionEnd(field(), { data: 'ê' });
            expect(field().value).toBe(`ê${finding.slice(17)}`);
            expect(isNoticeShown()).toBe(false);
          });

          it.each([
            ['says so', true],
            ['does not say so', false],
          ])(
            'a composition that the refusal breaks off holds nothing: it %s',
            async (_n, isSaid) => {
              const finding = `Sténose critique.\n${'a'.repeat(3972)}`;
              await edit(finding, 0, 17);
              compose('pas de lésion significative.');
              const area = field();
              if (isSaid) {
                // The browser ends it as soon as the field is written into.
                execCommand.mockImplementation((_command, _ui, added: string) => {
                  replace(added ?? '');
                  fireEvent.compositionEnd(area);
                  return true;
                });
              }
              fireEvent.compositionStart(area);
              expect(area.value).toBe(finding);
              const { set } = Object.getOwnPropertyDescriptor(
                HTMLTextAreaElement.prototype,
                'value'
              )!;
              set!.call(area, `${finding}b`);
              const event = new InputEvent('input', { bubbles: true });
              Object.defineProperty(event, 'inputType', { value: 'insertText' });
              fireEvent(area, event);
              act(() => area.blur());
              expect(area.value).toBe(`${finding}b`);
            }
          );

          it.each([
            ['that is refused', 3984, 'Pas de ', [7, 15], 'lésion significative', '', [7, 15]],
            ['that fits in part', 3989, 'ê', [10, 10], 'îx', 'î', [11, 11]],
          ])(
            'keeps it before a composition %s',
            async (_name, length, first, at, then, kept, end) => {
              const finding = `Sténose.\n${'a'.repeat(length)}`;
              await edit(finding, 0);
              compose(first);
              field().setSelectionRange(at[0], at[1]);
              fireEvent.keyUp(field());
              fireEvent.compositionStart(field());
              compose(then);
              fireEvent.compositionEnd(field(), { data: then });
              const both = first + finding;
              expect(field().value).toBe(both.slice(0, at[0]) + kept + both.slice(at[0]));
              expect(caret()).toEqual(end);
            }
          );

          it.each([
            ['SSS', 'SS', 'Sténose.'],
            ['dede', 'de', 'de sténose.'],
          ])(
            'cuts "%s" and keeps the selection of the words behind it',
            async (added, kept, words) => {
              const finding = `${words}\n${'a'.repeat(3997 - words.length)}`;
              await edit(finding, 0);
              compose(added);
              field().setSelectionRange(added.length, added.length + words.length);
              expect(isStopped('insertText', 'Normal.')).toBe(false);
              expect(field().value).toBe(kept + finding);
              expect(caret()).toEqual([2, 2 + words.length]);
            }
          );

          it('refuses a key typed elsewhere, and keeps what was composed', async () => {
            await edit(text, 0);
            compose('êz');
            field().setSelectionRange(100, 100);
            expect(isStopped('insertText', 'y')).toBe(true);
            expect(field().value).toBe(`êz${text}`);
            expect(caret()).toEqual([100, 100]);
            expect(isNoticeShown()).toBe(true);
          });

          it('cuts a paste before it, and keeps what was composed', async () => {
            await edit(text, 0);
            compose('ê');
            field().setSelectionRange(0, 0);
            expect(isStopped('insertFromPaste', 'xy')).toBe(true);
            expect(field().value).toBe(`xê${text}`);
            expect(caret()).toEqual([1, 1]);
          });

          it('refuses a paste over what was composed', async () => {
            await edit(text, 0);
            compose('ê');
            field().setSelectionRange(0, 1);
            expect(isStopped('insertFromPaste', 'x'.repeat(20))).toBe(true);
            expect(field().value).toBe(`ê${text}`);
            expect(caret()).toEqual([0, 1]);
          });

          it('cuts what does not fit before the next change, where the user is now', async () => {
            const finding = `Sténose.\n${'a'.repeat(3989)}`;
            await edit(finding, 0);
            compose('êzw');
            // After "Sténose.", behind what was composed.
            field().setSelectionRange(11, 11);
            expect(isStopped('deleteContentBackward', null)).toBe(false);
            expect(field().value).toBe(`êz${finding}`);
            expect(caret()).toEqual([10, 10]);
          });

          it('does not let the next key replace the text that a refusal gave back', async () => {
            const finding = `Sténose critique.\n${'a'.repeat(3982)}`;
            await edit(finding, 0, 17);
            compose('pas de lésion significative');
            expect(isStopped('insertText', 'y')).toBe(true);
            expect(field().value).toBe(finding);
            expect(caret()).toEqual([0, 17]);
            expect(isNoticeShown()).toBe(true);
          });

          it.each([
            ['said nothing', false],
            ['is not at its end', true],
          ])('keeps it when the chat is closed: the composition %s', async (_name, isSaid) => {
            const { rerender } = await edit('Fonction VG normale.', 0);
            if (isSaid) {
              fireEvent.compositionStart(field());
            }
            compose('Revu. ');
            rerender(<Chat isOpen={false} />);
            await act(async () => rerender(<Chat />));
            expect(field().value).toBe('Revu. Fonction VG normale.');
          });

          it('holds it to the limit when the chat is closed', async () => {
            const { rerender } = await edit(text, 0);
            compose('êzw');
            rerender(<Chat isOpen={false} />);
            await act(async () => rerender(<Chat />));
            expect(field().value).toBe(`êz${text}`);
          });
        });

        it('takes such a composition when the field loses the focus', async () => {
          await edit(NOTE.fr, 0);
          input(`Revu. ${NOTE.fr}`, 6, true);
          fireEvent.blur(field());
          fireEvent.click(button('Terminé'));
          expect(await copied()).toContain(`\nRevu. ${NOTE.fr}\n`);
        });

        const finding = 'pas de maladie.\n';
        const report = `Fonction VG normale.\n${finding}`;
        it.each([
          ['like the text around it', 'a'.repeat(3990), 'a'.repeat(20), 50],
          ['at the start', 'a'.repeat(3990), 'a'.repeat(20), 0],
          ['like the line after it', report + 'a'.repeat(3990 - report.length), finding, 21],
        ])('cuts a drop %s, which the browser selects', async (_name, text, added, at) => {
          await edit(text, 0);
          expect(isStopped('insertFromDrop', added)).toBe(false);
          input(text.slice(0, at) + added + text.slice(at), at, false, at + added.length);
          expect(field().value).toBe(text.slice(0, at) + added.slice(0, 10) + text.slice(at));
          expect(caret()).toEqual([at + 10, at + 10]);
          expect(isNoticeShown()).toBe(false);
        });

        it('cuts a paste before an emoji, not in it', async () => {
          const text = 'a'.repeat(3998);
          await edit(text, 5);
          expect(isStopped('insertFromPaste', 'x😀')).toBe(true);
          expect(execCommand.mock.calls).toEqual([['insertText', false, 'x']]);
          expect(field().value).toBe(`aaaaax${text.slice(5)}`);
        });

        it('takes a correction of a word that is selected in part', async () => {
          const rest = ` ${'a'.repeat(3990)}`;
          await edit(`sténossee${rest}`, 0, 2);
          expect(isStopped('insertReplacementText', 'sténose')).toBe(false);
          input(`sténose${rest}`, 7);
          expect(field().value).toBe(`sténose${rest}`);
          expect(isNoticeShown()).toBe(false);
        });

        it.each([
          ['its data', { data: 'x\r\nyz' }],
          ['its data transfer', { data: null, pasted: 'x\r\nyz' }],
        ])('inserts the part of a paste that fits, from %s', async (_name, { data, ...init }) => {
          const text = `Sténose.\n${'a'.repeat(3988)}`;
          await edit(text, 9);
          expect(isStopped('insertFromPaste', data, init)).toBe(true);
          expect(execCommand.mock.calls).toEqual([['insertText', false, 'x\ny']]);
          expect(field().value).toBe(`${text.slice(0, 9)}x\ny${text.slice(9)}`);
          expect(caret()).toEqual([12, 12]);
          expect(isNoticeShown()).toBe(false);
          expect(said()).toEqual([expect.stringContaining('Limite de 4 000')]);
          fireEvent.click(button('Terminé'));
          expect(await copied()).toContain('\nSténose.\nx\nya');
        });

        it.each([
          ['has no execCommand', undefined],
          ['refuses execCommand', () => false],
        ])('cuts the paste afterwards when the browser %s', async (_name, command) => {
          (document as any).execCommand = command;
          const text = 'a'.repeat(3998);
          await edit(text, 9);
          expect(isStopped('insertFromPaste', 'xyz')).toBe(false);
          replace('xyz');
          expect(field().value).toBe(`${text.slice(0, 9)}xy${text.slice(9)}`);
          expect(caret()).toEqual([11, 11]);
        });

        it('leaves a composition alone', async () => {
          await edit('a'.repeat(4000), 10);
          expect(isStopped('insertCompositionText', '^', { isComposing: true })).toBe(false);
          expect(isStopped('insertText', '^', { cancelable: false })).toBe(false);
          fireEvent.compositionStart(field());
          expect(isStopped('insertText', 'ê')).toBe(false);
          expect(isNoticeShown()).toBe(false);
        });
      });
    });

    it.each([
      ['fr', '3 900 caractères sur 4 000', 'Limite de 4 000 caractères atteinte'],
      ['en', '3,900 of 4,000 characters', 'Limit of 4,000 characters reached'],
    ])('counts the characters near the limit and says when it is reached (%s)', async (...row) => {
      const [language, near, full] = row;
      await open();
      if (language === 'en') {
        fireEvent.click(button('English'));
      }
      fireEvent.click(button(/^(Modifier|Edit)$/));
      const [text] = screen.getAllByRole('textbox', { name: /Conclusion|Impression/ });
      const put = (count: number) =>
        fireEvent.change(text, { target: { value: 'a'.repeat(count) } });
      // A screen reader says what changes in an alert that was there before.
      const alert = within(text.closest('li')!).getByRole('alert');
      put(3599);
      expect(lengths()).toHaveLength(0);
      put(3600);
      expect(lengths()).toHaveLength(1);
      put(3900);
      expect(plain(lengths()[0].textContent)).toBe(near);
      expect(said()).toEqual([]);
      put(4000);
      expect(plain(lengths()[0].textContent)).toContain(full);
      expect(said()).toEqual([expect.stringContaining(full)]);
      expect(within(text.closest('li')!).getByRole('alert')).toBe(alert);
      expect(lengths()[0].getAttribute('role')).toBeNull();
      expect(text.getAttribute('aria-describedby')).toBe(lengths()[0].id);
      put(3999);
      expect(said()).toEqual([]);
    });
  });

  it('changes language without asking the server', async () => {
    await toCard();
    const calls = templates.Render.mock.calls.length;
    fireEvent.click(button('English'));
    expect(button('Confirm all')).not.toBeNull();
    expect(line('LAD').textContent).toContain('prox severe ~80%');
    expect(card().getAttribute('lang')).toBe('en');
    fireEvent.click(button('Français'));
    expect(line('IVA')).not.toBeUndefined();
    expect(templates.Render).toHaveBeenCalledTimes(calls);
  });

  it('is copied as plain text', async () => {
    await toCard();
    await act(async () => {
      fireEvent.click(button('Copier'));
    });
    const text = writeText.mock.calls[0][0] as string;
    expect(text).toContain(
      'BROUILLON, non confirmé\n\nCoronarographie diagnostique\n\nProcédure\nCoronarographie par voie radiale droite, sans complication\n\nRésultats\nTronc commun : '
    );
    expect(text.split('\n\n').pop()).toMatch(
      /^Valeurs proposées par IA : DeepCORO-JEPA 2\.2\.10, DeepCORO-SYNTAX 6\.0\.7\.$/
    );
    expect(text.match(/DeepCORO-JEPA/g)).toHaveLength(1);
    expect(button('Copié')).not.toBeNull();
    writeText.mockRejectedValue(new Error('denied'));
    await act(async () => {
      fireEvent.click(button('Copié'));
    });
    expect(within(card()).getByRole('alert').textContent).toContain('La copie a échoué');
  });

  it('is copied without the draft mark once confirmed, and with what was left out', async () => {
    const report = clone(coro.filled);
    report.omitted = [
      {
        element: 'x',
        label: { fr: 'Fonction VD', en: 'RV function' },
        reason: { fr: 'aucune valeur', en: 'no value' },
      },
    ];
    report.sections[2].sentences[0].label = undefined;
    templates.Render.mockResolvedValue(report);
    await start();
    fireEvent.click(button('Modifier'));
    const [removed] = screen.getAllByRole('textbox', { name: 'Modifier : Conclusion' });
    fireEvent.change(removed, { target: { value: '' } });
    fireEvent.click(button('Terminé'));
    fireEvent.click(button('Tout confirmer'));
    await act(async () => {
      fireEvent.click(button('Copier'));
    });
    const text = writeText.mock.calls[0][0] as string;
    expect(text).not.toContain('BROUILLON');
    expect(text).toMatch(
      /\n\nLignes retirées : Fonction VD \(aucune valeur\), Conclusion \(retirée à la relecture\)\n\nValeurs proposées par IA : /
    );
    expect(text).not.toContain('Maladie coronarienne de 3 vaisseaux');
  });

  it('says of which day a result is', async () => {
    const report = clone(coro.filled);
    report.sections[1].sentences[1].source.completedAt = '2026-12-20T15:04:05Z';
    report.sections[1].sentences[1].sources[0].completedAt = '2026-12-20T15:04:05Z';
    templates.Render.mockResolvedValue(report);
    await start();
    expect(line('IVA').textContent).toMatch(/DeepCORO-JEPA 2\.2\.10, résultat du 20\sdéc\.\s2026/);
    expect(line('Cx').textContent).not.toContain('résultat du');
    fireEvent.click(button('English'));
    expect(line('LAD').textContent).toMatch(/result of Dec\s20,\s2026/);
  });

  it('says how the model got a value beside its name, not in the report', async () => {
    await toCard();
    expect(line('Dominance').textContent).toContain(
      "DeepCORO-JEPA 2.2.10, classificateur d'angiographie, 7 injections sur 8"
    );
    fireEvent.click(button('English'));
    expect(line('Dominance').textContent).toContain('angiogram classifier, 7 of 8 runs');
  });

  it.each([
    [
      'failed',
      { startedAt: '2026-12-24T09:58:00Z', completedAt: '2026-12-24T10:02:00Z' },
      'DeepCORO-JEPA : valeurs du 22 déc. 2026 ; une analyse plus récente a échoué (24 déc. 2026).',
      'DeepCORO-JEPA: values of Dec 22, 2026; a newer run failed (Dec 24, 2026).',
    ],
    [
      'running',
      { startedAt: '2026-12-24T09:58:00Z' },
      'DeepCORO-JEPA : valeurs du 22 déc. 2026 ; une analyse plus récente est en cours (24 déc. 2026).',
      'DeepCORO-JEPA: values of Dec 22, 2026; a newer run is in progress (Dec 24, 2026).',
    ],
    [
      'not_finished',
      {},
      "DeepCORO-JEPA : valeurs du 22 déc. 2026 ; une analyse plus récente n'est pas terminée.",
      'DeepCORO-JEPA: values of Dec 22, 2026; a newer run has not finished.',
    ],
    // A status this viewer does not know is not silent either.
    [
      'stalled',
      {},
      "DeepCORO-JEPA : valeurs du 22 déc. 2026 ; une analyse plus récente n'est pas terminée.",
      'DeepCORO-JEPA: values of Dec 22, 2026; a newer run has not finished.',
    ],
  ])(
    'says once that a newer run is %s, on the card and in the copy',
    async (status, dates, fr, en) => {
      // Every line of the model comes from the same run.
      templates.Render.mockResolvedValue(withNewerRun('DeepCORO-JEPA', { status, ...dates }));
      await start();
      const notes = () =>
        [...card().querySelectorAll('[data-cy="chat-report-newer-run"]')].map(note =>
          plain(note.textContent)
        );
      expect(notes()).toEqual([fr]);
      expect(plain(await copied())).toContain(`\n\n${fr}\n\nValeurs proposées par IA : `);
      fireEvent.click(button('English'));
      expect(notes()).toEqual([en]);
    }
  );

  it('keeps the note of a newer run when its lines are edited, not when they are removed', async () => {
    templates.Render.mockResolvedValue(withNewerRun('DeepCORO-SYNTAX', { status: 'failed' }));
    await start();
    const write = (value: string) => {
      fireEvent.click(button('Modifier'));
      fireEvent.change(screen.getByRole('textbox', { name: /^Modifier : Score SYNTAX/ }), {
        target: { value },
      });
      fireEvent.click(button('Terminé'));
    };
    const note = /DeepCORO-SYNTAX : valeurs du 22 déc. 2026 ; une analyse plus récente a échoué\./;
    write('faible, selon moi');
    expect(plain(card().textContent)).toMatch(note);
    fireEvent.click(button('Tout confirmer'));
    const text = plain(await copied());
    expect(text).toMatch(note);
    expect(text).toContain('DeepCORO-SYNTAX 6.0.7 (22 déc. 2026)');
    write('');
    expect(plain(card().textContent)).not.toMatch(note);
    expect(plain(await copied())).not.toContain('DeepCORO-SYNTAX');
  });

  it('says the version of a newer run when it is another one', async () => {
    templates.Render.mockResolvedValue(
      withNewerRun('DeepCORO-JEPA', {
        status: 'failed',
        modelVersion: '2.2.6',
        completedAt: '2026-12-24T10:02:00Z',
      })
    );
    await start();
    expect(plain(card().textContent)).toContain('a échoué (2.2.6, 24 déc. 2026).');
  });

  it('names the models in the copy, each once, and no measured or missing value', async () => {
    const report = withNewerRun('none', {});
    const [first, second] = report.sections[1].sentences;
    first.source = { kind: 'measured', modelName: 'echo-sr-measurements', modelVersion: '1.0.0' };
    first.sources = [first.source];
    second.state = 'not_assessed';
    second.source = { kind: 'model', modelName: 'PanEcho', modelVersion: '1.3.0' };
    second.sources = [second.source];
    templates.Render.mockResolvedValue(report);
    await start();
    expect(plain(await copied())).toMatch(
      /\n\nValeurs proposées par IA : DeepCORO-JEPA 2\.2\.10 \(22 déc\. 2026\), DeepCORO-SYNTAX 6\.0\.7 \(22 déc\. 2026\)\.$/
    );
  });

  it('writes the rule and its date as one sentence', async () => {
    const report = clone(coro.filled);
    const [vessels] = report.sections.find(({ id }) => id === 'conclusion').sentences;
    vessels.source.completedAt = '2026-12-22T15:04:00Z';
    vessels.sources = [vessels.source];
    templates.Render.mockResolvedValue(report);
    await start();
    expect(card().textContent).toMatch(/toujours nommé, résultat du 22/);
  });

  it('confirms the language on screen only', async () => {
    await toCard();
    fireEvent.click(button('Tout confirmer'));
    expect(card().textContent).toContain('Confirmé');
    fireEvent.click(button('English'));
    expect(card().textContent).toContain('Draft');
    await act(async () => {
      fireEvent.click(button('Copy'));
    });
    expect(writeText.mock.calls[0][0]).toMatch(/^DRAFT, not confirmed/);
    fireEvent.click(button('Confirm all'));
    expect(card().textContent).toContain('Confirmed');
    fireEvent.click(button('Français'));
    expect(card().textContent).toContain('Brouillon');
  });

  it('stays when a chat message is answered', async () => {
    chatApi.CreateMessage.mockResolvedValue({
      success: true,
      data: { thread_id: 'thread-1', message: { role: 'assistant', content: 'Bonjour à vous' } },
    } as any);
    await toCard();
    type('Bonjour');
    await act(async () => {
      enter();
    });
    await screen.findByText('Bonjour à vous');
    expect(card()).not.toBeNull();
  });

  it('keeps every key from the viewer', async () => {
    const fired = jest.fn();
    const hotkeys = new HotkeysManager({ runCommand: fired } as any, {} as any);
    hotkeys.setDefaultHotKeys([
      { commandName: 'invertViewport', keys: ['i'] },
      { commandName: 'cine', keys: ['c'] },
      { commandName: 'acceptTracking', keys: ['enter'] },
      { commandName: 'resetViewport', keys: ['space'] },
      { commandName: 'nextImage', keys: ['down'] },
      { commandName: 'nextSeries', keys: ['pagedown'] },
      { commandName: 'firstImage', keys: ['home'] },
    ]);
    await toCard();
    // Mousetrap hears letters on keypress, the others on keydown.
    const press = (target: Element) => {
      for (const [key, code] of [
        ['i', 105],
        ['c', 99],
        ['Enter', 13],
        [' ', 32],
        ['ArrowDown', 40],
        ['PageDown', 34],
        ['Home', 36],
      ] as const) {
        const event = { key, keyCode: code, which: code, charCode: code };
        // Not prevented: a button is pressed, the report scrolls.
        expect(fireEvent.keyDown(target, event) || target === document.body).toBe(true);
        fireEvent.keyPress(target, event);
      }
    };
    press(document.body);
    const before = fired.mock.calls.length;
    [button('Copier'), line('IVA')].forEach(press);
    expect(before).toBe(7);
    expect(fired).toHaveBeenCalledTimes(before);
    hotkeys.destroy();
  });
});
