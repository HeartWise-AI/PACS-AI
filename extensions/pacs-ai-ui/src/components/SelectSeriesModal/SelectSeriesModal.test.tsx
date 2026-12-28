import React from 'react';
import i18n from 'i18next';
import { act, fireEvent, render, type RenderResult } from '@testing-library/react';
import SelectSeriesModal from './SelectSeriesModal';
import useStudyContext from '@pacs-ai/extension-core/src/hooks/useStudyContext';
import type { GetInferenceAvailableModelsResponse } from '@pacs-ai/extension-core/src/api/inferenceDTO';

jest.mock('@pacs-ai/extension-core/src/hooks/useStudyContext', () => ({
  __esModule: true,
  default: jest.fn(),
}));
// The English strings, interpolated, so the assertions read like the UI.
jest.mock('react-i18next', () => {
  const strings = jest.requireActual(
    '@pacs-ai/extension-core/src/locales/en-US/AIModelButton.json'
  );
  const t = (key: string, values: Record<string, unknown> = {}) =>
    String(strings[key] ?? key).replace(/{{(\w+)}}/g, (_, name) => String(values[name]));
  return { useTranslation: () => ({ t }) };
});
jest.mock('react-dom', () => ({
  ...jest.requireActual('react-dom'),
  createPortal: children => children,
}));

const series = (uid: string, modality = 'XA') => ({
  SeriesInstanceUID: uid,
  StudyInstanceUID: 'study-1',
  modality,
  seriesNumber: uid,
  numInstances: 1,
});
const model = {
  containerId: 'model-container',
  dicomUploadMin: 1,
  dicomUploadMax: 2,
  supportedDicomModalities: ['XA'],
  supportedAdditionalMetadata: [],
  outputMode: 'HTML',
} as GetInferenceAvailableModelsResponse;

describe('SelectSeriesModal series count selection', () => {
  let renderer: RenderResult;
  const predict = jest.fn();

  const button = (name: string) => renderer.getByRole('button', { name }) as HTMLButtonElement;
  const status = () => renderer.getByRole('status').textContent;
  const rows = () => renderer.getAllByRole('checkbox');
  const row = (name: string) => renderer.getByRole('checkbox', { name: new RegExp(name) });
  const ticked = () => rows().map(item => item.getAttribute('aria-checked') === 'true');
  const described = (element: Element) =>
    (element.getAttribute('aria-describedby') ?? '')
      .split(' ')
      .map(id => document.getElementById(id)?.textContent ?? '')
      .join(' ');
  const press = (key: string, options = {}) =>
    fireEvent.keyDown(document.activeElement!, { key, ...options });
  const exam = (...displaySets: Record<string, unknown>[]) =>
    (useStudyContext as jest.Mock).mockReturnValue({
      selectedModalities: { XA: { modality: 'XA', displaySets } },
    });
  const five = () => exam(...['s1', 's2', 's3', 's4', 's5'].map(uid => series(uid)));
  const mount = (overrides = {}) => {
    renderer = render(
      <SelectSeriesModal
        isOpen
        onClose={jest.fn()}
        applyPredictInferenceModel={predict}
        loading={false}
        title="JEPA"
        selectedInferenceModel={model}
        {...overrides}
      />
    );
  };

  beforeEach(() => {
    jest.clearAllMocks();
    (useStudyContext as jest.Mock).mockReturnValue({
      selectedModalities: {
        CT: { modality: 'CT', displaySets: [series('excluded-group', 'CT')] },
        XA: {
          modality: 'XA',
          displaySets: [
            series('third'),
            series('third'),
            series('second'),
            series('excluded', 'CT'),
            series('first'),
          ],
        },
      },
    });
  });

  afterEach(() => act(() => renderer?.unmount()));

  test('the maximum ticks unique supported series in displayed order', () => {
    mount();
    // Never for the user: the server takes a list as the user's own choice.
    expect(ticked()).not.toContain(true);
    expect(button('Run').disabled).toBe(true);
    fireEvent.click(button('Select maximum'));
    expect(renderer.getAllByRole('checkbox', { name: /third/ })).toHaveLength(1);
    expect(ticked()).toEqual([true, true, false]);
    expect(status()).toBe('Your selection: 2 of 2 · 3 available');
    fireEvent.click(button('Run'));
    expect(predict).toHaveBeenCalledWith(
      'model-container',
      ['third', 'second'],
      'study-1',
      {},
      'HTML'
    );
  });

  test('bulk selection respects the maximum and manual clicks cannot exceed it', () => {
    mount();
    fireEvent.click(button('Select maximum'));
    const lastRow = row('first');
    // The limit is stated before the click: the extra row is disabled and says why.
    expect(renderer.container.textContent).toContain('This model uses up to 2 series.');
    expect(lastRow.getAttribute('aria-disabled')).toBe('true');
    expect(lastRow.textContent).toContain('Maximum reached');
    expect(row('third').textContent).not.toContain('Maximum reached');
    expect(renderer.container.textContent).toContain(
      'Maximum reached (2). Untick a series to choose another.'
    );
    fireEvent.click(lastRow);
    expect(status()).toBe('Your selection: 2 of 2 · 3 available');
    fireEvent.click(button('Clear selection'));
    expect(status()).toBe('Your selection: 0 of 2 · 3 available');
  });

  test('the maximum replaces an initial selection and retains minimum validation', () => {
    mount({
      selectedInferenceModel: { ...model, dicomUploadMin: 2 },
      initialSeriesSelection: { selectedSeries: ['first'], studyInstanceUID: 'study-1' },
    });
    expect(status()).toBe('Your selection: 1 of 2 · 3 available');
    expect(renderer.container.textContent).toContain('This model needs exactly 2 series.');
    // Below the minimum: Run is disabled and the reason is shown inline.
    expect(button('Run').disabled).toBe(true);
    expect(renderer.container.textContent).toContain('Choose at least 2 series to continue.');
    fireEvent.click(button('Run'));
    expect(predict).not.toHaveBeenCalled();
    fireEvent.click(button('Select maximum'));
    fireEvent.click(button('Run'));
    expect(predict.mock.calls[0][1]).toEqual(['third', 'second']);
  });

  test('a parent rerender cannot restore the old exam over an edited selection', () => {
    (useStudyContext as jest.Mock).mockReturnValue({
      selectedModalities: {
        XA: {
          modality: 'XA',
          displaySets: [series('old'), { ...series('new'), StudyInstanceUID: 'study-2' }],
        },
      },
    });
    const picker = () => (
      <SelectSeriesModal
        isOpen
        onClose={jest.fn()}
        applyPredictInferenceModel={predict}
        loading={false}
        title="Series"
        selectedInferenceModel={model}
        initialSeriesSelection={{ selectedSeries: ['old'], studyInstanceUID: 'study-1' }}
      />
    );
    renderer = render(picker());
    fireEvent.change(renderer.getByLabelText('Exam'), { target: { value: 'study-2' } });
    fireEvent.click(row('new'));
    renderer.rerender(picker());
    fireEvent.click(button('Run'));
    expect(predict).toHaveBeenCalledWith('model-container', ['new'], 'study-2', {}, 'HTML');
  });

  test('counts and sends only unique eligible series from an initial selection', () => {
    mount({
      initialSeriesSelection: {
        selectedSeries: ['first', 'excluded', 'first', 'third'],
        studyInstanceUID: 'study-1',
      },
    });
    expect(status()).toBe('Your selection: 2 of 2 · 3 available');
    fireEvent.click(button('Run'));
    expect(predict.mock.calls[0][1]).toEqual(['first', 'third']);
  });

  test('switches between exams without mixing series or retaining the previous selection', () => {
    (useStudyContext as jest.Mock).mockReturnValue({
      selectedModalities: {
        exam1: { modality: 'XA', displaySets: [series('old-series')] },
        exam2: {
          modality: 'XA',
          displaySets: [
            { ...series('new-series'), StudyInstanceUID: 'study-2', studyDate: '2026-11-12' },
          ],
        },
      },
    });
    mount();
    fireEvent.click(row('old-series'));
    const examPicker = () => renderer.getByRole('combobox');
    expect(examPicker().querySelectorAll('option')).toHaveLength(2);
    fireEvent.change(examPicker(), { target: { value: 'study-2' } });
    expect(status()).toBe('Your selection: 0 of 2 · 1 available');
    expect(renderer.queryByRole('checkbox', { name: /old-series/ })).toBeNull();
    fireEvent.click(row('new-series'));
    fireEvent.click(button('Run'));
    expect(predict).toHaveBeenCalledWith('model-container', ['new-series'], 'study-2', {}, 'HTML');
  });

  test.each([
    ['fr', '12 nov. 2026'],
    ['en-US', 'Nov 12, 2026'],
  ])('lists the exams with their date in the language of the viewer: %s', (viewer, expected) => {
    (useStudyContext as jest.Mock).mockReturnValue({
      selectedModalities: {
        XA: { modality: 'XA', displaySets: [{ ...series('one'), studyDate: '12 Nov 2026' }] },
      },
    });
    const { language } = i18n;
    i18n.language = viewer;
    try {
      mount();
      expect(renderer.getByRole('option').textContent).toContain(expected);
    } finally {
      i18n.language = language;
    }
  });

  test('preserves the chosen exam when bulk selection is cleared', () => {
    (useStudyContext as jest.Mock).mockReturnValue({
      selectedModalities: {
        XA: {
          modality: 'XA',
          displaySets: [series('old'), { ...series('new'), StudyInstanceUID: 'study-2' }],
        },
      },
    });
    mount({ initialSeriesSelection: { selectedSeries: ['new'], studyInstanceUID: 'study-2' } });
    expect(status()).toBe('Your selection: 1 of 2 · 1 available');
    fireEvent.click(button('Clear selection'));
    expect((renderer.getByRole('combobox') as HTMLSelectElement).value).toBe('study-2');
    expect(status()).toBe('Your selection: 0 of 2 · 1 available');
    fireEvent.click(button('Select all'));
    fireEvent.click(button('Run'));
    expect(predict.mock.calls[0][2]).toBe('study-2');
  });

  test('skips report, PDF and still-image series in displayed rows and bulk requests', () => {
    (useStudyContext as jest.Mock).mockReturnValue({
      selectedModalities: {
        XA: {
          modality: 'XA',
          displaySets: [
            { ...series('rapport'), description: 'RAPPORT', numImageFrames: 20 },
            { ...series('pdf'), SOPClassUID: '1.2.840.10008.5.1.4.1.1.104.1' },
            { ...series('still'), numImageFrames: 1 },
            { ...series('cine'), numInstances: 1, numImageFrames: 40, isMultiFrame: true },
          ],
        },
      },
    });
    mount();
    fireEvent.click(button('Select all'));
    expect(status()).toBe('Your selection: 1 of 2 · 1 available');
    expect(renderer.getByTestId('select-series-not-offered').textContent).toBe(
      'Series not offered (report, PDF or single image): 3'
    );
    fireEvent.click(button('Run'));
    expect(predict).toHaveBeenCalledWith('model-container', ['cine'], 'study-1', {}, 'HTML');
  });

  test('Run says why it is disabled when nothing is ticked', () => {
    mount();
    expect(button('Run').disabled).toBe(true);
    const reason = document.getElementById(button('Run').getAttribute('aria-describedby')!);
    expect(reason?.textContent).toBe('Select at least one series to continue.');
    fireEvent.click(row('second'));
    expect(button('Run').disabled).toBe(false);
    expect(reason?.textContent).toBe('');
  });

  describe('automatic selection', () => {
    const mode = () => renderer.getByTestId('select-series-mode').getAttribute('data-mode');

    test('opens with nothing ticked, and Run sends no series', () => {
      mount({ automaticSelection: true });
      expect(ticked()).not.toContain(true);
      expect(mode()).toBe('automatic');
      expect(status()).toBe('Automatic selection (recommended)');
      expect(button('Run').disabled).toBe(false);
      fireEvent.click(button('Run'));
      expect(predict).toHaveBeenCalledWith('model-container', [], 'study-1', {}, 'HTML');
    });

    test('a ticked series is the user selection, sent as it is', () => {
      mount({ automaticSelection: true });
      fireEvent.click(row('second'));
      expect(mode()).toBe('manual');
      expect(status()).toBe('Your selection: 1 of 2 · 3 available');
      fireEvent.click(button('Run'));
      expect(predict.mock.calls[0][1]).toEqual(['second']);
    });

    test('Clear, unticking the last series and another exam return to automatic', () => {
      exam(series('one'), { ...series('two'), StudyInstanceUID: 'study-2' });
      mount({ automaticSelection: true });
      fireEvent.click(row('one'));
      fireEvent.click(button('Clear selection'));
      expect(mode()).toBe('automatic');
      fireEvent.click(row('one'));
      fireEvent.click(row('one'));
      expect(mode()).toBe('automatic');
      fireEvent.click(row('one'));
      fireEvent.change(renderer.getByRole('combobox'), { target: { value: 'study-2' } });
      expect(mode()).toBe('automatic');
      fireEvent.click(button('Run'));
      expect(predict.mock.calls[0].slice(1, 3)).toEqual([[], 'study-2']);
    });

    test('a ticked series that disappears is not taken for automatic selection', () => {
      const props = {
        isOpen: true,
        onClose: jest.fn(),
        applyPredictInferenceModel: predict,
        loading: false,
        title: 'JEPA',
        selectedInferenceModel: model,
        automaticSelection: true,
      };
      renderer = render(<SelectSeriesModal {...props} />);
      fireEvent.click(row('third'));
      exam(series('second'));
      renderer.rerender(<SelectSeriesModal {...props} />);
      expect(mode()).toBe('manual');
      expect(button('Run').disabled).toBe(true);
    });

    test.each([
      [0, 1, 'No series found'],
      [1, 2, 'This exam has fewer than 2 eligible series.'],
    ])('is not announced when Run cannot start: %i series, %i needed', (found, min, reason) => {
      exam(...['s1'].slice(0, found).map(uid => series(uid)));
      mount({
        automaticSelection: true,
        selectedInferenceModel: { ...model, dicomUploadMin: min },
      });
      expect(renderer.container.textContent).not.toContain('Automatic selection');
      expect(status()).toBe(`Your selection: 0 of 2 · ${found} available`);
      const run = button('Run');
      expect(run.disabled).toBe(true);
      expect(described(run)).toContain(reason);
    });

    test('the dialog says the exam and the automatic selection when it opens', () => {
      mount({ automaticSelection: true });
      const text = described(renderer.getByRole('dialog'));
      expect(text).toContain('This model uses up to 2 series.');
      expect(text).toContain('Exam 1');
      expect(text).toContain('Automatic selection (recommended)');
    });

    test('is not offered for a model that asks for details', () => {
      mount({
        automaticSelection: true,
        selectedInferenceModel: {
          ...model,
          supportedAdditionalMetadata: [
            { id: 'label', name: 'Label', type: 'string', required: true },
          ],
        },
      });
      expect(renderer.queryByTestId('select-series-mode')).toBeNull();
      expect(button('Continue').disabled).toBe(true);
    });
  });

  test('with one series to choose, another row takes its place', () => {
    mount({ selectedInferenceModel: { ...model, dicomUploadMax: 1 } });
    fireEvent.click(row('third'));
    expect(ticked()).toEqual([true, false, false]);
    fireEvent.click(row('first'));
    expect(ticked()).toEqual([false, false, true]);
    expect(renderer.queryByRole('button', { name: 'Select maximum' })).toBeNull();
  });

  test('the keys move, tick and tick a range, and never reach the viewer', () => {
    const hotkey = jest.fn();
    window.addEventListener('keydown', hotkey);
    five();
    mount({ selectedInferenceModel: { ...model, dicomUploadMax: 4 } });
    // One stop for Tab.
    expect(rows().filter(item => item.tabIndex === 0)).toEqual([row('s1')]);
    row('s1').focus();
    press('ArrowUp');
    expect(document.activeElement).toBe(row('s1'));
    press('ArrowDown');
    expect(document.activeElement).toBe(row('s2'));
    expect(status()).toContain('0 of 4');
    press(' ');
    expect(ticked()).toEqual([false, true, false, false, false]);
    press('Enter');
    expect(status()).toContain('0 of 4');
    expect(predict).not.toHaveBeenCalled();
    press('ArrowDown', { shiftKey: true });
    press('ArrowDown', { shiftKey: true });
    expect(ticked()).toEqual([false, true, true, true, false]);
    press('End');
    expect(document.activeElement).toBe(row('s5'));
    press('Home');
    press(' ');
    // At the limit a row can still be reached, not ticked.
    press('End');
    press(' ');
    expect(ticked()).toEqual([true, true, true, true, false]);
    expect(hotkey).not.toHaveBeenCalled();
    window.removeEventListener('keydown', hotkey);
  });

  test('Shift+click ticks a range, from its start and up to the limit', () => {
    five();
    mount({ selectedInferenceModel: { ...model, dicomUploadMax: 3 } });
    fireEvent.click(row('s5'));
    fireEvent.click(row('s1'), { shiftKey: true });
    expect(ticked()).toEqual([false, false, true, true, true]);
    fireEvent.click(button('Run'));
    expect(predict.mock.calls[0][1]).toEqual(['s5', 's4', 's3']);
  });

  test.each([
    ['Clear', () => fireEvent.click(button('Clear selection'))],
    ['unticking', () => fireEvent.click(row('s1'))],
  ])('after %s, Shift+click ticks the clicked series, not the cleared ones', (_, clear) => {
    five();
    mount({ automaticSelection: true });
    fireEvent.click(row('s1'));
    clear();
    fireEvent.click(row('s5'), { shiftKey: true });
    fireEvent.click(button('Run'));
    expect(predict.mock.calls[0][1]).toEqual(['s5']);
  });

  test('neither a blocked row nor an unticked one starts a range', () => {
    five();
    mount();
    fireEvent.click(row('s1'));
    fireEvent.click(row('s2'));
    fireEvent.click(row('s5'));
    fireEvent.click(row('s1'));
    fireEvent.click(row('s4'), { shiftKey: true });
    expect(ticked()).toEqual([false, true, false, true, false]);
  });

  test('buttons shown as having nothing to do do nothing', () => {
    mount();
    fireEvent.click(row('second'));
    fireEvent.click(row('third'));
    fireEvent.click(button('Select maximum'));
    fireEvent.click(button('Run'));
    // The order of the user, not the order of the list.
    expect(predict.mock.calls[0][1]).toEqual(['second', 'third']);
  });

  test('an exam that loads later does not take the place of the one shown', () => {
    const props = {
      isOpen: true,
      onClose: jest.fn(),
      applyPredictInferenceModel: predict,
      loading: false,
      title: 'JEPA',
      selectedInferenceModel: model,
      automaticSelection: true,
      initialSeriesSelection: { studyInstanceUID: '' },
    };
    exam(series('one'));
    renderer = render(<SelectSeriesModal {...props} />);
    exam({ ...series('prior'), StudyInstanceUID: 'study-0' }, series('one'));
    renderer.rerender(<SelectSeriesModal {...props} />);
    fireEvent.click(button('Run'));
    expect(predict.mock.calls[0].slice(1, 3)).toEqual([[], 'study-1']);
  });

  describe('focus', () => {
    const props = {
      isOpen: true,
      onClose: jest.fn(),
      applyPredictInferenceModel: predict,
      loading: false,
      title: 'JEPA',
      selectedInferenceModel: model,
    };

    test('Continue and Back move it to what they show, away from Run and Cancel', () => {
      mount({
        selectedInferenceModel: {
          ...model,
          supportedAdditionalMetadata: [{ id: 'note', name: 'Note', type: 'string' }],
        },
      });
      fireEvent.click(row('third'));
      button('Continue').focus();
      fireEvent.click(button('Continue'));
      expect(button('Run').disabled).toBe(false);
      expect(document.activeElement).toBe(
        renderer.getByRole('group', { name: 'Additional details' })
      );
      press('Tab', { shiftKey: true });
      expect(document.activeElement).toBe(button('Run'));
      button('Back').focus();
      fireEvent.click(button('Back'));
      expect(document.activeElement).toBe(row('third'));
    });

    test('stays in the dialog when its row disappears or Run becomes disabled', () => {
      five();
      renderer = render(<SelectSeriesModal {...props} />);
      fireEvent.click(row('s2'));
      row('s2').focus();
      exam(series('s1'), series('s3'));
      renderer.rerender(<SelectSeriesModal {...props} />);
      expect(document.activeElement).toBe(row('s1'));

      fireEvent.click(button('Clear selection'));
      fireEvent.click(row('s3'));
      button('Run').focus();
      exam(series('s1'));
      renderer.rerender(<SelectSeriesModal {...props} />);
      expect(button('Run').disabled).toBe(true);
      expect(document.activeElement).toBe(row('s1'));
    });

    test('is not taken from the exam field when an exam has no series', () => {
      exam(series('one'));
      renderer = render(<SelectSeriesModal {...props} />);
      renderer.getByRole('combobox').focus();
      exam();
      renderer.rerender(<SelectSeriesModal {...props} />);
      expect(document.activeElement).toBe(renderer.getByRole('combobox'));
    });

    test('goes to returnFocusTo when what opened the dialog is gone', () => {
      const toolbar = document.body.appendChild(document.createElement('button'));
      const menuEntry = document.body.appendChild(document.createElement('button'));
      menuEntry.focus();
      menuEntry.remove();
      mount({ returnFocusTo: { current: toolbar } });
      renderer.unmount();
      expect(document.activeElement).toBe(toolbar);
      toolbar.remove();
    });
  });

  test('a series with a still image and a cine is counted once under the list', () => {
    exam(
      series('one'),
      { ...series('both', 'CT'), numImageFrames: 1 },
      { ...series('both', 'CT'), numImageFrames: 40 }
    );
    mount();
    expect(renderer.getByTestId('select-series-not-offered').children).toHaveLength(1);
  });

  test('the name of a row keeps its words apart', () => {
    exam({ ...series('5'), description: 'Fluoro' });
    mount();
    expect(rows()[0].textContent).toMatch(/^XA Fluoro Fluoroscopy Series 5/);
  });

  test('Tab stays in the dialog, Escape closes it and gives the focus back', () => {
    const opener = document.body.appendChild(document.createElement('button'));
    opener.focus();
    const onClose = jest.fn();
    mount({ onClose, automaticSelection: true });
    expect(document.activeElement).toBe(row('third'));
    button('Run').focus();
    press('Tab');
    expect(document.activeElement).toBe(renderer.getByRole('combobox'));
    press('Tab', { shiftKey: true });
    expect(document.activeElement).toBe(button('Run'));
    press('Escape');
    expect(onClose).toHaveBeenCalledTimes(1);
    renderer.unmount();
    expect(document.activeElement).toBe(opener);
    opener.remove();
  });

  test('says what is known of a series and never shows a UID', () => {
    const uid = (n: number) => `1.2.826.0.1.77777.${n}`;
    exam(
      {
        ...series(uid(1)),
        StudyInstanceUID: uid(9),
        seriesNumber: 4,
        description: 'Coro 15 fps',
        frameCount: 80,
        frameRate: 15,
        acquisitionTime: '10:20',
      },
      { ...series(uid(2)), StudyInstanceUID: uid(9), seriesNumber: 5, description: 'Fluoro' },
      { ...series(uid(3)), StudyInstanceUID: uid(9), seriesNumber: 6 },
      { ...series(uid(4)), StudyInstanceUID: uid(9), seriesNumber: 7, description: uid(4) }
    );
    mount();
    expect(row('Coro').textContent).toContain('Series 4 · 80 images · 15 fps · 10:20');
    expect(row('Coro').querySelector('[data-testid="select-series-fluoroscopy"]')).toBeNull();
    expect(row('Series 5').textContent).toContain('Fluoroscopy');
    expect(row('Series 6').textContent).toContain('No description');
    expect(row('Series 7').textContent).toContain('No description');
    expect(renderer.container.textContent).not.toContain('77777');
    // The value of the exam choice is not shown or read out.
    renderer.container.querySelectorAll('*:not(option)').forEach(element => {
      Array.from(element.attributes).forEach(({ value }) => expect(value).not.toContain('77777'));
    });
  });

  test('an exam still loading cannot silently switch to a loaded prior', () => {
    mount({ initialSeriesSelection: { studyInstanceUID: 'pending' } });
    expect(status()).toBe('Your selection: 0 of 2 · 0 available');
    expect(button('Run').disabled).toBe(true);
    expect(renderer.queryAllByRole('checkbox')).toHaveLength(0);
  });

  test('chat adds the selected series without running a model', () => {
    const add = jest.fn();
    renderer = render(
      <SelectSeriesModal
        isOpen
        onClose={jest.fn()}
        loading={false}
        maxSeries={99}
        onSelect={add}
      />
    );
    expect(button('Add series').disabled).toBe(true);
    fireEvent.click(row('second'));
    fireEvent.click(button('Add series'));
    expect(add).toHaveBeenCalledWith(['second'], 'study-1');
    expect(predict).not.toHaveBeenCalled();
  });

  test('validates required metadata and keeps one submission path after Back', () => {
    mount({
      selectedInferenceModel: {
        ...model,
        supportedAdditionalMetadata: [
          { id: 'label', name: 'Label', type: 'string', required: true },
          { id: 'flag', name: 'Flag', type: 'boolean', required: false },
        ],
      },
    });
    fireEvent.click(row('second'));
    fireEvent.click(button('Continue'));
    fireEvent.change(renderer.getByRole('textbox'), { target: { value: '  ' } });
    expect(button('Run').disabled).toBe(true);
    fireEvent.change(renderer.getByRole('textbox'), { target: { value: 'test' } });
    fireEvent.click(button('Back'));
    fireEvent.click(button('Continue'));
    fireEvent.click(button('Run'));
    expect(predict).toHaveBeenCalledTimes(1);
    expect(predict).toHaveBeenCalledWith(
      'model-container',
      ['second'],
      'study-1',
      { label: 'test', flag: 'true' },
      'HTML'
    );
  });

  test('a removed series must be confirmed again before submitting metadata', () => {
    const picker = (
      <SelectSeriesModal
        isOpen
        onClose={jest.fn()}
        loading={false}
        title="Test"
        selectedInferenceModel={{
          ...model,
          supportedAdditionalMetadata: [
            { id: 'flag', name: 'Flag', type: 'boolean', required: false },
          ],
        }}
        applyPredictInferenceModel={predict}
      />
    );
    renderer = render(picker);
    fireEvent.click(button('Select maximum'));
    fireEvent.click(button('Continue'));
    (useStudyContext as jest.Mock).mockReturnValue({
      selectedModalities: { XA: { modality: 'XA', displaySets: [series('second')] } },
    });
    renderer.rerender(React.cloneElement(picker));
    expect(status()).toBe('Your selection: 1 of 2 · 1 available');
    expect(renderer.queryByRole('button', { name: 'Run' })).toBeNull();
    fireEvent.click(button('Continue'));
    fireEvent.click(button('Run'));
    expect(predict.mock.calls[0][1]).toEqual(['second']);
  });

  test('shows the default loading text without a dismiss button', () => {
    mount({ loading: true });

    expect(status()).toBe('Applying inference and generating results...');
    expect(renderer.container.querySelectorAll('button')).toHaveLength(0);
  });

  test('shows a custom loading message that can be dismissed', () => {
    const dismiss = jest.fn();
    mount({
      loading: true,
      loadingMessage: 'Running JEPA…',
      onDismissLoading: dismiss,
      dismissLoadingLabel: 'Continue in background',
    });

    expect(status()).toBe('Running JEPA…');
    fireEvent.click(button('Continue in background'));
    expect(dismiss).toHaveBeenCalledTimes(1);
  });
});
