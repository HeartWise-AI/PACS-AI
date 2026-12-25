import { STEP_TEMPLATES, countTools, formatDuration, stepLabel, totalDuration } from './activity';
import { chatBoxLocales, setTestLocale, translate } from '../testUtils/chatBoxTranslation';
import type { ChatActivityStep } from '../types';

const step = (overrides: Partial<ChatActivityStep>): ChatActivityStep => ({
  id: 1,
  key: 'tool',
  kind: 'tool',
  label: 'Using a tool',
  model: null,
  status: 'done',
  ...overrides,
});

describe('chat activity labels', () => {
  afterEach(() => setTestLocale('en-US'));

  it('translates a step from its machine key and model name', () => {
    setTestLocale('fr');
    expect(
      stepLabel(
        step({
          key: 'model_result',
          model: 'DeepCORO-JEPA',
          label: 'Reading the stored DeepCORO-JEPA result',
        }),
        translate
      )
    ).toBe('Lecture du résultat DeepCORO-JEPA enregistré');
    expect(
      stepLabel(
        step({ key: 'run_model', model: 'DeepCORO-SCAD', label: 'Running DeepCORO-SCAD' }),
        translate
      )
    ).toBe('Exécution de DeepCORO-SCAD');
    expect(stepLabel(step({ key: 'web_search', label: 'Searching the web' }), translate)).toBe(
      'Recherche sur le Web'
    );
    expect(
      stepLabel(step({ key: 'delegate_angiogram', kind: 'delegation', label: 'x' }), translate)
    ).toBe('Consultation du spécialiste en angiographie');
  });

  it('labels a model registered tomorrow without a code change', () => {
    expect(
      stepLabel(
        step({ key: 'model_result', model: 'DeepCORO-FUTURE', label: 'backend label' }),
        translate
      )
    ).toBe('Reading the stored DeepCORO-FUTURE result');
  });

  it('uses the generic template when a model step has no model name', () => {
    expect(stepLabel(step({ key: 'model_result', label: 'backend' }), translate)).toBe(
      'Reading a stored model result'
    );
    expect(stepLabel(step({ key: 'run_model', model: '  ', label: 'backend' }), translate)).toBe(
      'Running a model'
    );
  });

  it('falls back to the backend label for a key it does not know', () => {
    setTestLocale('fr');
    expect(
      stepLabel(step({ key: 'brand_new_step', label: 'Measuring something new' }), translate)
    ).toBe('Measuring something new');
    // A template that needs a model, on a step without one.
    expect(
      stepLabel(step({ key: 'model_result_or_run', label: 'Getting a result' }), translate)
    ).toBe('Getting a result');
  });

  it('falls back to the backend label when the translation is missing', () => {
    const untranslated = (key: string) => key;
    expect(stepLabel(step({ key: 'web_read', label: 'Reading a source' }), untranslated)).toBe(
      'Reading a source'
    );
  });

  it('formats durations', () => {
    expect(formatDuration(140, translate)).toBe('<1 s');
    expect(formatDuration(1400, translate)).toBe('1 s');
    expect(formatDuration(58_200, translate)).toBe('58 s');
    expect(formatDuration(65_000, translate)).toBe('1 min 5 s');
    expect(formatDuration(null, translate)).toBe('');
    expect(formatDuration(undefined, translate)).toBe('');
    expect(formatDuration(-5, translate)).toBe('');
  });

  it('counts tool calls, not delegations', () => {
    const steps = [
      step({ id: 1, kind: 'delegation', key: 'delegate_angiogram' }),
      step({ id: 2 }),
      step({ id: 3 }),
    ];
    expect(countTools({ steps })).toBe(2);
    expect(countTools({ steps: steps.slice(0, 1) })).toBe(1);
  });

  it('reads the total time from the server or from the timestamps', () => {
    expect(totalDuration({ elapsed_ms: 58_000, steps: [] })).toBe(58_000);
    expect(
      totalDuration({
        started_at: '2026-11-14T22:27:20.000Z',
        ended_at: '2026-11-14T22:27:32.500Z',
        steps: [],
      })
    ).toBe(12_500);
    expect(totalDuration({ steps: [] })).toBeNull();
  });
});

// Every step key of the chat backend (observability/activity.py and the optional skills).
const BACKEND_STEP_KEYS = [
  'delegate_angiogram',
  'delegate_echo',
  'delegate_ecg',
  'delegate_web',
  'delegate',
  'model_result',
  'model_result_or_run',
  'run_model',
  'study_models',
  'all_model_results',
  'coronary_findings',
  'verify_study',
  'web_search',
  'web_read',
  'read_reference',
  'plan',
  'tool',
  'delegate_reports',
  'delegate_management',
  'delegate_dictation',
  'delegate_tavi',
  'findings_summary',
  'revascularization_evidence',
  'select_patient_studies',
  'angiogram_history_results',
  'echo_history_results',
  'read_tavi_report',
  'tavi_sizing',
  'tavi_angiogram',
  'tavi_ecg',
  'list_files',
  'find_files',
  'search_files',
  'write_file',
  'edit_file',
  'execute',
  'skills',
  'ask_question',
  'echo_ensemble',
  'model_runs',
  'read_attached_ecg',
  'stored_ecg',
  'web_search_mode',
];

describe('step templates', () => {
  afterEach(() => setTestLocale('en-US'));

  it.each([
    ['en-US', 'Summarizing the findings of the study'],
    ['fr', "Synthèse des résultats de l'examen"],
  ])('%s: the summary of the findings', (locale, text) => {
    setTestLocale(locale);
    expect(stepLabel(step({ key: 'findings_summary', label: 'backend' }), translate)).toBe(text);
  });

  it.each(BACKEND_STEP_KEYS)('%s has a template', key => {
    expect(STEP_TEMPLATES).toHaveProperty(key);
  });

  it.each(Object.entries(STEP_TEMPLATES))('%s has its texts in every language', (_key, item) => {
    const names = Object.values(item);
    expect(names.length).toBeGreaterThan(0);
    for (const name of names) {
      const texts = Object.values(chatBoxLocales).map(messages => messages[name]);
      expect(texts.every(Boolean)).toBe(true);
      expect(new Set(texts).size).toBe(texts.length);
    }
  });
});

describe('ChatBox locale files', () => {
  const placeholders = (text: string) => (text.match(/{{\s*\w+\s*}}/g) || []).sort().join(',');
  const reference = chatBoxLocales['en-US'];

  it.each(Object.keys(chatBoxLocales))('%s has every key with the same placeholders', locale => {
    const messages = chatBoxLocales[locale];
    expect(Object.keys(messages).sort()).toEqual(Object.keys(reference).sort());
    for (const key of Object.keys(reference)) {
      expect(messages[key].trim()).not.toBe('');
      expect(`${key}:${placeholders(messages[key])}`).toBe(
        `${key}:${placeholders(reference[key])}`
      );
    }
  });
});
