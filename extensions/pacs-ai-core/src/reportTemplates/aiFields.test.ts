import {
  aiStateFor,
  aiStateIn,
  generatesByItself,
  generating,
  replacesUserText,
  toReview,
  withAiResult,
  withAiState,
  type AiFields,
  type AiFieldState,
} from './aiFields';
import { reportTemplateAiFieldsEnabled } from './flag';
import { carryReport, plainReport, reportBlocks } from './reportText';
import type { AiFieldResult, FilledReport } from './types';

const carried = (...args: Parameters<typeof carryReport>) => carryReport(...args).edits;

// Invented results. The report is what api-pacs renders for a template with one AI field.
const source = { kind: 'ai' as const };
const report: FilledReport = {
  template: { id: 't1', name: { fr: 'Coro', en: 'Angiogram' }, dotPhrase: '.c', version: 1 },
  studyInstanceUID: '2.25.4242',
  renderedAt: '2026-12-29T10:00:00Z',
  sections: [
    {
      id: 'conclusion',
      title: { fr: 'Conclusion', en: 'Conclusion' },
      sentences: [
        {
          id: 'conclusion.1',
          label: { fr: 'Conclusion', en: 'Conclusion' },
          text: { fr: '', en: '' },
          state: 'ai_field',
          aiField: 'conclusion',
          source,
          sources: [source],
        },
      ],
    },
  ],
  pending: [],
  omitted: [],
};
const written: AiFieldResult = {
  field: 'conclusion',
  language: 'fr',
  state: 'written',
  text: ' Maladie coronarienne de 3 vaisseaux, sévère. Score SYNTAX élevé (46,1 points). ',
  missing: [],
  sources: [{ kind: 'model', modelName: 'DeepCORO-SYNTAX', modelVersion: '6.2.0' }],
};
const state = (change: Partial<AiFieldState> = {}): AiFieldState => ({
  ...(withAiResult(generating(1), 1, written) as AiFieldState),
  ...change,
});
const one = (value: AiFieldState, language: 'fr' | 'en' = 'fr'): AiFields => ({
  conclusion: { [language]: value },
});
const setFlags = (reportTemplates?: unknown) => {
  (window as any).config = { reportTemplates };
};

afterEach(() => setFlags());

describe('the switch of AI fields', () => {
  it('is off unless the config turns it on, and needs the templates', () => {
    for (const config of [
      undefined,
      {},
      { enabled: true },
      { enabled: true, aiFields: false },
      { enabled: true, aiFields: 'maybe' },
      { enabled: false, aiFields: true },
      { aiFields: true },
    ]) {
      setFlags(config);
      expect(reportTemplateAiFieldsEnabled()).toBe(false);
    }
    setFlags({ enabled: true, aiFields: true });
    expect(reportTemplateAiFieldsEnabled()).toBe(true);
    setFlags({ enabled: 'true', aiFields: 'true' });
    expect(reportTemplateAiFieldsEnabled()).toBe(true);
  });

  it('off: the line of an AI field is not a line, also when a text was stored for it', () => {
    setFlags({ enabled: true });
    expect(reportBlocks(report, {}, 'fr', one(state()))).toEqual([]);
    expect(plainReport(report, {}, 'fr', { ai: one(state()) })).toBe('Coro');
  });
});

describe('an AI field in a report', () => {
  beforeEach(() => setFlags({ enabled: true, aiFields: true }));

  it('keeps its line while it is empty, and is not part of the copied text', () => {
    const [block] = reportBlocks(report, {}, 'fr', {});
    expect(block.lines).toHaveLength(1);
    expect(block.lines[0]).toMatchObject({ text: '', edited: false, ai: { field: 'conclusion' } });
    expect(block.lines[0].ai?.state).toBeUndefined();
    expect(plainReport(report, {}, 'fr')).toBe('Coro');
  });

  it('shows the text only in the language it was asked in', () => {
    const ai = one(state());
    expect(reportBlocks(report, {}, 'fr', ai)[0].lines[0].text).toBe(
      'Maladie coronarienne de 3 vaisseaux, sévère. Score SYNTAX élevé (46,1 points).'
    );
    expect(reportBlocks(report, {}, 'en', ai)[0].lines[0].text).toBe('');
    expect(aiStateIn(ai, 'conclusion', 'en')).toBeUndefined();
    expect(plainReport(report, {}, 'fr', { ai })).toBe(
      'Coro\n\nConclusion\nConclusion : Maladie coronarienne de 3 vaisseaux, sévère. Score SYNTAX élevé (46,1 points).'
    );
  });

  it("is the user's line once edited, and goes when the user empties it", () => {
    const ai = one(state());
    const key = 'conclusion/conclusion.1';
    const [line] = reportBlocks(report, { [key]: 'Atteinte de 3 vaisseaux.' }, 'fr', ai)[0].lines;
    expect(line).toMatchObject({ text: 'Atteinte de 3 vaisseaux.', edited: true });
    expect(reportBlocks(report, { [key]: '' }, 'fr', ai)).toEqual([]);
  });

  it('never shows a text that was refused, has missing results or did not come', () => {
    for (const refused of ['refused', 'missing_inputs', 'unavailable', 'limited'] as const) {
      const answer = { ...written, state: refused, text: 'Maladie de 2 vaisseaux.' };
      const next = withAiResult(generating(1), 1, answer) as AiFieldState;
      expect(next).toMatchObject({ status: refused, text: '', sources: [] });
      expect(reportBlocks(report, {}, 'fr', one(next))[0].lines[0].text).toBe('');
    }
    // No answer at all, and "written" without a text.
    expect(withAiResult(generating(1), 1, null)).toMatchObject({
      status: 'unavailable',
      text: '',
    });
    expect(withAiResult(generating(1), 1, { ...written, text: '  ' })).toMatchObject({
      status: 'refused',
      text: '',
    });
  });

  it('drops the answer of an earlier request', () => {
    const later = generating(2);
    expect(withAiResult(later, 1, written)).toBe(later);
    expect(withAiResult(undefined, 1, written)).toBeUndefined();
    expect(withAiResult(later, 2, written)).toMatchObject({ status: 'written', accepted: false });
  });
});

describe('generating', () => {
  it('happens by itself once, and never over a line the user wrote', () => {
    expect(generatesByItself({}, 'conclusion', false)).toBe(true);
    expect(generatesByItself(undefined, 'conclusion', false)).toBe(true);
    expect(generatesByItself({}, 'conclusion', true)).toBe(false);
    for (const status of [
      'generating',
      'written',
      'refused',
      'missing_inputs',
      'unavailable',
      'limited',
    ] as const) {
      expect(generatesByItself(one(state({ status })), 'conclusion', false)).toBe(false);
      // Nor in the other language: there the user asks.
      expect(generatesByItself(one(state({ status }), 'en'), 'conclusion', false)).toBe(false);
    }
  });

  it('asks before it replaces words of the user or a text the user accepted', () => {
    expect(replacesUserText(state(), true, 'Atteinte de 3 vaisseaux.')).toBe(true);
    expect(replacesUserText(undefined, true, 'Mon texte')).toBe(true);
    expect(replacesUserText(state({ accepted: true }), false, undefined)).toBe(true);
    // The model's own text, a refused one, and a line the user emptied are replaced at once.
    expect(replacesUserText(state(), false, undefined)).toBe(false);
    expect(replacesUserText(state({ status: 'refused', text: '' }), false, '')).toBe(false);
    expect(replacesUserText(undefined, true, '  ')).toBe(false);
  });
});

describe('the two languages of a field', () => {
  beforeEach(() => setFlags({ enabled: true, aiFields: true }));

  it('each keeps its own text: asking in one never replaces the other', () => {
    const french = state({ accepted: true });
    let ai = one(french);
    ai = withAiState(ai, 'conclusion', 'en', generating(2));
    expect(aiStateIn(ai, 'conclusion', 'fr')).toBe(french);
    expect(aiStateIn(ai, 'conclusion', 'en')?.status).toBe('generating');
    ai = withAiState(ai, 'conclusion', 'en', {
      ...state({ text: 'Three-vessel coronary artery disease.' }),
      request: 2,
    });
    expect(reportBlocks(report, {}, 'fr', ai)[0].lines[0].text).toContain('3 vaisseaux');
    expect(reportBlocks(report, {}, 'en', ai)[0].lines[0].text).toBe(
      'Three-vessel coronary artery disease.'
    );
    expect(aiStateIn(ai, 'conclusion', 'fr')?.accepted).toBe(true);
  });
});

describe('what is still to review', () => {
  beforeEach(() => setFlags({ enabled: true, aiFields: true }));

  it('is a written text the user neither accepted nor edited', () => {
    expect(toReview(state(), false)).toBe(true);
    expect(toReview(state({ accepted: true }), false)).toBe(false);
    expect(toReview(state(), true)).toBe(false);
    expect(toReview(state({ status: 'refused', text: '' }), false)).toBe(false);
    expect(toReview(undefined, false)).toBe(false);
  });

  it('is marked on its own line of the copied text', () => {
    const mark = 'rédigé par IA, non accepté';
    expect(plainReport(report, {}, 'fr', { ai: one(state()), aiMark: mark })).toMatch(
      /points\)\. \[rédigé par IA, non accepté\]$/
    );
    for (const [ai, edits] of [
      [one(state({ accepted: true })), {}],
      [one(state()), { 'conclusion/conclusion.1': 'Mon texte.' }],
    ] as const) {
      expect(plainReport(report, edits, 'fr', { ai, aiMark: mark })).not.toContain(mark);
    }
  });

  it('carries the cautions and the predicted mark of a written text only', () => {
    const cautions = [{ fr: 'Prédiction : ne remplace pas une mesure.', en: 'Prediction.' }];
    const answer = { ...written, cautions, predicted: true };
    expect(withAiResult(generating(1), 1, answer)).toMatchObject({ cautions, predicted: true });
    expect(withAiResult(generating(1), 1, { ...answer, state: 'refused' })).toMatchObject({
      cautions: [],
      predicted: false,
    });
    expect(withAiResult(generating(1), 1, written)).toMatchObject({
      cautions: [],
      predicted: false,
    });
  });
});

describe('a line of the service that is not what it says', () => {
  beforeEach(() => setFlags({ enabled: true, aiFields: true }));

  it('an AI line without the id of its field is not shown, whatever text it carries', () => {
    const broken: FilledReport = {
      ...report,
      sections: [
        {
          ...report.sections[0],
          sentences: [
            {
              ...report.sections[0].sentences[0],
              aiField: '',
              text: { fr: 'Maladie de 2 vaisseaux.', en: 'Two-vessel disease.' },
            },
          ],
        },
      ],
    };
    expect(reportBlocks(broken, {}, 'fr', {})).toEqual([]);
    expect(plainReport(broken, {}, 'fr')).toBe('Coro');
  });

  it('an edit follows its own AI field when the report is filled again', () => {
    const line = (id: string, aiField: string) => ({
      ...report.sections[0].sentences[0],
      id,
      aiField,
    });
    const two = (sentences: FilledReport['sections'][0]['sentences']): FilledReport => ({
      ...report,
      sections: [{ ...report.sections[0], sentences }],
    });
    // Both fields have the same title and an empty text; the first one is no longer written.
    const before = two([line('conclusion.1', 'first'), line('conclusion.2', 'second')]);
    const after = two([line('conclusion.1', 'second')]);
    expect(carried(before, after, { 'conclusion/conclusion.1': 'Texte du premier.' })).toEqual({
      // On a line of its own: it is not the text of the second field.
      'conclusion/kept.conclusion.1': 'Texte du premier.',
    });
    expect(carried(before, after, { 'conclusion/conclusion.2': 'Texte du second.' })).toEqual({
      'conclusion/conclusion.1': 'Texte du second.',
    });
  });
});

// The second review: a text is the text of the report it was written from, and of no other.
describe('a text and the report it was written from', () => {
  const state: AiFieldState = {
    ...generating(1, 'b1'),
    status: 'written',
    text: 'Maladie coronarienne de 3 vaisseaux.',
    sources: [{ kind: 'model', modelName: 'DeepCORO-JEPA' }],
    cautions: [{ fr: 'Somme non évaluée.', en: 'Sum not evaluated.' }],
    predicted: true,
    accepted: true,
  };
  const sentence = (basis?: string) => ({
    ...report.sections[0].sentences[0],
    aiBasis: basis,
  });
  const filled = (basis?: string): FilledReport => ({
    ...report,
    sections: [{ ...report.sections[0], sentences: [sentence(basis)] }],
  });
  const line = (basis?: string, edits = {}) =>
    reportBlocks(filled(basis), edits, 'fr', { conclusion: { fr: state } })[0].lines[0];

  beforeEach(() => {
    (window as any).config = { reportTemplates: { enabled: true, aiFields: true } };
  });
  afterEach(() => {
    (window as any).config = undefined;
  });

  it('is shown beside the line with the same basis', () => {
    expect(aiStateFor(state, 'b1')).toEqual({ state, stale: false });
    expect(line('b1')).toMatchObject({ text: state.text, ai: { stale: false, state } });
  });

  it.each([['b2'], [''], [undefined]])('is out of date beside a line of basis %s', basis => {
    const shown = aiStateFor(state, basis);
    expect(shown.stale).toBe(true);
    expect(shown.state).toMatchObject({
      status: 'out_of_date',
      text: '',
      sources: [],
      cautions: [],
      predicted: false,
      accepted: false,
    });
    const stale = line(basis);
    expect(stale.text).toBe('');
    expect(stale.ai?.stale).toBe(true);
    // Neither to review nor accepted: it is not a text of this report at all.
    expect(toReview(stale.ai?.state, stale.edited)).toBe(false);
    // And it is in no copy of the report.
    expect(
      plainReport(filled(basis), {}, 'fr', { ai: { conclusion: { fr: state } }, aiMark: 'IA' })
    ).not.toContain('Maladie');
  });

  it('an edit of the line of a field stays when what the field reads changed, and is held', () => {
    const edits = { 'conclusion/conclusion.1': 'Atteinte de 3 vaisseaux.' };
    expect(carryReport(filled('b1'), filled('b1'), edits)).toMatchObject({ edits, held: [] });
    expect(carryReport(filled('b1'), filled('b2'), edits)).toMatchObject({
      edits,
      held: Object.keys(edits),
    });
  });

  it('an answer is the text of the request only when it names the basis that was asked for', () => {
    const asked = generating(4, 'b1');
    const answer: AiFieldResult = {
      field: 'conclusion',
      language: 'fr',
      state: 'written',
      text: 'Texte.',
      basis: 'b1',
      missing: [],
      sources: [],
    };
    expect(withAiResult(asked, 4, answer)).toMatchObject({ status: 'written', text: 'Texte.' });
    expect(withAiResult(asked, 4, { ...answer, basis: 'b2' })).toMatchObject({
      status: 'out_of_date',
      text: '',
    });
    expect(withAiResult(asked, 4, { ...answer, basis: undefined })).toMatchObject({
      status: 'out_of_date',
      text: '',
    });
    // A state this viewer does not know is not shown as one it knows, and its words are not shown.
    expect(
      withAiResult(asked, 4, {
        ...answer,
        state: 'approved' as AiFieldResult['state'],
        reason: { fr: 'Validé', en: 'Approved' },
      })
    ).toMatchObject({ status: 'unavailable', text: '', reason: null });
  });

  it('a text of the model is shown as every line of a model is: without its flag', () => {
    const flagged = {
      ...state,
      text: 'Cx : mid LCx mild to moderate ~40% (flagged by the model, to verify).',
    };
    const shown = reportBlocks(filled('b1'), {}, 'fr', { conclusion: { fr: flagged } })[0].lines[0];
    expect(shown.text).toBe('Cx : mid LCx mild to moderate ~40%.');
  });
});
