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
  const countInput = () => renderer.getByRole('spinbutton');
  const chooseCount = (value: string) => {
    fireEvent.change(countInput(), { target: { value } });
    fireEvent.click(button('Select'));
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

  test('selects unique supported series in displayed order and caps at the model maximum', () => {
    mount();
    expect(status()).toBe('0 of 2 selected · 3 available');
    expect(countInput().getAttribute('max')).toBe('2');
    expect(renderer.getAllByRole('checkbox', { name: /third/ })).toHaveLength(1);

    chooseCount('100');
    expect(status()).toBe('2 of 2 selected · 3 available');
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
    const lastRow = renderer.getByRole('checkbox', { name: /first/ }) as HTMLButtonElement;
    // The limit is stated before the click: the extra row is disabled, no error pops up.
    expect(renderer.container.textContent).toContain('This model uses up to 2 series.');
    expect(lastRow.disabled).toBe(true);
    expect(renderer.container.textContent).toContain(
      'Maximum reached (2). Untick a series to choose another.'
    );
    fireEvent.click(lastRow);
    expect(status()).toBe('2 of 2 selected · 3 available');
    fireEvent.click(button('Clear selection'));
    expect(status()).toBe('0 of 2 selected · 3 available');
  });

  test('first X replaces an initial selection and retains minimum validation', () => {
    mount({
      selectedInferenceModel: { ...model, dicomUploadMin: 2 },
      initialSeriesSelection: { selectedSeries: ['first'], studyInstanceUID: 'study-1' },
    });
    expect(status()).toBe('1 of 2 selected · 3 available');
    expect(renderer.container.textContent).toContain('This model needs exactly 2 series.');
    chooseCount('1');
    // Below the minimum: Run is disabled and the reason is shown inline.
    expect(button('Run').disabled).toBe(true);
    expect(renderer.container.textContent).toContain('Choose at least 2 series to continue.');
    fireEvent.click(button('Run'));
    expect(predict).not.toHaveBeenCalled();
    chooseCount('2');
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
    chooseCount('1');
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
    expect(status()).toBe('2 of 2 selected · 3 available');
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
    chooseCount('1');
    const examPicker = () => renderer.getByRole('combobox');
    expect(examPicker().querySelectorAll('option')).toHaveLength(2);
    fireEvent.change(examPicker(), { target: { value: 'study-2' } });
    expect(status()).toBe('0 of 2 selected · 1 available');
    expect(renderer.queryByRole('checkbox', { name: /old-series/ })).toBeNull();
    chooseCount('1');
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
    expect(status()).toBe('1 of 2 selected · 1 available');
    fireEvent.click(button('Clear selection'));
    expect((renderer.getByRole('combobox') as HTMLSelectElement).value).toBe('study-2');
    expect(status()).toBe('0 of 2 selected · 1 available');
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
    expect(status()).toBe('0 of 2 selected · 1 available');
    chooseCount('2');
    fireEvent.click(button('Run'));
    expect(predict).toHaveBeenCalledWith('model-container', ['cine'], 'study-1', {}, 'HTML');
  });

  test('disables invalid counts and caps selection to available series', () => {
    mount({ selectedInferenceModel: { ...model, dicomUploadMax: 10 } });
    expect(countInput().getAttribute('max')).toBe('3');
    for (const value of ['', '0', '-1', '1.5']) {
      fireEvent.change(countInput(), { target: { value } });
      expect(button('Select').disabled).toBe(true);
    }
    chooseCount('10');
    expect(status()).toBe('3 of 10 selected · 3 available');
  });

  test('an exam still loading cannot silently switch to a loaded prior', () => {
    mount({ initialSeriesSelection: { studyInstanceUID: 'pending' } });
    expect(status()).toBe('0 of 2 selected · 0 available');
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
    fireEvent.click(renderer.getByRole('checkbox', { name: /second/ }));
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
    chooseCount('1');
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
      ['third'],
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
    chooseCount('2');
    fireEvent.click(button('Continue'));
    (useStudyContext as jest.Mock).mockReturnValue({
      selectedModalities: { XA: { modality: 'XA', displaySets: [series('second')] } },
    });
    renderer.rerender(React.cloneElement(picker));
    expect(status()).toBe('1 of 2 selected · 1 available');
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
