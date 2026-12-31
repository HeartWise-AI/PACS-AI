import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { Link, MemoryRouter, Route, Routes } from 'react-router-dom';
import repository from '@pacs-ai/extension-core/src/api/reportTemplatesRepository';
import i18n from 'i18next';
import { setUpReportStrings } from '@pacs-ai/extension-core/src/reportTemplates/testUtils/i18n';
import coro from '@pacs-ai/extension-core/src/reportTemplates/testUtils/coro.json';
import pci from '@pacs-ai/extension-core/src/reportTemplates/testUtils/coroPci.json';
import { oneLineContent } from '@pacs-ai/extension-core/src/reportTemplates/testUtils/oneLineSections';
import library from '@pacs-ai/extension-core/src/reportTemplates/testUtils/library.json';
import ReportTemplatesPage from './ReportTemplatesPage';
import BuilderPage from './BuilderPage';
import { SAMPLE_CASES } from './samples';

jest.mock('@pacs-ai/extension-core/src/api/reportTemplatesRepository', () => ({
  __esModule: true,
  default: Object.fromEntries(
    ['List', 'Get', 'Create', 'Save', 'Delete', 'Share', 'Duplicate', 'Library', 'Render'].map(
      name => [name, jest.fn()]
    )
  ),
}));
// The real controls; the whole library does not load in jsdom.
jest.mock('@ohif/ui-next', () => ({
  ...jest.requireActual('@ohif/ui-next/components/Popover/Popover'),
  ...jest.requireActual('@ohif/ui-next/components/DropdownMenu/DropdownMenu'),
  ...jest.requireActual('@ohif/ui-next/components/Switch/Switch'),
  ...jest.requireActual('@ohif/ui-next/components/Dialog/Dialog'),
}));
jest.mock('../../components/TopNavigation', () => ({ __esModule: true, default: () => null }));

const api = repository as jest.Mocked<typeof repository>;
const clone = (value: unknown) => JSON.parse(JSON.stringify(value));
const mine = {
  ...coro.template,
  id: 'm1',
  origin: 'mine',
  dotPhrase: '.macoro',
  name: { fr: 'Ma coro', en: 'My angiogram' },
  shared: false,
  version: 3,
  canEdit: true,
  canUnshare: false,
};
const colleague = {
  ...mine,
  id: 'w1',
  origin: 'workspace',
  dotPhrase: '.tm',
  name: { fr: 'Traitement', en: '' },
  shared: true,
  canEdit: false,
};
const all: Record<string, unknown> = { 'builtin-coro': coro.template, m1: mine, w1: colleague };
const listed = Object.values(all).map((template: any) => ({ ...template, content: undefined }));

beforeAll(() => {
  // Radix popovers measure themselves.
  (globalThis as any).ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  Element.prototype.scrollIntoView = jest.fn();
  (Element.prototype as any).hasPointerCapture = () => false;
});
beforeEach(() => {
  jest.resetAllMocks();
  setUpReportStrings('en-US');
  api.List.mockResolvedValue(clone(listed));
  api.Get.mockImplementation(async id => clone(all[id]));
  api.Library.mockResolvedValue(clone(library));
  api.Save.mockImplementation(async (id, draft) => ({
    ...clone(all[id]),
    ...clone(draft),
    version: 4,
  }));
  api.Share.mockImplementation(async (id, shared) => ({ ...clone(all[id]), shared }));
  api.Create.mockResolvedValue(clone(mine));
  api.Duplicate.mockResolvedValue(clone(mine));
});

async function openPage(path: string) {
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route
          path="/report-templates"
          element={<ReportTemplatesPage />}
        />
        <Route
          path="/report-templates/:templateId"
          element={<BuilderPage />}
        />
      </Routes>
    </MemoryRouter>
  );
  await act(async () => {});
}
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const click = async (element: Element) => {
  await act(async () => {
    fireEvent.click(element);
  });
};
const type = (label: string | RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const sections = () => [...document.querySelectorAll<HTMLElement>('[data-cy="template-section"]')];
const titles = () => sections().map(item => item.getAttribute('aria-label'));
const chips = (item: Element) =>
  [...item.querySelectorAll('[data-cy="template-chip"]')].map(chip => chip.textContent);
const offered = () => within(screen.getByRole('listbox')).getAllByRole('option');
const saved = () => api.Save.mock.calls[0][1];

describe('the library of templates', () => {
  it('lists mine, the workspace and the built-in ones', async () => {
    await openPage('/report-templates');
    const cells = () =>
      within(screen.getAllByRole('row')[1])
        .getAllByRole('cell')
        .slice(0, 4)
        .map(cell => cell.textContent);
    expect(cells()).toEqual(['My angiogram', '.macoro', 'FR, EN', 'Private']);
    await click(button('Workspace'));
    expect(cells()).toEqual(['Traitement', '.tm', 'FR, EN', 'Shared']);
    await click(button('Built-in'));
    expect(cells()[1]).toBe('.coro');
  });

  it('refuses a dot phrase in use, under the field', async () => {
    await openPage('/report-templates');
    await click(button('New template'));
    type('Name', 'Follow-up');
    type('Dot phrase', 'CORO');
    expect(screen.getByRole('alert').textContent).toBe(
      '.coro is already used by Diagnostic coronary angiography. Choose another.'
    );
    expect(button('Create template')).toHaveProperty('disabled', true);
    type('Dot phrase', '.suivi');
    expect(screen.queryByRole('alert')).toBeNull();
    // One the list does not show: the server refuses it.
    api.Create.mockRejectedValueOnce({
      status: 409,
      errorCode: 'REPORT_DOT_PHRASE_TAKEN',
      data: {},
    });
    await click(button('Create template'));
    expect(screen.getByRole('alert').textContent).toBe(
      '.suivi is already used by a member of the workspace. Choose another.'
    );
  });

  it('creates a blank template and opens it', async () => {
    await openPage('/report-templates');
    await click(button('New template'));
    type('Name', ' Follow-up ');
    type('Dot phrase', 'suivi');
    await click(button('Create template'));
    expect(api.Create).toHaveBeenCalledWith({
      name: { fr: '', en: 'Follow-up' },
      dotPhrase: '.suivi',
      examType: '',
      content: { sections: [], questions: [] },
    });
    expect(document.querySelector('[data-cy="template-builder"]')).not.toBeNull();
  });

  it('starts from a built-in template', async () => {
    await openPage('/report-templates?duplicate=builtin-coro');
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe(
      'Duplicate Diagnostic coronary angiography'
    );
    type('Name', 'Mine');
    type('Dot phrase', '.mine');
    await click(button('Create template'));
    expect(api.Duplicate).toHaveBeenCalledWith('builtin-coro', { fr: '', en: 'Mine' }, '.mine');
  });

  it('starts from the headings of a past report, and sends nothing else of it', async () => {
    await openPage('/report-templates');
    await click(button('New template'));
    await click(button('Past report'));
    type(
      'Paste a report',
      'HOPITAL ALPHA\nIndication : douleur inventée\nConclusion\nTexte inventé.'
    );
    expect(screen.getAllByRole('checkbox').map(box => (box as HTMLInputElement).checked)).toEqual([
      false,
      true,
      true,
    ]);
    type('Name', 'X');
    type('Dot phrase', '.past');
    await click(button('Create template'));
    const [draft] = api.Create.mock.calls[0];
    expect(draft.content.sections.map(section => section.title.en)).toEqual([
      'Indication',
      'Conclusion',
    ]);
    expect(JSON.stringify(draft)).not.toMatch(/invent|ALPHA/i);
  });

  it('shares and deletes from the menu, after a question for delete', async () => {
    await openPage('/report-templates');
    const menu = async (item: string) => {
      fireEvent.keyDown(button('Actions for My angiogram'), { key: 'Enter' });
      await click(await screen.findByRole('menuitem', { name: item }));
    };
    await menu('Share');
    expect(api.Share).toHaveBeenCalledWith('m1', true);
    await menu('Delete');
    expect(api.Delete).not.toHaveBeenCalled();
    api.Delete.mockResolvedValue(undefined);
    await click(button('Delete'));
    expect(api.Delete).toHaveBeenCalledWith('m1');
  });
});

describe('the builder', () => {
  it('shows the template filled with an invented case, without reading an exam', async () => {
    await openPage('/report-templates/m1');
    expect(titles()).toEqual(['Procedure', 'Findings', 'Conclusion', 'Recommendation']);
    expect(chips(sections()[1])[1]).toContain('prox severe ~80%, then mid mild to moderate ~40%');
    expect(sections()[1].querySelectorAll('[data-kind="predicted"]')).toHaveLength(1);
    await click(button('FR'));
    expect(titles()[1]).toBe('Résultats');
    fireEvent.change(screen.getByLabelText('Sample case'), { target: { value: 'single-lad' } });
    expect(chips(sections()[1])[1]).toContain('moyenne sévère ~85 %');
    expect(chips(sections()[1])[5]).toContain('non évalué');
    expect(api.Render).not.toHaveBeenCalled();
  });

  it('shows an element of several lines as in the filled report', async () => {
    const { words } = SAMPLE_CASES[0];
    const lines = { fr: 'VG normal.\nNote : à vérifier', en: 'Normal LV.\nNote: verify' };
    const sample = jest.replaceProperty(words, 'diseased_vessel_count', { sentence: lines });
    try {
      await openPage('/report-templates/m1');
      const texts = [...document.querySelectorAll('[data-cy="template-chip"] > span:nth-child(2)')];
      expect(texts.map(text => text.textContent)).toContain(lines.en);
      texts.forEach(text => {
        // Its first line is level with the dot and with the words beside it; a long word wraps.
        expect([...text.classList]).toEqual(
          expect.arrayContaining(['whitespace-pre-line', 'self-baseline', 'min-w-0', 'break-words'])
        );
        expect(text.parentElement!.classList).toContain('items-start');
      });
      const rows = [...document.querySelectorAll('[data-cy="template-line"].flex')];
      expect(rows.length).toBeGreaterThan(0);
      rows.forEach(row => expect(row.classList).toContain('items-baseline'));
    } finally {
      sample.restore();
    }
  });

  const insert = () => click(button(/Insert at the end$/));

  it('adds a result at the end of the last section, takes it back, and saves it', async () => {
    await openPage('/report-templates/m1');
    await insert();
    const lvef = offered()[0];
    expect(lvef.textContent).toContain('LVEFEcho, else PanEcho, CathEF-CLIP');
    await click(lvef);
    expect(titles()).toEqual(['Procedure', 'Findings', 'Conclusion', 'Recommendation']);
    expect(sections()[3].getAttribute('data-focused')).toBe('true');
    expect(chips(sections()[3]).slice(-1)[0]).toContain('42%');
    expect(screen.getByText('LVEF added')).not.toBeNull();
    await click(button('Undo'));
    expect(chips(sections()[3])).toHaveLength(2);

    await insert();
    await click(offered()[0]);
    await click(button('Save'));
    expect(saved().version).toBe(3);
    expect(saved().content.sections).toHaveLength(4);
    expect(saved().content.sections[3].content).toEqual([
      ...mine.content.sections[3].content,
      { type: 'break' },
      { type: 'element', element: 'lvef' },
    ]);
    expect(screen.getByRole('status').textContent).toBe('Saved');
  });

  it('puts the results of an empty template in one section', async () => {
    all.empty = { ...mine, id: 'empty', content: { sections: [], questions: [] } };
    await openPage('/report-templates/empty');
    delete all.empty;
    for (const name of ['Left main', 'LAD']) {
      await insert();
      fireEvent.change(screen.getByRole('combobox', { name: 'Search' }), {
        target: { value: name },
      });
      await click(offered()[0]);
    }
    expect(titles()).toEqual(['Findings']);
    await click(button('FR'));
    expect(titles()).toEqual(['Résultats']);
    expect(chips(sections()[0])).toHaveLength(2);
  });

  it('adds a blank section, at the end or between two, with the cursor in its title', async () => {
    await openPage('/report-templates/m1');
    await click(button('Add section'));
    expect(sections()).toHaveLength(5);
    const title = within(sections()[4]).getByLabelText('Section title');
    expect(document.activeElement).toBe(title);
    fireEvent.change(title, { target: { value: 'Follow-up' } });
    expect(titles()[4]).toBe('Follow-up');
    await click(screen.getAllByRole('button', { name: 'Insert a section here' })[1]);
    expect(titles()).toHaveLength(6);
    expect(document.activeElement).toBe(within(sections()[2]).getByLabelText('Section title'));
    expect(screen.getByText('Section added')).not.toBeNull();
    await click(button('Undo'));
    expect(titles()).toHaveLength(5);
  });

  it('shows a section of one result as the report does: its name once', async () => {
    (window as any).config = { reportTemplates: { enabled: true, aiFields: true } };
    all.one = { ...mine, id: 'one', content: oneLineContent() };
    try {
      await openPage('/report-templates/one');
      await click(button('FR'));
      const labels = sections().map(section => {
        const line = section.querySelector('[data-cy="template-line"]')!;
        return line.classList.contains('grid') ? line.firstElementChild!.textContent : '';
      });
      const isSeen = (section: HTMLElement) =>
        !within(section).getByLabelText('Section title').classList.contains('opacity-0');
      expect(labels.slice(0, 4)).toEqual(['Tronc commun', 'IVA', 'Cx', 'CD']);
      expect(labels[7]).toBe('');
      expect(sections().map(isSeen)).toEqual([...Array(7).fill(false), true]);
      // Selected, its title can be read and changed; one that says another thing is printed.
      fireEvent.mouseDown(sections()[1]);
      expect(isSeen(sections()[1])).toBe(true);
      fireEvent.change(within(sections()[1]).getByLabelText('Section title'), {
        target: { value: 'Lésion cible' },
      });
      fireEvent.mouseDown(sections()[0]);
      expect(isSeen(sections()[1])).toBe(true);
    } finally {
      delete all.one;
      delete (window as any).config;
    }
  });

  it('keeps the label of a field that has the name of its section when another line follows', async () => {
    (window as any).config = { reportTemplates: { enabled: true, aiFields: true } };
    const content = oneLineContent();
    const conclusion = content.sections[7];
    conclusion.content.push({ type: 'break' }, content.sections[1].content[0]);
    all.two = { ...mine, id: 'two', content: { ...content, sections: [conclusion] } };
    try {
      await openPage('/report-templates/two');
      await click(button('FR'));
      const labels = [...sections()[0].querySelectorAll('[data-cy="template-line"]')].map(line =>
        line.classList.contains('grid') ? line.firstElementChild!.textContent : ''
      );
      expect(labels).toEqual(['Conclusion', 'IVA']);
    } finally {
      delete all.two;
      delete (window as any).config;
    }
  });

  it('moves, hides and deletes the focused section', async () => {
    await openPage('/report-templates/m1');
    fireEvent.mouseDown(sections()[1]);
    fireEvent.keyDown(button(/^Move Findings/), { key: 'ArrowDown' });
    expect(titles()).toEqual(['Procedure', 'Conclusion', 'Findings', 'Recommendation']);
    fireEvent.dragStart(button(/^Move Findings/));
    fireEvent.drop(sections()[0]);
    expect(titles()[0]).toBe('Findings');
    await click(button('Hide Findings in the report'));
    expect(button('Show Findings in the report')).not.toBeNull();
    fireEvent.mouseDown(sections()[3]);
    await click(button('Delete Recommendation'));
    await click(button('Save'));
    expect(saved().content.sections.map(section => [section.id, section.hidden])).toEqual([
      ['findings', true],
      ['procedure', false],
      ['conclusion', false],
    ]);
    expect(saved().content.questions.map(question => question.id)).toEqual([
      'access',
      'complication',
    ]);
  });

  it('writes text, removes a chip, adds a question', async () => {
    await openPage('/report-templates/m1');
    const conclusion = () => sections()[2];
    fireEvent.mouseDown(conclusion());
    type('Conclusion: Write text', 'S');
    const written = within(conclusion()).getByDisplayValue('S');
    fireEvent.change(written, { target: { value: 'See images' } });
    await click(button(/^Remove SYNTAX score/));
    await click(button('Insert'));
    await click(screen.getByRole('tab', { name: 'Questions' }));
    expect(offered()[0].textContent).toContain('In this template');
    type('New question', 'Follow-up');
    type('Choices, one per line', 'One month\nSix months\n\nOne month');
    await click(button('Add question'));
    await click(button('Save'));
    expect(saved().content.sections[2].content).toEqual([
      { type: 'element', element: 'diseased_vessel_count' },
      { type: 'break' },
      { type: 'text', text: { fr: '', en: 'See images' } },
      { type: 'break' },
      { type: 'question', question: 'follow-up' },
    ]);
    expect(saved().content.questions.slice(-1)[0].options).toEqual([
      { id: 'one-month', label: { fr: '', en: 'One month' } },
      { id: 'six-months', label: { fr: '', en: 'Six months' } },
    ]);
  });

  it('offers several choices only when the server has them in a built-in template', async () => {
    const openForm = async () => {
      await openPage('/report-templates/m1');
      fireEvent.mouseDown(sections()[2]);
      await click(button('Insert'));
      await click(screen.getByRole('tab', { name: 'Questions' }));
      type('New question', 'Vessels');
      type('Choices, one per line', 'LAD\nRCA');
    };
    await openForm();
    expect(screen.queryByRole('checkbox', { name: 'Several choices possible' })).toBeNull();
    cleanup();
    api.Get.mockImplementation(async id => clone(id === 'builtin-coro' ? pci.template : all[id]));
    await openForm();
    type('The choices in French, one per line, in the same order (optional)', 'IVA');
    expect(screen.getByRole('alert').textContent).toBe(
      'Write the same number of choices in both languages.'
    );
    expect((button('Add question') as HTMLButtonElement).disabled).toBe(true);
    type('The choices in French, one per line, in the same order (optional)', 'IVA\nCD');
    await click(screen.getByRole('checkbox', { name: 'Several choices possible' }));
    await click(button('Add question'));
    await click(button('Save'));
    expect(saved().content.questions.slice(-1)[0]).toEqual({
      id: 'vessels',
      label: { fr: '', en: 'Vessels' },
      options: [
        { id: 'lad', label: { fr: 'IVA', en: 'LAD' } },
        { id: 'rca', label: { fr: 'CD', en: 'RCA' } },
      ],
      multiple: true,
    });
  });

  it('searches the results without accents, and Enter inserts the line shown', async () => {
    await openPage('/report-templates/m1');
    await click(button('FR'));
    fireEvent.mouseDown(sections()[2]);
    await click(button('Insert'));
    const search = screen.getByRole('combobox', { name: 'Search' });
    fireEvent.change(search, { target: { value: 'physiologie predite' } });
    expect(offered()).toHaveLength(1);
    fireEvent.keyDown(search, { key: 'Enter' });
    expect(chips(sections()[2])).toHaveLength(3);
    expect(sections()[2].querySelectorAll('[data-kind="predicted"]')).toHaveLength(1);
  });

  it('sets the two options of a section', async () => {
    await openPage('/report-templates/m1');
    fireEvent.mouseDown(sections()[3]);
    await click(button('Options for Recommendation'));
    fireEvent.change(screen.getByLabelText('Show only if'), {
      target: { value: 'element|diseased_vessel_count|assessed' },
    });
    await click(screen.getByLabelText('Ask me'));
    await click(button('Save'));
    expect(saved().content.sections[3]).toMatchObject({
      showIf: { element: 'diseased_vessel_count', is: 'assessed' },
      ifNoResult: 'ask',
    });
  });

  it('shares, and says why a save is refused', async () => {
    await openPage('/report-templates/m1');
    await click(screen.getByRole('switch', { name: 'Share' }));
    expect(api.Share).toHaveBeenCalledWith('m1', true);
    for (const [error, text] of [
      [{ status: 409, errorCode: 'REPORT_TEMPLATE_CHANGED' }, /saved elsewhere/],
      [
        { status: 422, errorCode: 'REPORT_TEMPLATE_INVALID', data: { reason: 'identifier' } },
        /patient identifier/,
      ],
      [
        {
          status: 409,
          errorCode: 'REPORT_DOT_PHRASE_TAKEN',
          data: { usedBy: { fr: 'A', en: 'A' } },
        },
        /already used by A/,
      ],
      [{ status: 409, errorCode: 'REPORT_TEMPLATE_LIMIT', data: { limit: 200 } }, /200 templates/],
      [
        { status: 403, errorCode: 'REPORT_TEMPLATE_AI_SHARE' },
        /^Sharing a template that holds an AI field, or changing what that field reads .* needs the permission to manage report templates\.$/,
      ],
      [
        {
          status: 422,
          errorCode: 'REPORT_TEMPLATE_INVALID',
          data: { field: 'sections[0].content[1].ai.prompt', reason: 'name', word: 'Tremblay' },
        },
        /^“Tremblay” could be the name of a person\. Remove it from the AI field, or write it in lower case if it is not a name\.$/,
      ],
      [
        {
          status: 422,
          errorCode: 'REPORT_TEMPLATE_INVALID',
          data: { field: 'sections[0].content[1].ai.prompt', reason: 'identifier' },
        },
        /^Remove from the AI field what identifies a person: name, date, telephone, email, postal code, record or insurance number\.$/,
      ],
      [{}, /did not answer/],
    ] as const) {
      api.Save.mockRejectedValueOnce(error);
      await click(button('Save'));
      expect(screen.getByRole('alert').textContent).toMatch(text);
    }
  });

  it('loses nothing typed after a deletion, or during a save', async () => {
    await openPage('/report-templates/m1');
    fireEvent.mouseDown(sections()[3]);
    await click(button('Delete Recommendation'));
    expect(button('Undo')).not.toBeNull();
    fireEvent.mouseDown(sections()[2]);
    type('Conclusion: Write text', 'kept');
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();

    let answer: (saved: any) => void = () => {};
    api.Save.mockReturnValue(new Promise(resolve => (answer = resolve)) as any);
    await click(button('Save'));
    fireEvent.change(screen.getByDisplayValue('kept'), { target: { value: 'kept and more' } });
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'New name' } });
    await act(async () => answer({ ...clone(mine), ...clone(saved()), version: 4 }));
    expect(screen.getByDisplayValue('kept and more')).not.toBeNull();
    expect(screen.getByDisplayValue('New name')).not.toBeNull();
    expect(screen.getByRole('status').textContent).toBe('Changes not saved');
    api.Save.mockResolvedValue(clone(mine));
    await click(button('Save'));
    expect(api.Save.mock.calls[1][1].version).toBe(4);
  });

  it('asks before it leaves unsaved changes', async () => {
    await openPage('/report-templates/m1');
    const back = () => screen.getByRole('link', { name: 'Back to report templates' });
    fireEvent.mouseDown(sections()[3]);
    await click(button('Delete Recommendation'));
    await click(back());
    expect(screen.getByRole('alertdialog').textContent).toContain('not saved');
    await click(button('Keep editing'));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(titles()).toHaveLength(3);
    await click(back());
    await click(button('Leave'));
    expect(document.querySelector('[data-cy="template-builder"]')).toBeNull();
  });

  it('asks when the Back button of the browser is used, each time', async () => {
    await openPage('/report-templates/m1');
    type('Name', 'New name');
    for (let time = 0; time < 2; time++) {
      const popped = new Promise(resolve =>
        window.addEventListener('popstate', resolve, { once: true })
      );
      await act(async () => {
        window.history.back();
        await popped;
      });
      expect(screen.getByRole('alertdialog')).not.toBeNull();
      await click(button('Keep editing'));
      expect(screen.getByDisplayValue('New name')).not.toBeNull();
    }
  });

  it('keeps the changes when the language of the page changes', async () => {
    await openPage('/report-templates/m1');
    type('Name', 'New name');
    await act(async () => {
      await i18n.changeLanguage('fr');
    });
    expect(screen.getByDisplayValue('New name')).not.toBeNull();
    await act(async () => {
      await i18n.changeLanguage('en-US');
    });
  });

  it('leaves at once when nothing changed', async () => {
    await openPage('/report-templates/m1');
    await click(screen.getByRole('link', { name: 'Back to report templates' }));
    expect(document.querySelector('[data-cy="template-builder"]')).toBeNull();
  });

  it('is read-only for a built-in template, and still opens without the model results', async () => {
    api.Library.mockRejectedValue({ status: 503 });
    await openPage('/report-templates/builtin-coro');
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
    fireEvent.mouseDown(sections()[1]);
    expect(screen.queryByRole('button', { name: 'Insert' })).toBeNull();
    expect(chips(sections()[1])).toHaveLength(6);
    await click(button('Duplicate'));
    expect(screen.getByRole('heading', { level: 2 }).textContent).toContain('Duplicate');
  });

  it('keeps its keys from the viewer', async () => {
    await openPage('/report-templates/m1');
    const heard = jest.fn();
    document.addEventListener('keydown', heard);
    fireEvent.mouseDown(sections()[1]);
    fireEvent.keyDown(button('Insert'), { key: 'i' });
    await click(button('Insert'));
    fireEvent.keyDown(screen.getByRole('combobox', { name: 'Search' }), { key: 'i' });
    document.removeEventListener('keydown', heard);
    expect(heard).not.toHaveBeenCalled();
  });
});

describe('an AI field in the builder', () => {
  const setFlags = (aiFields: boolean) => {
    (window as any).config = { reportTemplates: { enabled: true, aiFields } };
  };
  afterEach(() => {
    (window as any).config = undefined;
  });
  const openInsert = async () => {
    await openPage('/report-templates/m1');
    fireEvent.mouseDown(sections()[2]);
    await click(button('Insert'));
  };

  const storedField = () =>
    saved()
      .content.sections.flatMap((item: any) => item.content)
      .find((item: any) => item.type === 'ai').ai;

  it('is not offered while the switch is off', async () => {
    setFlags(false);
    await openInsert();
    expect(screen.getAllByRole('tab').map(tab => tab.textContent)).toEqual([
      'Model results',
      'Questions',
      'Rules',
    ]);
    // Neither the choice, nor a way to turn a result into an AI field.
    expect(screen.queryByRole('group', { name: 'Field type' })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Edit the field/ })).toBeNull();
    expect(document.querySelector('[data-cy="ai-sparkle"]')).toBeNull();
  });

  // The author chooses, for a field, between fixed and AI.
  const form = () => document.querySelector<HTMLElement>('[data-cy="ai-field-edit"]')!;
  const inForm = (name: string | RegExp) => within(form()).getByRole('button', { name });
  const contentOf = (id: string) =>
    saved().content.sections.find((item: any) => item.id === id).content;
  /** Section 3 of the template, with only these items. */
  const conclusionOf = (items: any[]) => {
    api.Get.mockImplementation(async id => {
      const copy = clone(all[id]) as any;
      copy.content.sections[2].content = items;
      return copy;
    });
  };
  const AI = {
    type: 'ai',
    ai: {
      id: 'summary',
      label: { fr: 'Synthèse', en: 'Summary' },
      prompt: 'One sentence',
      inputs: ['diseased_vessel_count', 'syntax_band'],
    },
  };

  it('a field to insert is fixed unless the author chooses AI, and each side says what it does', async () => {
    setFlags(true);
    await openInsert();
    const choice = screen.getByRole('group', { name: 'Field type' });
    expect(
      within(choice)
        .getAllByRole('button')
        .map(item => item.textContent)
    ).toEqual(['Fixed', 'AI']);
    expect(button('Fixed').getAttribute('aria-pressed')).toBe('true');
    const said = () => document.querySelector('[data-cy="field-mode-help"]')?.textContent;
    expect(said()).toBe('Fixed: the report writes the chosen results as they are, without AI.');
    expect(screen.getByRole('listbox')).toBeTruthy();
    await click(button('AI'));
    expect(said()).toBe(
      'AI: summarizes the chosen results as you ask; you accept the text in each report.'
    );
    // What was written stays when the author looks at the other side.
    await click(button('Coronary angiogram conclusion'));
    type('What the field must say', 'My own request');
    await click(button('Fixed'));
    expect(screen.queryByLabelText('What the field must say')).toBeNull();
    await click(button('AI'));
    expect(screen.getByLabelText('What the field must say')).toHaveProperty(
      'value',
      'My own request'
    );
    expect(document.querySelector('[data-cy="ai-field-inputs"]')?.textContent).toContain(
      'Number of diseased vessels'
    );
  });

  it('an AI field made fixed writes its results, and its request comes back until the template is saved', async () => {
    setFlags(true);
    conclusionOf([AI]);
    await openPage('/report-templates/m1');
    await click(button('Edit the AI field Summary'));
    expect(inForm('AI').getAttribute('aria-pressed')).toBe('true');
    await click(inForm('Fixed'));
    expect(within(form()).queryByLabelText('What the field must say')).toBeNull();
    expect(form().querySelector('[data-cy="ai-field-inputs"]')?.textContent).toContain(
      'Results written: Number of diseased vessels'
    );
    await click(inForm('Done'));
    const conclusion = sections()[2];
    expect(conclusion.querySelector('[data-kind="ai"]')).toBeNull();
    expect(conclusion.querySelector('[data-cy="ai-sparkle"]')).toBeNull();
    expect(conclusion.querySelectorAll('[data-cy="template-chip"]')).toHaveLength(2);

    // Back to AI before saving: the same field.
    fireEvent.mouseDown(sections()[2]);
    await click(screen.getAllByRole('button', { name: /^Edit the field/ })[1]);
    expect(inForm('Fixed').getAttribute('aria-pressed')).toBe('true');
    await click(inForm('AI'));
    expect(within(form()).getByLabelText('What the field must say')).toHaveProperty(
      'value',
      'One sentence'
    );
    await click(inForm('Done'));
    await click(button('Save'));
    expect(contentOf('conclusion')).toEqual([AI]);
  });

  it('the same result written elsewhere in the section does not take the request of a field made fixed', async () => {
    setFlags(true);
    conclusionOf([{ type: 'element', element: 'syntax_band' }, { type: 'break' }, AI]);
    await openPage('/report-templates/m1');
    await click(button('Edit the AI field Summary'));
    await click(inForm('Fixed'));
    await click(inForm('Done'));
    fireEvent.mouseDown(sections()[2]);
    await click(screen.getAllByRole('button', { name: /^Edit the field/ })[0]);
    await click(inForm('AI'));
    expect(within(form()).getByLabelText('What the field must say')).toHaveProperty('value', '');
    expect(within(form()).getByLabelText('Field title')).not.toHaveProperty('value', '');
  });

  it('the request of a field saved fixed is gone', async () => {
    setFlags(true);
    conclusionOf([AI]);
    api.Save.mockImplementation(async (id, draft: any) => {
      return { ...clone(all[id]), content: draft.content, version: 2 } as any;
    });
    await openPage('/report-templates/m1');
    await click(button('Edit the AI field Summary'));
    await click(inForm('Fixed'));
    await click(inForm('Done'));
    await click(button('Save'));
    fireEvent.mouseDown(sections()[2]);
    await click(screen.getAllByRole('button', { name: /^Edit the field/ })[0]);
    await click(inForm('AI'));
    expect(within(form()).getByLabelText('What the field must say')).toHaveProperty('value', '');
  });

  it('names a result that is not offered by itself, and says when the names could not be read', async () => {
    setFlags(true);
    const single = { ...AI, ai: { ...AI.ai, inputs: ['deepcoro-syntax.band', 'gone.element'] } };
    conclusionOf([single]);
    await openPage('/report-templates/m1');
    await click(button('Edit the AI field Summary'));
    const read = () => form().querySelector('[data-cy="ai-field-inputs"]')?.textContent;
    expect(read()).toMatch(/^Results read: SYNTAX score band, a result that no longer exists/);
  });

  it('says in the AI form too why the results cannot be listed', async () => {
    setFlags(true);
    api.Library.mockRejectedValue({ status: 503, errorCode: 'REPORT_ELEMENTS_UNAVAILABLE' });
    conclusionOf([AI]);
    await openInsert();
    await click(button('AI'));
    expect(
      screen
        .getAllByRole('alert')
        .map(item => item.textContent)
        .join()
    ).not.toBe('');
    await click(button('Edit the AI field Summary'));
    expect(form().querySelector('[data-cy="ai-field-inputs"]')?.textContent).toContain(
      'a result whose name is not loaded'
    );
    expect(form().textContent).not.toContain('syntax_band');
  });

  it('opens the form of an AI field at the first click, in a section that is not selected', async () => {
    setFlags(true);
    conclusionOf([AI]);
    await openPage('/report-templates/m1');
    const section = sections()[2];
    const edit = button('Edit the AI field Summary');
    fireEvent.mouseDown(edit);
    act(() => edit.focus());
    // Selecting the section would move the button from under the pointer.
    expect(section.getAttribute('data-focused')).toBe('false');
    fireEvent.mouseUp(edit);
    await click(edit);
    expect(form()).toBeTruthy();
    await waitFor(() => expect(section.getAttribute('data-focused')).toBe('true'));
  });

  it('a right click on a button selects its section at once, and nothing later', async () => {
    setFlags(true);
    conclusionOf([AI]);
    await openPage('/report-templates/m1');
    fireEvent.mouseDown(button('Edit the AI field Summary'), { button: 2 });
    expect(sections()[2].getAttribute('data-focused')).toBe('true');
    // The menu took the end of the press: the next one is of another section.
    fireEvent.mouseDown(sections()[0]);
    fireEvent.mouseUp(sections()[0]);
    await act(() => new Promise(resolve => setTimeout(resolve, 5)));
    expect(sections()[0].getAttribute('data-focused')).toBe('true');
  });

  it('opens a stored field without a title', async () => {
    setFlags(true);
    conclusionOf([{ ...AI, ai: { ...AI.ai, label: undefined } }]);
    await openPage('/report-templates/m1');
    await click(screen.getAllByRole('button', { name: /^Edit the AI field/ })[0]);
    expect(within(form()).getByLabelText('Field title')).toHaveProperty('value', '');
  });

  it('forgets that the results could not be listed when another template opens', async () => {
    setFlags(true);
    api.Library.mockRejectedValueOnce({ status: 503, errorCode: 'REPORT_ELEMENTS_UNAVAILABLE' });
    api.Get.mockImplementation(async id => ({ ...clone(mine), id }));
    render(
      <MemoryRouter initialEntries={['/report-templates/m1']}>
        <Link to="/report-templates/m2">next</Link>
        <Routes>
          <Route
            path="/report-templates/:templateId"
            element={<BuilderPage />}
          />
        </Routes>
      </MemoryRouter>
    );
    await act(async () => undefined);
    const alerts = async () => {
      fireEvent.mouseDown(sections()[0]);
      if (!screen.queryByRole('listbox')) {
        await click(button('Insert'));
      }
      expect(screen.getByRole('listbox')).toBeTruthy();
      return screen.queryAllByRole('alert').length;
    };
    expect(await alerts()).toBe(1);
    await click(screen.getByText('next'));
    await act(async () => undefined);
    expect(await alerts()).toBe(0);
  });

  it('a field saved fixed is the results alone: nothing of the AI field is stored', async () => {
    setFlags(true);
    conclusionOf([{ type: 'text', text: { fr: 'Avant', en: 'Before' } }, { type: 'break' }, AI]);
    await openPage('/report-templates/m1');
    await click(button('Edit the AI field Summary'));
    await click(inForm('Fixed'));
    await click(inForm('Done'));
    await click(button('Save'));
    expect(contentOf('conclusion')).toEqual([
      { type: 'text', text: { fr: 'Avant', en: 'Before' } },
      { type: 'break' },
      { type: 'element', element: 'diseased_vessel_count' },
      { type: 'break' },
      { type: 'element', element: 'syntax_band' },
    ]);
  });

  it('a result of the template is made an AI field that reads it, with a request and more results', async () => {
    setFlags(true);
    conclusionOf([{ type: 'element', element: 'syntax_band' }]);
    await openPage('/report-templates/m1');
    fireEvent.mouseDown(sections()[2]);
    await click(screen.getByRole('button', { name: /^Edit the field .*SYNTAX/ }));
    await click(inForm('AI'));
    // An AI field needs a request.
    expect(inForm('Done')).toHaveProperty('disabled', true);
    fireEvent.change(within(form()).getByLabelText('What the field must say'), {
      target: { value: 'One sentence' },
    });
    fireEvent.change(within(form()).getByLabelText('Add a result'), {
      target: { value: 'diseased_vessel_count' },
    });
    await click(inForm('Done'));
    const chip = sections()[2].querySelector('[data-kind="ai"]')!;
    expect(within(chip as HTMLElement).getByRole('img', { name: 'Written by AI' }).title).toBe(
      'Written by AI'
    );
    await click(button('Save'));
    expect(contentOf('conclusion')).toEqual([
      {
        type: 'ai',
        ai: expect.objectContaining({
          prompt: 'One sentence',
          inputs: ['syntax_band', 'diseased_vessel_count'],
        }),
      },
    ]);
  });

  it('a fixed field needs a result, and cancelling leaves the field as it was', async () => {
    setFlags(true);
    conclusionOf([{ type: 'element', element: 'syntax_band' }]);
    await openPage('/report-templates/m1');
    fireEvent.mouseDown(sections()[2]);
    await click(screen.getByRole('button', { name: /^Edit the field/ }));
    await click(within(form()).getByRole('button', { name: /^Take .*SYNTAX.* out of the field$/ }));
    expect(inForm('Done')).toHaveProperty('disabled', true);
    await click(inForm('Cancel'));
    type('Name', 'Renamed');
    await click(button('Save'));
    expect(contentOf('conclusion')).toEqual([{ type: 'element', element: 'syntax_band' }]);
  });

  it('a result inside a sentence stays where it is: it is not offered as a field of its own', async () => {
    setFlags(true);
    conclusionOf([
      { type: 'text', text: { fr: 'Score', en: 'Score' } },
      { type: 'element', element: 'syntax_band' },
    ]);
    await openPage('/report-templates/m1');
    fireEvent.mouseDown(sections()[2]);
    expect(screen.queryByRole('button', { name: /^Edit the field/ })).toBeNull();
  });

  it('a sixth AI field cannot be made of a result either', async () => {
    setFlags(true);
    conclusionOf([
      ...[1, 2, 3, 4, 5].flatMap(n => [
        { type: 'ai', ai: { ...AI.ai, id: `f${n}`, label: { fr: '', en: `F${n}` } } },
        { type: 'break' },
      ]),
      { type: 'element', element: 'syntax_band' },
    ]);
    await openPage('/report-templates/m1');
    fireEvent.mouseDown(sections()[2]);
    await click(screen.getByRole('button', { name: /^Edit the field/ }));
    await click(inForm('AI'));
    fireEvent.change(within(form()).getByLabelText('What the field must say'), {
      target: { value: 'One sentence' },
    });
    expect(within(form()).getByRole('alert').textContent).toBe(
      'A template has at most 5 AI fields.'
    );
    expect(inForm('Done')).toHaveProperty('disabled', true);
  });

  it('is added with a title and a request, reads every result by default, and is saved', async () => {
    setFlags(true);
    await openInsert();
    await click(button('AI'));
    expect(button('AI').getAttribute('aria-pressed')).toBe('true');
    expect(button('Add the field')).toHaveProperty('disabled', true);
    type('Field title', 'Summary');
    expect(button('Add the field')).toHaveProperty('disabled', true);
    type('What the field must say', 'One sentence on the coronary findings');
    expect(screen.getByLabelText('What the field must say')).toHaveProperty('maxLength', 500);
    expect(document.querySelector('[data-cy="ai-field-inputs"]')?.textContent).toContain(
      'Results read: Every result of the template'
    );
    await click(button('Add the field'));
    const conclusion = sections().find(item => item.getAttribute('aria-label') === 'Conclusion')!;
    expect(chips(conclusion).at(-1)).toBe('AI field: One sentence on the coronary findingsEdit×');
    expect(conclusion.querySelector('[data-cy="template-chip"][data-kind="ai"]')).not.toBeNull();
    await click(button('Save'));
    const stored = saved().content.sections.find((item: any) => item.id === 'conclusion').content;
    expect(stored.at(-1)).toEqual({
      type: 'ai',
      ai: {
        id: 'summary',
        label: { fr: '', en: 'Summary' },
        prompt: 'One sentence on the coronary findings',
      },
    });
    expect(stored.at(-2)).toEqual({ type: 'break' });
  });

  it('offers ready-made examples that fill the title, the request and the results read', async () => {
    setFlags(true);
    await openInsert();
    await click(button('AI'));
    await click(button('Coronary angiogram conclusion'));
    expect(screen.getByLabelText('Field title')).toHaveProperty('value', 'Conclusion');
    expect((screen.getByLabelText('What the field must say') as HTMLTextAreaElement).value).toMatch(
      /^Summarize the coronary disease in one or two sentences/
    );
    expect(document.querySelector('[data-cy="ai-field-inputs"]')?.textContent).toContain(
      'Number of diseased vessels'
    );
    await click(button('Add the field'));
    await click(button('Save'));
    const field = saved()
      .content.sections.flatMap((item: any) => item.content)
      .find((item: any) => item.type === 'ai').ai;
    expect(field.inputs).toContain('diseased_vessel_count');
    expect(field.inputs).toContain('syntax_band');
    // The title of an example is kept in both languages: a French report has its French title.
    expect(field.label).toEqual({ fr: 'Conclusion', en: 'Conclusion' });
  });

  it('a title the author wrote over the example is of the language being written only', async () => {
    setFlags(true);
    await openInsert();
    await click(button('AI'));
    await click(button('Coronary angiogram conclusion'));
    type('Field title', 'Impression');
    await click(button('Add the field'));
    await click(button('Save'));
    expect(storedField().label).toEqual({ fr: '', en: 'Impression' });
  });

  it('its tab has neither the search nor the list of results', async () => {
    setFlags(true);
    await openInsert();
    type('Search', 'no such result anywhere');
    expect(screen.getByText('Nothing matches this search.')).toBeTruthy();
    await click(button('AI'));
    expect(screen.queryByText('Nothing matches this search.')).toBeNull();
    expect(screen.queryByRole('combobox', { name: 'Search' })).toBeNull();
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(screen.getByLabelText('What the field must say').getAttribute('aria-describedby')).toBe(
      document.querySelector('[data-cy="ai-field-help"]')?.id
    );
  });

  it('a template has at most five: the sixth is refused before it is written', async () => {
    setFlags(true);
    await openPage('/report-templates/m1');
    for (let count = 1; count <= 5; count++) {
      fireEvent.mouseDown(sections()[2]);
      await click(button('Insert'));
      await click(button('AI'));
      expect(screen.queryByRole('alert')).toBeNull();
      type('Field title', `Field ${count}`);
      type('What the field must say', 'One sentence');
      await click(button('Add the field'));
    }
    expect(document.querySelectorAll('[data-cy="template-chip"][data-kind="ai"]')).toHaveLength(5);
    fireEvent.mouseDown(sections()[2]);
    await click(button('Insert'));
    await click(button('AI'));
    expect(screen.getByRole('alert').textContent).toBe('A template has at most 5 AI fields.');
    type('Field title', 'Field 6');
    type('What the field must say', 'One sentence');
    expect(button('Add the field')).toHaveProperty('disabled', true);
  });

  const addSummary = async () => {
    await openInsert();
    await click(button('AI'));
    type('Field title', 'Summary');
    type('What the field must say', 'One sentence');
    await click(button('Add the field'));
  };

  it('has its title and its request changed in place, within the same limits', async () => {
    setFlags(true);
    await addSummary();
    await click(button('Edit the AI field Summary'));
    const form = document.querySelector<HTMLElement>('[data-cy="ai-field-edit"]')!;
    const title = within(form).getByLabelText('Field title');
    const request = within(form).getByLabelText('What the field must say');
    expect(title).toHaveProperty('value', 'Summary');
    expect(request).toHaveProperty('value', 'One sentence');
    expect(request).toHaveProperty('maxLength', 500);
    expect(form.querySelector('[data-cy="ai-field-help"]')?.textContent).toBe(
      'The AI chooses which of these results to say, and in which order; the sentences are then written from the results. Never write the name of a patient. 12 / 500 characters'
    );
    expect(request.getAttribute('aria-describedby')).toBe(
      form.querySelector('[data-cy="ai-field-help"]')?.id
    );
    expect(form.querySelector('[data-cy="ai-field-inputs"]')?.textContent).toContain(
      'Results read: Every result of the template'
    );
    // Neither may be empty.
    fireEvent.change(request, { target: { value: '   ' } });
    expect(within(form).getByRole('button', { name: 'Done' })).toHaveProperty('disabled', true);
    fireEvent.change(request, {
      target: { value: `Two sentences\non the left ventricle ${'x'.repeat(600)}` },
    });
    fireEvent.change(title, { target: { value: ' Left ventricle ' } });
    await click(within(form).getByRole('button', { name: 'Done' }));
    expect(document.querySelector('[data-cy="ai-field-edit"]')).toBeNull();
    await click(button('Save'));
    const field = storedField();
    expect(field.id).toBe('summary');
    expect(field.label).toEqual({ fr: '', en: 'Left ventricle' });
    expect(field.prompt).toHaveLength(500);
    expect(field.prompt.startsWith('Two sentences on the left ventricle x')).toBe(true);
  });

  it('the change belongs to its field, whatever moves above it', async () => {
    setFlags(true);
    await addSummary();
    fireEvent.mouseDown(sections()[2]);
    await click(button('Insert'));
    await click(button('AI'));
    type('Field title', 'Second');
    type('What the field must say', 'Another sentence');
    await click(button('Add the field'));
    await click(button('Edit the AI field Second'));
    const form = () => document.querySelector<HTMLElement>('[data-cy="ai-field-edit"]')!;
    fireEvent.change(within(form()).getByLabelText('What the field must say'), {
      target: { value: 'Changed request of the second' },
    });
    // The field above it goes: every place after it shifts.
    await click(button('Remove Summary'));
    expect(within(form()).getByLabelText('Field title')).toHaveProperty('value', 'Second');
    await click(within(form()).getByRole('button', { name: 'Done' }));
    await click(button('Save'));
    const fields = saved()
      .content.sections.flatMap((item: any) => item.content)
      .filter((item: any) => item.type === 'ai');
    expect(fields.map((item: any) => [item.ai.id, item.ai.prompt])).toEqual([
      ['second', 'Changed request of the second'],
    ]);
  });

  it('a change is of one language: changing the language of the template ends it', async () => {
    setFlags(true);
    await addSummary();
    await click(button('Edit the AI field Summary'));
    type('Field title', 'Summary, changed');
    await click(screen.getByText('FR'));
    expect(document.querySelector('[data-cy="ai-field-edit"]')).toBeNull();
    await click(button('Save'));
    // The English title was never written into the French one.
    expect(storedField().label).toEqual({ fr: '', en: 'Summary' });
  });

  it('shows the results an example reads, and lets the author read every result instead', async () => {
    setFlags(true);
    await openInsert();
    await click(button('AI'));
    await click(button('Coronary angiogram conclusion'));
    await click(button('Add the field'));
    await click(button('Edit the AI field Conclusion'));
    const form = document.querySelector<HTMLElement>('[data-cy="ai-field-edit"]')!;
    const inputs = () => form.querySelector('[data-cy="ai-field-inputs"]')?.textContent;
    expect(inputs()).toContain('Results read: Number of diseased vessels');
    await click(within(form).getByRole('button', { name: 'Read every result of the template' }));
    expect(inputs()).toContain('Results read: Every result of the template');
    await click(within(form).getByRole('button', { name: 'Done' }));
    await click(button('Save'));
    expect(storedField()).not.toHaveProperty('inputs');
  });

  it('shows the title of this language only, and writes nothing into the other', async () => {
    setFlags(true);
    await addSummary();
    await click(screen.getByText('FR'));
    // The chip still names the field by the title it has; the form is of French alone.
    await click(button('Edit the AI field Summary'));
    const form = document.querySelector<HTMLElement>('[data-cy="ai-field-edit"]')!;
    const title = within(form).getByLabelText('Field title');
    expect(title).toHaveProperty('value', '');
    expect(title).toHaveProperty('placeholder', 'Summary');
    fireEvent.change(within(form).getByLabelText('What the field must say'), {
      target: { value: 'Deux phrases' },
    });
    await click(within(form).getByRole('button', { name: 'Done' }));
    await click(button('Save'));
    expect(storedField()).toEqual({
      id: 'summary',
      label: { fr: '', en: 'Summary' },
      prompt: 'Deux phrases',
    });
  });

  it('names the results a field reads by their name in the registry, never by their id', async () => {
    setFlags(true);
    api.Get.mockImplementation(async id => {
      const copy = clone(all[id]) as any;
      copy.content.sections[0].content.push(
        { type: 'break' },
        {
          type: 'ai',
          ai: {
            id: 'summary',
            label: { fr: '', en: 'Summary' },
            prompt: 'One sentence',
            // Neither is written by the template; the second is no longer in the registry.
            inputs: ['syntax_band', 'retired.element'],
          },
        }
      );
      return copy;
    });
    await openPage('/report-templates/m1');
    await click(button('Edit the AI field Summary'));
    const read = document.querySelector('[data-cy="ai-field-inputs"]')?.textContent ?? '';
    expect(read).toContain('a result that no longer exists');
    expect(read).not.toContain('syntax_band');
    expect(read).not.toContain('retired.element');
    expect(read).toMatch(/^Results read: [^,]*SYNTAX[^,]*, a result that no longer exists/);
  });

  it('with the switch off, every line of a template without an AI field is where it was', async () => {
    const lines = () =>
      sections().map(section => section.querySelectorAll('[data-cy="template-line"]').length);
    const blank = (template: any) => {
      const copy = clone(template);
      // An empty line between two lines, and one at the end: lines of the template like any other.
      copy.content.sections[0].content.push({ type: 'break' }, { type: 'break' });
      return copy;
    };
    api.Get.mockImplementation(async id => blank(all[id]));
    setFlags(true);
    await openPage('/report-templates/m1');
    const on = lines();
    cleanup();
    setFlags(false);
    await openPage('/report-templates/m1');
    expect(lines()).toEqual(on);
    expect(on[0]).toBeGreaterThanOrEqual(3);
  });

  it('keeps the field as it was when the change is cancelled', async () => {
    setFlags(true);
    await addSummary();
    await click(button('Edit the AI field Summary'));
    type('What the field must say', 'Something else');
    await click(button('Cancel'));
    await click(button('Save'));
    expect(storedField().prompt).toBe('One sentence');
  });

  it('cannot be changed by someone who cannot edit the template, or while the switch is off', async () => {
    const withField = (template: any) => {
      const copy = clone(template);
      copy.content.sections[0].content.push(
        { type: 'break' },
        {
          type: 'ai',
          ai: { id: 'summary', label: { fr: '', en: 'Summary' }, prompt: 'One sentence' },
        }
      );
      return copy;
    };
    const edit = () => screen.queryByRole('button', { name: /^Edit the AI field/ });
    // A template of a colleague: read-only.
    setFlags(true);
    api.Get.mockImplementation(async id => withField(all[id]));
    await openPage('/report-templates/w1');
    expect(document.querySelector('[data-cy="template-chip"][data-kind="ai"]')).not.toBeNull();
    expect(edit()).toBeNull();
    cleanup();
    // Mine, with the switch on, then off: the field stays in the template, untouched.
    await openPage('/report-templates/m1');
    expect(edit()).not.toBeNull();
    cleanup();
    setFlags(false);
    await openPage('/report-templates/m1');
    expect(edit()).toBeNull();
    // Neither shown nor removable: it cannot be deleted by someone who cannot see it.
    expect(document.querySelector('[data-kind="ai"]')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Remove Summary' })).toBeNull();
    expect(document.body.textContent).not.toContain('One sentence');
    type('Name', 'Renamed');
    await click(button('Save'));
    expect(storedField()).toEqual({
      id: 'summary',
      label: { fr: '', en: 'Summary' },
      prompt: 'One sentence',
    });
  });

  it('can be removed like any other chip', async () => {
    setFlags(true);
    await openInsert();
    await click(button('AI'));
    type('Field title', 'Summary');
    type('What the field must say', 'One sentence');
    await click(button('Add the field'));
    await click(button('Remove Summary'));
    const conclusion = sections().find(item => item.getAttribute('aria-label') === 'Conclusion')!;
    expect(conclusion.querySelector('[data-kind="ai"]')).toBeNull();
  });
});
