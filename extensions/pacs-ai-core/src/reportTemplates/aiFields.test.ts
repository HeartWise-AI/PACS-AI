import {
  aiStateIn,
  generatesByItself,
  generating,
  replacesUserText,
  withAiResult,
  type AiFieldState,
} from './aiFields';
import { reportTemplateAiFieldsEnabled } from './flag';
import { plainReport, reportBlocks } from './reportText';
import type { AiFieldResult, FilledReport } from './types';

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
  ...(withAiResult(generating('fr', 1), 1, written) as AiFieldState),
  ...change,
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
    expect(reportBlocks(report, {}, 'fr', { conclusion: state() })).toEqual([]);
    expect(plainReport(report, {}, 'fr', { ai: { conclusion: state() } })).toBe('Coro');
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
    const ai = { conclusion: state() };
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
    const ai = { conclusion: state() };
    const key = 'conclusion/conclusion.1';
    const [line] = reportBlocks(report, { [key]: 'Atteinte de 3 vaisseaux.' }, 'fr', ai)[0].lines;
    expect(line).toMatchObject({ text: 'Atteinte de 3 vaisseaux.', edited: true });
    expect(reportBlocks(report, { [key]: '' }, 'fr', ai)).toEqual([]);
  });

  it('never shows a text that was refused, has missing results or did not come', () => {
    for (const refused of ['refused', 'missing_inputs', 'unavailable'] as const) {
      const answer = { ...written, state: refused, text: 'Maladie de 2 vaisseaux.' };
      const next = withAiResult(generating('fr', 1), 1, answer) as AiFieldState;
      expect(next).toMatchObject({ status: refused, text: '', sources: [] });
      expect(reportBlocks(report, {}, 'fr', { conclusion: next })[0].lines[0].text).toBe('');
    }
    // No answer at all, and "written" without a text.
    expect(withAiResult(generating('fr', 1), 1, null)).toMatchObject({
      status: 'unavailable',
      text: '',
    });
    expect(withAiResult(generating('fr', 1), 1, { ...written, text: '  ' })).toMatchObject({
      status: 'refused',
      text: '',
    });
  });

  it('drops the answer of an earlier request', () => {
    const later = generating('fr', 2);
    expect(withAiResult(later, 1, written)).toBe(later);
    expect(withAiResult(undefined, 1, written)).toBeUndefined();
    expect(withAiResult(later, 2, written)).toMatchObject({ status: 'written', accepted: false });
  });
});

describe('generating', () => {
  it('happens by itself once, and never over a line the user wrote', () => {
    expect(generatesByItself(undefined, false)).toBe(true);
    expect(generatesByItself(undefined, true)).toBe(false);
    for (const status of [
      'generating',
      'written',
      'refused',
      'missing_inputs',
      'unavailable',
    ] as const) {
      expect(generatesByItself(state({ status }), false)).toBe(false);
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
