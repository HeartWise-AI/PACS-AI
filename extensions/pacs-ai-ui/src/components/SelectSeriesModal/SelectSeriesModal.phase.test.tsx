import React from 'react';
import { act, fireEvent, render, type RenderResult } from '@testing-library/react';
import SelectSeriesModal from './SelectSeriesModal';
import { useRunPhases } from './useRunPhases';
import useStudyContext from '@pacs-ai/extension-core/src/hooks/useStudyContext';
import type {
  GetInferenceAvailableModelsResponse,
  RunPhaseAdvice,
} from '@pacs-ai/extension-core/src/api/inferenceDTO';

jest.mock('@pacs-ai/extension-core/src/hooks/useStudyContext', () => ({
  __esModule: true,
  default: jest.fn(),
}));
let mockLanguage = 'en-US';
// The strings of the language under test, interpolated, so the assertions read like the UI.
jest.mock('react-i18next', () => {
  const read = (name: string) =>
    jest.requireActual(`@pacs-ai/extension-core/src/locales/${name}/AIModelButton.json`);
  const t = (key: string, values: Record<string, unknown> = {}) =>
    String(read(mockLanguage.startsWith('fr') ? 'fr' : 'en-US')[key] ?? key).replace(
      /{{(\w+)}}/g,
      (_, name) => String(values[name])
    );
  return {
    useTranslation: () => ({
      t,
      i18n: {
        get language() {
          return mockLanguage;
        },
      },
    }),
  };
});
jest.mock('react-dom', () => ({
  ...jest.requireActual('react-dom'),
  createPortal: children => children,
}));

const series = (uid: string, study = 'study-1') => ({
  SeriesInstanceUID: uid,
  StudyInstanceUID: study,
  modality: 'XA',
  seriesNumber: uid,
  numInstances: 1,
});
const model = {
  containerId: 'model-container',
  dicomUploadMin: 1,
  dicomUploadMax: 4,
  supportedDicomModalities: ['XA'],
  supportedAdditionalMetadata: [],
  outputMode: 'HTML',
} as GetInferenceAvailableModelsResponse;
const phases = [
  { phase: 'diagnostic', label: { fr: 'Diagnostic', en: 'Diagnostic' } },
  { phase: 'post_pci', label: { fr: 'Post-ICP', en: 'Post-PCI' } },
];
const advice = (overrides: Partial<RunPhaseAdvice> = {}): RunPhaseAdvice => ({
  phases,
  suggestedPhase: null,
  reason: null,
  ...overrides,
});

describe('SelectSeriesModal procedure phase of a run on ticked series', () => {
  let renderer: RenderResult;
  const predict = jest.fn();
  const advise = jest.fn();

  const run = () => renderer.getByTestId('select-series-apply') as HTMLButtonElement;
  const reason = () => document.getElementById('select-series-reason')?.textContent;
  const row = (name: string) => renderer.getByRole('checkbox', { name: new RegExp(name) });
  const question = () => renderer.queryByTestId('select-series-phase');
  const options = () => renderer.getAllByRole('radio') as HTMLButtonElement[];
  const option = (name: string) => renderer.getByRole('radio', { name }) as HTMLButtonElement;
  const note = () => renderer.getByTestId('select-series-phase-advice');
  // The request waits for the selection to settle, then answers.
  const settle = async () => {
    await act(async () => {
      jest.advanceTimersByTime(300);
    });
    await act(async () => undefined);
  };
  const mount = (overrides = {}) => {
    renderer = render(
      <SelectSeriesModal
        isOpen
        onClose={jest.fn()}
        applyPredictInferenceModel={predict}
        loading={false}
        title="JEPA"
        selectedInferenceModel={model}
        automaticSelection
        runPhases={{ advise }}
        {...overrides}
      />
    );
  };

  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    mockLanguage = 'en-US';
    advise.mockResolvedValue(advice());
    (useStudyContext as jest.Mock).mockReturnValue({
      selectedModalities: {
        XA: { modality: 'XA', displaySets: [series('s1'), series('s2'), series('s3')] },
      },
    });
  });

  afterEach(() => {
    act(() => renderer?.unmount());
    jest.useRealTimers();
  });

  test('automatic selection asks nothing and sends no phase', async () => {
    mount();
    await settle();

    expect(advise).not.toHaveBeenCalled();
    expect(question()).toBeNull();
    expect(run().disabled).toBe(false);
    fireEvent.click(run());
    expect(predict).toHaveBeenCalledWith('model-container', [], 'study-1', {}, 'HTML');
  });

  test('ticked series ask the phase: nothing chosen, Run disabled with its reason', async () => {
    mount();
    fireEvent.click(row('s1'));
    // Not yet known whether this model has phases: no run before the answer.
    expect(run().disabled).toBe(true);
    expect(reason()).toBe('Reading the phases of this model…');
    await settle();

    expect(advise).toHaveBeenCalledWith('study-1', ['s1']);
    expect(renderer.getByRole('radiogroup', { name: 'Procedure phase' })).toBeTruthy();
    expect(options().map(item => item.textContent)).toEqual(['Diagnostic', 'Post-PCI']);
    expect(options().map(item => item.getAttribute('aria-checked'))).toEqual(['false', 'false']);
    expect(run().disabled).toBe(true);
    expect(reason()).toBe('Choose the procedure phase to run.');
    expect(run().getAttribute('aria-describedby')).toContain('select-series-reason');
    fireEvent.click(run());
    expect(predict).not.toHaveBeenCalled();

    fireEvent.click(option('Post-PCI'));
    expect(option('Post-PCI').getAttribute('aria-checked')).toBe('true');
    expect(run().disabled).toBe(false);
    expect(reason()).toBe('');
    fireEvent.click(run());
    expect(predict).toHaveBeenCalledWith(
      'model-container',
      ['s1'],
      'study-1',
      {},
      'HTML',
      'post_pci'
    );
  });

  test('the diagnostic phase is declared like any other', async () => {
    mount();
    fireEvent.click(row('s2'));
    await settle();
    fireEvent.click(option('Diagnostic'));
    fireEvent.click(run());

    expect(predict).toHaveBeenCalledWith(
      'model-container',
      ['s2'],
      'study-1',
      {},
      'HTML',
      'diagnostic'
    );
  });

  test('the chips are one size and the arrows move the choice', async () => {
    mount();
    fireEvent.click(row('s1'));
    await settle();

    const [first, second] = options();
    expect(first.className).toBe(second.className);
    expect(first.className).toContain('h-8');
    expect([first.tabIndex, second.tabIndex]).toEqual([0, -1]);
    first.focus();
    fireEvent.keyDown(first, { key: 'ArrowRight' });
    expect(second.getAttribute('aria-checked')).toBe('true');
    expect(document.activeElement).toBe(second);
    expect([options()[0].tabIndex, options()[1].tabIndex]).toEqual([-1, 0]);
    fireEvent.keyDown(second, { key: 'ArrowRight' });
    expect(options()[0].getAttribute('aria-checked')).toBe('true');
  });

  test('a suggestion is a hint, never a choice; a different choice is noted and allowed', async () => {
    advise.mockResolvedValue(
      advice({ suggestedPhase: 'post_pci', reason: 'after_pci_on_treated_side' })
    );
    mount();
    fireEvent.click(row('s1'));
    await settle();

    expect(options().map(item => item.getAttribute('aria-checked'))).toEqual(['false', 'false']);
    expect(note().textContent).toBe('These series look acquired after the PCI.');
    expect(note().getAttribute('data-state')).toBe('suggested');
    expect(run().disabled).toBe(true);

    fireEvent.click(option('Diagnostic'));
    expect(note().getAttribute('data-state')).toBe('differs');
    expect(note().textContent).toBe(
      'Your choice (Diagnostic) differs from what the series suggest (Post-PCI). You can still run.'
    );
    expect(run().disabled).toBe(false);
    fireEvent.click(run());
    expect(predict).toHaveBeenCalledWith(
      'model-container',
      ['s1'],
      'study-1',
      {},
      'HTML',
      'diagnostic'
    );
  });

  test.each([
    ['before_and_after_pci', 'post_pci', 'Some of these series look acquired after the PCI.'],
    ['before_pci', 'diagnostic', 'These series look acquired before the PCI.'],
    ['no_pci_seen', 'diagnostic', 'No PCI was seen in this exam.'],
    ['a_reason_of_later', 'post_pci', 'These series look like: Post-PCI.'],
  ])('says why the server suggests a phase (%s)', async (code, suggestedPhase, text) => {
    advise.mockResolvedValue(advice({ suggestedPhase, reason: code }));
    mount();
    fireEvent.click(row('s1'));
    await settle();

    expect(note().textContent).toBe(text);
  });

  test('no suggestion: no hint, and the line keeps its place', async () => {
    advise.mockResolvedValue(advice({ reason: 'no_classification' }));
    mount();
    fireEvent.click(row('s1'));
    await settle();

    expect(note().textContent).toBe('');
    expect(note().getAttribute('data-state')).toBe('none');
    expect(note().className).toContain('min-h-[16px]');
  });

  test('the suggestion follows the ticked series; the choice made stays', async () => {
    advise.mockImplementation(async (_study, picked: string[]) =>
      advice(
        picked.includes('s3')
          ? { suggestedPhase: 'post_pci', reason: 'before_and_after_pci' }
          : { suggestedPhase: 'diagnostic', reason: 'before_pci' }
      )
    );
    mount();
    fireEvent.click(row('s1'));
    await settle();
    fireEvent.click(option('Diagnostic'));
    expect(note().textContent).toBe('These series look acquired before the PCI.');

    fireEvent.click(row('s3'));
    // The advice for the previous series is not shown for these.
    expect(note().textContent).toBe('');
    expect(question()).not.toBeNull();
    await settle();

    expect(advise).toHaveBeenLastCalledWith('study-1', ['s1', 's3']);
    expect(option('Diagnostic').getAttribute('aria-checked')).toBe('true');
    expect(note().getAttribute('data-state')).toBe('differs');
    expect(run().disabled).toBe(false);
  });

  test('clearing the selection returns to automatic: no question, no phase sent', async () => {
    mount();
    fireEvent.click(row('s1'));
    await settle();
    fireEvent.click(option('Post-PCI'));
    fireEvent.click(row('s1'));

    expect(question()).toBeNull();
    fireEvent.click(run());
    expect(predict).toHaveBeenCalledWith('model-container', [], 'study-1', {}, 'HTML');
  });

  test('series ticked again after "Clear selection" ask the phase again', async () => {
    mount();
    fireEvent.click(row('s1'));
    await settle();
    fireEvent.click(option('Post-PCI'));
    fireEvent.click(row('s1'));
    fireEvent.click(row('s2'));
    await settle();

    expect(options().map(item => item.getAttribute('aria-checked'))).toEqual(['false', 'false']);
    expect(run().disabled).toBe(true);
    expect(reason()).toBe('Choose the procedure phase to run.');
  });

  test('the phases count as being read from the very first render, before any effect', () => {
    const seen: string[] = [];
    const Probe = ({ source }: { source: { advise: typeof advise } }) => {
      // Recorded while rendering: what a Run button drawn by this render would be given.
      seen.push(useRunPhases(source, 'study-1', ['s1'], true).status);
      return null;
    };
    const first = { advise: jest.fn(() => new Promise<RunPhaseAdvice>(() => undefined)) };
    const view = render(<Probe source={first} />);
    expect(seen[0]).toBe('loading');
    expect(seen).not.toContain('idle');

    // Another model on the same series: its own read, never the state of the first.
    seen.length = 0;
    view.rerender(<Probe source={{ advise: jest.fn(() => new Promise(() => undefined)) }} />);
    expect(seen[0]).toBe('loading');
    expect(new Set(seen)).toEqual(new Set(['loading']));
    view.unmount();
  });

  test('an error of one model is not shown for the next one', async () => {
    advise.mockRejectedValue(new Error('unavailable'));
    mount();
    fireEvent.click(row('s1'));
    await settle();
    expect(renderer.queryByTestId('select-series-phase-retry')).not.toBeNull();

    const other = jest.fn(() => new Promise<RunPhaseAdvice>(() => undefined));
    renderer.rerender(
      <SelectSeriesModal
        isOpen
        onClose={jest.fn()}
        applyPredictInferenceModel={predict}
        loading={false}
        title="Other"
        selectedInferenceModel={model}
        automaticSelection
        runPhases={{ advise: other }}
      />
    );
    expect(renderer.queryByTestId('select-series-phase-retry')).toBeNull();
    expect(reason()).not.toContain('could not be read');
    expect(run().disabled).toBe(true);
  });

  test('the warning of the chosen phase is said before the run starts', async () => {
    advise.mockResolvedValue(
      advice({
        phases: [
          phases[0],
          { ...phases[1], warning: 'model_not_validated_after_stenting' },
          { phase: 'staged', label: { fr: 'Étape', en: 'Staged' }, warning: 'another_code' },
        ],
      })
    );
    mount();
    fireEvent.click(row('s1'));
    await settle();
    const warning = () => renderer.queryByTestId('select-series-phase-warning');

    expect(warning()).toBeNull();
    fireEvent.click(option('Diagnostic'));
    expect(warning()).toBeNull();
    fireEvent.click(option('Post-PCI'));
    expect(warning()?.textContent).toBe(
      'After PCI the reading is less reliable: the model was trained on diagnostic angiograms without stents. The report does not replace the diagnostic report.'
    );
    expect(warning()?.textContent).not.toContain('model_not_validated');
    expect(run().disabled).toBe(false);
    fireEvent.click(option('Staged'));
    expect(warning()?.textContent).toBe('The reading of this phase is less reliable.');
  });

  test('in a language the server has no word for, the phases are named by the viewer', async () => {
    mockLanguage = 'es';
    advise.mockResolvedValue(
      advice({
        phases: [
          { phase: 'diagnostic', label: { fr: 'Diagnostique', en: 'Before' } },
          { phase: 'post_pci', label: { fr: 'Après', en: 'After' } },
        ],
      })
    );
    mount();
    fireEvent.click(row('s1'));
    await settle();

    // The viewer's own words (the test reads the English file for every other language).
    expect(options().map(item => item.textContent)).toEqual(['Diagnostic', 'Post-PCI']);
  });

  test('ticked series can never be run while their phases are being read', async () => {
    const pending: Array<(value: RunPhaseAdvice) => void> = [];
    advise.mockImplementation(() => new Promise(resolve => pending.push(resolve)));
    mount();
    fireEvent.click(row('s1'));
    expect(run().disabled).toBe(true);
    await settle();
    expect(run().disabled).toBe(true);
    fireEvent.click(run());
    expect(predict).not.toHaveBeenCalled();

    await act(async () => pending[0](advice()));
    expect(run().disabled).toBe(true);
    expect(reason()).toBe('Choose the procedure phase to run.');
  });

  test('another model in the same pop-up: neither the phases nor the choice pass to it', async () => {
    mount();
    fireEvent.click(row('s1'));
    await settle();
    fireEvent.click(option('Post-PCI'));
    expect(run().disabled).toBe(false);

    const other = jest.fn(() => new Promise<RunPhaseAdvice>(() => undefined));
    renderer.rerender(
      <SelectSeriesModal
        isOpen
        onClose={jest.fn()}
        applyPredictInferenceModel={predict}
        loading={false}
        title="Other"
        selectedInferenceModel={model}
        automaticSelection
        runPhases={{ advise: other }}
      />
    );
    // Before its own phases are read: nothing of the first model is shown or sent.
    expect(question()).toBeNull();
    expect(run().disabled).toBe(true);
    await settle();
    expect(other).toHaveBeenCalledTimes(1);
    expect(run().disabled).toBe(true);
    fireEvent.click(run());
    expect(predict).not.toHaveBeenCalled();
  });

  test('the choice is drawn, not only coloured', async () => {
    mount();
    fireEvent.click(row('s1'));
    await settle();
    fireEvent.click(option('Post-PCI'));

    const marks = renderer.getAllByTestId('select-series-phase-mark');
    expect(marks).toHaveLength(2);
    expect(marks.map(mark => mark.childElementCount)).toEqual([0, 1]);
    expect(marks.every(mark => mark.getAttribute('aria-hidden') === 'true')).toBe(true);
  });

  test('"Try again" keeps its place and the focus while the phases are read again', async () => {
    advise.mockRejectedValueOnce(new Error('unavailable'));
    let answer: (value: RunPhaseAdvice) => void = () => undefined;
    advise.mockImplementationOnce(() => new Promise(resolve => (answer = resolve)));
    mount();
    fireEvent.click(row('s1'));
    await settle();

    const retry = renderer.getByTestId('select-series-phase-retry');
    retry.focus();
    fireEvent.click(retry);
    await settle();
    expect(renderer.getByTestId('select-series-phase-retry')).toBe(retry);
    expect(document.activeElement).toBe(retry);
    expect(retry.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(retry);
    await settle();
    expect(advise).toHaveBeenCalledTimes(2);

    await act(async () => answer(advice()));
    expect(renderer.queryByTestId('select-series-phase-retry')).toBeNull();
  });

  test('series of the side that was not treated: said in one line', async () => {
    advise.mockResolvedValue(
      advice({ suggestedPhase: 'diagnostic', reason: 'untreated_side_only' })
    );
    mount();
    fireEvent.click(row('s1'));
    await settle();

    expect(note().textContent).toContain('These series show only the side that was not treated.');
    fireEvent.click(option('Post-PCI'));
    expect(note().getAttribute('data-state')).toBe('differs');
    expect(note().className).toContain('text-[#F5C451]');
    expect(run().disabled).toBe(false);
  });

  test('a model without phases is run as before, and is not asked again', async () => {
    advise.mockResolvedValue(advice({ phases: [] }));
    mount();
    fireEvent.click(row('s1'));
    await settle();

    expect(question()).toBeNull();
    expect(run().disabled).toBe(false);
    fireEvent.click(row('s2'));
    await settle();
    expect(advise).toHaveBeenCalledTimes(1);
    fireEvent.click(run());
    expect(predict).toHaveBeenCalledWith('model-container', ['s1', 's2'], 'study-1', {}, 'HTML');
  });

  test('without the switch (no source) the dialog is as before', async () => {
    mount({ runPhases: null });
    fireEvent.click(row('s1'));
    await settle();

    expect(question()).toBeNull();
    expect(run().disabled).toBe(false);
    fireEvent.click(run());
    expect(predict).toHaveBeenCalledWith('model-container', ['s1'], 'study-1', {}, 'HTML');
  });

  test('phases that cannot be read: no run on ticked series, and a retry', async () => {
    advise.mockRejectedValueOnce(new Error('unavailable'));
    mount();
    fireEvent.click(row('s1'));
    await settle();

    expect(run().disabled).toBe(true);
    expect(reason()).toBe(
      'The procedure phases of this model could not be read: a run on ticked series cannot start. “Clear selection” returns to automatic selection.'
    );
    fireEvent.click(renderer.getByTestId('select-series-phase-retry'));
    await settle();

    expect(advise).toHaveBeenCalledTimes(2);
    expect(renderer.queryByTestId('select-series-phase-retry')).toBeNull();
    expect(reason()).toBe('Choose the procedure phase to run.');
  });

  test('phases that cannot be read leave the automatic selection usable', async () => {
    advise.mockRejectedValue(new Error('unavailable'));
    mount();
    fireEvent.click(row('s1'));
    await settle();
    expect(run().disabled).toBe(true);

    fireEvent.click(renderer.getByRole('button', { name: 'Clear selection' }));

    expect(run().disabled).toBe(false);
    expect(reason()).toBe('');
    fireEvent.click(run());
    expect(predict).toHaveBeenCalledWith('model-container', [], 'study-1', {}, 'HTML');
  });

  test('without automatic selection, the reason does not offer it', async () => {
    advise.mockRejectedValue(new Error('unavailable'));
    mount({ automaticSelection: false });
    fireEvent.click(row('s1'));
    await settle();

    expect(reason()).toBe('The phases of this model could not be read.');
  });

  test('a hint that fails never blocks: the question stays, Run follows the choice', async () => {
    advise.mockResolvedValueOnce(
      advice({ suggestedPhase: 'post_pci', reason: 'after_pci_on_treated_side' })
    );
    mount();
    fireEvent.click(row('s1'));
    await settle();
    expect(note().textContent).toBe('These series look acquired after the PCI.');

    advise.mockRejectedValue(new Error('timeout'));
    fireEvent.click(row('s2'));
    await settle();

    expect(options().map(item => item.textContent)).toEqual(['Diagnostic', 'Post-PCI']);
    expect(note().textContent).toBe('');
    expect(renderer.queryByTestId('select-series-phase-retry')).toBeNull();
    expect(run().disabled).toBe(true);
    expect(reason()).toBe('Choose the procedure phase to run.');
    fireEvent.click(option('Post-PCI'));
    expect(run().disabled).toBe(false);
    fireEvent.click(run());
    expect(predict).toHaveBeenCalledWith(
      'model-container',
      ['s1', 's2'],
      'study-1',
      {},
      'HTML',
      'post_pci'
    );
  });

  test('phases without a hint (the server could not advise): asked all the same', async () => {
    advise.mockResolvedValue(advice());
    mount();
    fireEvent.click(row('s1'));
    await settle();

    expect(question()).not.toBeNull();
    expect(note().textContent).toBe('');
    expect(run().disabled).toBe(true);
    fireEvent.click(option('Diagnostic'));
    expect(run().disabled).toBe(false);
  });

  test('a late answer for other series is ignored', async () => {
    let answerFirst: (value: RunPhaseAdvice) => void = () => undefined;
    advise
      .mockReturnValueOnce(new Promise<RunPhaseAdvice>(resolve => (answerFirst = resolve)))
      .mockResolvedValueOnce(advice({ suggestedPhase: 'diagnostic', reason: 'before_pci' }));
    mount();
    fireEvent.click(row('s1'));
    await settle();
    fireEvent.click(row('s2'));
    await settle();
    await act(async () => {
      answerFirst(advice({ suggestedPhase: 'post_pci', reason: 'after_pci_on_treated_side' }));
    });

    expect(note().textContent).toBe('These series look acquired before the PCI.');
  });

  test('another exam starts without a phase', async () => {
    (useStudyContext as jest.Mock).mockReturnValue({
      selectedModalities: {
        XA: {
          modality: 'XA',
          displaySets: [series('s1'), series('p1', 'study-2'), series('p2', 'study-2')],
        },
      },
    });
    mount();
    fireEvent.click(row('s1'));
    await settle();
    fireEvent.click(option('Post-PCI'));

    fireEvent.change(renderer.getByRole('combobox'), { target: { value: 'study-2' } });
    fireEvent.click(row('p1'));
    await settle();

    expect(advise).toHaveBeenLastCalledWith('study-2', ['p1']);
    expect(options().map(item => item.getAttribute('aria-checked'))).toEqual(['false', 'false']);
    expect(run().disabled).toBe(true);
  });

  test('in French, with the labels of the server', async () => {
    mockLanguage = 'fr';
    advise.mockResolvedValue(
      advice({ suggestedPhase: 'post_pci', reason: 'after_pci_on_treated_side' })
    );
    mount();
    fireEvent.click(row('s1'));
    await settle();

    expect(renderer.getByRole('radiogroup', { name: "Phase de l'examen" })).toBeTruthy();
    expect(options().map(item => item.textContent)).toEqual(['Diagnostic', 'Post-ICP']);
    expect(reason()).toBe("Indiquez la phase de l'examen pour lancer.");
    expect(note().textContent).toBe("Ces séries semblent acquises après l'ICP.");
  });
});
