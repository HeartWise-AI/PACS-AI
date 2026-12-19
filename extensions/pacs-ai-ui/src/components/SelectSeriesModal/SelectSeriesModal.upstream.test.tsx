import React from 'react';
import { act, fireEvent, render, type RenderResult } from '@testing-library/react';
import SelectSeriesModal from './SelectSeriesModal';
import useStudyContext from '@pacs-ai/extension-core/src/hooks/useStudyContext';
import type {
  GetInferenceAvailableModelsResponse,
  UpstreamInputsSource,
} from '@pacs-ai/extension-core/src/api/inferenceDTO';

jest.mock('@pacs-ai/extension-core/src/hooks/useStudyContext', () => ({
  __esModule: true,
  default: jest.fn(),
}));
jest.mock('react-i18next', () => {
  const strings = jest.requireActual(
    '@pacs-ai/extension-core/src/locales/en-US/AIModelButton.json'
  );
  const t = (key: string, values: Record<string, unknown> = {}) =>
    String(strings[key] ?? key).replace(/{{(\w+)}}/g, (_, name) => String(values[name]));
  return { useTranslation: () => ({ t, i18n: { language: mockLanguage.current } }) };
});
const mockLanguage = { current: 'en-US' };
jest.mock('react-dom', () => ({
  ...jest.requireActual('react-dom'),
  createPortal: children => children,
}));

const field = (id: string, type = 'number', required = false) => ({ id, name: id, type, required });
const model = {
  containerId: 'ventric',
  modelId: 'ventric-angiogram',
  dicomUploadMin: 1,
  dicomUploadMax: 2,
  supportedDicomModalities: ['XA'],
  supportedAdditionalMetadata: [
    field('age', 'number', true),
    field('ai_lvef_pct', 'number', true),
    field('ai_calcif_burden'),
    field('ai_occlusion_any', 'boolean'),
    field('ai_rv_abnormal_prob'),
  ],
  outputMode: 'HTML',
} as unknown as GetInferenceAvailableModelsResponse;

const declaration = {
  modality: 'XA',
  roles: [
    { role: 'cathef', modelIds: ['CathEF_CLIP'], label: 'CathEF-CLIP', fields: ['ai_lvef_pct'] },
    {
      role: 'deeprv',
      modelIds: ['DeepRV_CLIP'],
      label: 'DeepRV-CLIP',
      fields: ['ai_rv_abnormal_prob'],
    },
    {
      role: 'jepa',
      modelIds: ['DeepCORO_JEPA'],
      label: 'DeepCORO-JEPA',
      fields: ['ai_calcif_burden', 'ai_occlusion_any'],
    },
  ],
};
const run = (jobId: string, modelVersion: string, completedAt: string) => ({
  jobId,
  modelName: 'model',
  modelVersion,
  completedAt,
});

describe('SelectSeriesModal upstream model inputs', () => {
  let renderer: RenderResult;
  const predict = jest.fn();
  const derive = jest.fn();
  const loadRuns = jest.fn();
  const source = (): UpstreamInputsSource => ({ declaration, loadRuns, derive });
  const input = (name: string) =>
    renderer.getByLabelText(new RegExp(`^${name}`)) as HTMLInputElement | HTMLSelectElement;
  const chip = (id: string) =>
    renderer.container.querySelector(`[data-testid="upstream-ai-chip"][data-field="${id}"]`);
  const apply = () => renderer.getByTestId('select-series-apply') as HTMLButtonElement;

  const openDetails = async (upstreamInputs: UpstreamInputsSource | null = source()) => {
    renderer = render(
      <SelectSeriesModal
        isOpen
        onClose={jest.fn()}
        applyPredictInferenceModel={predict}
        loading={false}
        title="VENTRIC-AI"
        selectedInferenceModel={model}
        upstreamInputs={upstreamInputs}
        initialSeriesSelection={{ studyInstanceUID: 'study-1', selectedSeries: ['a'] }}
      />
    );
    await act(async () => {
      fireEvent.click(apply());
    });
  };

  beforeEach(() => {
    jest.clearAllMocks();
    (useStudyContext as jest.Mock).mockReturnValue({
      selectedModalities: {
        XA: {
          modality: 'XA',
          displaySets: [
            {
              SeriesInstanceUID: 'a',
              StudyInstanceUID: 'study-1',
              modality: 'XA',
              seriesNumber: '1',
              numInstances: 1,
            },
          ],
        },
      },
    });
    loadRuns.mockResolvedValue({
      cathef: [
        run('cathef-new', '1.2.0', '2026-12-14T12:00:00Z'),
        run('cathef-old', '1.1.0', '2026-12-01T12:00:00Z'),
      ],
      deeprv: [],
      jepa: [run('jepa-1', '2.2.6', '2026-12-14T12:05:00Z')],
    });
    derive.mockImplementation(async (_study, runs) => ({
      fields: {
        ai_lvef_pct: {
          value: runs.cathef === 'cathef-new' ? 54.2 : 48,
          source: 'cathef',
          sameForAllModels: true,
          columns: {},
        },
        ai_calcif_burden: {
          value: 0.0401,
          source: 'jepa',
          sameForAllModels: false,
          columns: { ai_calcif_burden_aki: 0.0401, ai_calcif_burden_macehf: 0.0391 },
        },
        ai_occlusion_any: { value: 0, source: 'jepa', sameForAllModels: true, columns: {} },
      },
      warnings: ['DeepRV-CLIP has no result for this exam.'],
    }));
  });

  afterEach(() => {
    renderer.unmount();
    mockLanguage.current = 'en-US';
  });

  it('chooses the newest run of each role and pre-fills the values the model computes', async () => {
    await openDetails();

    expect(loadRuns).toHaveBeenCalledWith('study-1');
    expect(derive).toHaveBeenLastCalledWith('study-1', { cathef: 'cathef-new', jepa: 'jepa-1' });
    expect(input('ai_lvef_pct').value).toBe('54.2');
    expect(chip('ai_lvef_pct')?.textContent).toBe('AI · CathEF-CLIP 1.2.0');
    expect(chip('ai_calcif_burden')?.textContent).toBe('AI · DeepCORO-JEPA 2.2.6');
    expect(renderer.getByTestId('upstream-field-ai_calcif_burden').textContent).toBe(
      'AKI 0.0401 · MACEHF 0.0391'
    );
    // A field no model fills carries no chip.
    expect(chip('age')).toBeNull();
    expect(chip('ai_rv_abnormal_prob')).toBeNull();
    expect(input('ai_occlusion_any').value).toBe('false');
    expect(renderer.getByTestId('upstream-run-deeprv').textContent).toBe('Not available');
    expect(input('ai_rv_abnormal_prob').value).toBe('');
    expect(renderer.getByText('DeepRV-CLIP has no result for this exam.')).toBeTruthy();
  });

  it('derives again when another run is chosen', async () => {
    await openDetails();

    await act(async () => {
      fireEvent.change(renderer.getByTestId('upstream-run-cathef'), {
        target: { value: 'cathef-old' },
      });
    });

    expect(derive).toHaveBeenLastCalledWith('study-1', { cathef: 'cathef-old', jepa: 'jepa-1' });
    expect(input('ai_lvef_pct').value).toBe('48');
    expect(chip('ai_lvef_pct')?.textContent).toBe('AI · CathEF-CLIP 1.1.0');
  });

  it('sends the chosen runs and only the values the user typed', async () => {
    await openDetails();

    // A pre-filled required field does not block the run; an empty one does.
    expect(apply().disabled).toBe(true);
    fireEvent.change(input('age'), { target: { value: '71' } });
    expect(apply().disabled).toBe(false);
    fireEvent.change(input('ai_calcif_burden'), { target: { value: '0.2' } });
    expect(chip('ai_calcif_burden')?.textContent).toBe('Typed (AI: 0.0401)');
    expect(chip('ai_calcif_burden')?.getAttribute('data-state')).toBe('typed');
    fireEvent.click(apply());

    expect(predict).toHaveBeenCalledWith(
      'ventric',
      ['a'],
      'study-1',
      {
        age: '71',
        ai_lvef_pct: null,
        ai_calcif_burden: '0.2',
        ai_occlusion_any: null,
        ai_rv_abnormal_prob: null,
        upstreamRuns: { cathef: 'cathef-new', jepa: 'jepa-1' },
      },
      'HTML'
    );
  });

  it('leaves the fields to the user when the values cannot be read', async () => {
    derive.mockRejectedValue(new Error('offline'));
    await openDetails();

    expect(renderer.getByRole('alert').textContent).toBe(
      'The AI values could not be read. You can type them.'
    );
    expect(input('ai_lvef_pct').value).toBe('');
    fireEvent.change(input('age'), { target: { value: '71' } });
    expect(apply().disabled).toBe(true);
    fireEvent.change(input('ai_lvef_pct'), { target: { value: '50' } });
    expect(apply().disabled).toBe(false);
  });

  it('keeps the plain form for a model that declares no upstream inputs', async () => {
    await openDetails(null);

    expect(renderer.queryByTestId('upstream-inputs')).toBeNull();
    expect(loadRuns).not.toHaveBeenCalled();
    expect(input('ai_occlusion_any').value).toBe('true');
    fireEvent.change(input('age'), { target: { value: '71' } });
    fireEvent.change(input('ai_lvef_pct'), { target: { value: '50' } });
    fireEvent.click(apply());
    expect(predict.mock.calls[0][3]).not.toHaveProperty('upstreamRuns');
  });
  describe('with short labels, groups and options (VENTRIC-AI 1.2.0)', () => {
    const yesNo = [
      { value: 1, label: 'Yes' },
      { value: 0, label: 'No' },
    ];
    const clinical = { group: 'clinical', groupLabel: 'Clinical' };
    const ai = { group: 'ai', groupLabel: 'AI angiography' };
    const labelled = {
      ...model,
      supportedAdditionalMetadata: [
        {
          ...field('egfr', 'number', true),
          name: 'eGFR in mL/min',
          label: 'eGFR',
          unit: 'mL/min/1.73 m²',
          ...clinical,
        },
        {
          ...field('diabetes', 'number', true),
          name: 'Diabetes (1 = yes, 0 = no)',
          label: 'Diabetes',
          unit: '',
          options: yesNo,
          ...clinical,
        },
        { ...field('ai_calcif_burden'), label: 'Calcification burden', unit: '0–17', ...ai },
        { ...field('ai_occlusion_any', 'number'), label: 'Occlusion', options: yesNo, ...ai },
        { ...field('age', 'number'), ...clinical },
      ],
    } as unknown as GetInferenceAvailableModelsResponse;
    const groups = () =>
      Array.from(renderer.container.querySelectorAll('[data-testid="additional-field-group"]'));
    const labelsOf = (group: Element) =>
      Array.from(
        group.querySelectorAll('[data-testid="additional-field-label"] > span:first-child')
      ).map(label => label.textContent);

    const openLabelled = async () => {
      renderer = render(
        <SelectSeriesModal
          isOpen
          onClose={jest.fn()}
          applyPredictInferenceModel={predict}
          loading={false}
          title="VENTRIC-AI"
          selectedInferenceModel={labelled}
          upstreamInputs={source()}
          initialSeriesSelection={{ studyInstanceUID: 'study-1', selectedSeries: ['a'] }}
        />
      );
      await act(async () => {
        fireEvent.click(apply());
      });
    };

    beforeEach(() => {
      derive.mockResolvedValue({
        fields: {
          ai_calcif_burden: {
            value: 2.99,
            source: 'jepa',
            sameForAllModels: true,
            columns: {},
            display: {
              en: '3 of 17 segments significant, sum 2.99',
              fr: '3 segments significatifs sur 17, somme 2.99',
            },
          },
          ai_occlusion_any: {
            value: 1.0,
            source: 'jepa',
            sameForAllModels: true,
            columns: {},
            display: { en: 'Yes (probability 0.63)', fr: 'Oui (probabilité 0.63)' },
          },
        },
        warnings: [],
      });
    });

    it('shows short labels with units in collapsible groups, in order of first appearance', async () => {
      await openLabelled();

      const [first, second] = groups();
      expect(groups()).toHaveLength(2);
      expect(first.tagName).toBe('DETAILS');
      expect(first.hasAttribute('open')).toBe(true);
      expect(first.querySelector('summary')?.textContent).toBe('Clinical');
      expect(labelsOf(first)).toEqual(['eGFR (mL/min/1.73 m²) *', 'Diabetes *', 'age']);
      expect(second.querySelector('summary')?.textContent).toBe('AI angiography');
      expect(labelsOf(second)).toEqual(['Calcification burden (0–17)', 'Occlusion']);
    });

    it('offers Yes/No for an option field, selects the computed value and sends the option value', async () => {
      await openLabelled();

      const diabetes = input('Diabetes') as HTMLSelectElement;
      expect(diabetes.tagName).toBe('SELECT');
      expect(Array.from(diabetes.options, option => [option.value, option.text])).toEqual([
        ['', '—'],
        ['1', 'Yes'],
        ['0', 'No'],
      ]);
      // Nothing chosen for the user; a required field stays required.
      expect(diabetes.value).toBe('');
      expect(diabetes.required).toBe(true);
      // A computed 1.0 selects "Yes".
      expect(input('Occlusion').value).toBe('1');

      fireEvent.change(input('eGFR'), { target: { value: '60' } });
      expect(apply().disabled).toBe(true);
      fireEvent.change(diabetes, { target: { value: '0' } });
      expect(apply().disabled).toBe(false);
      fireEvent.click(apply());
      expect(predict.mock.calls[0][3]).toMatchObject({ egfr: '60', diabetes: '0' });
    });

    it('shows the readable AI value in the viewer language', async () => {
      await openLabelled();

      expect(chip('ai_calcif_burden')?.textContent).toBe(
        'AI · DeepCORO-JEPA 2.2.6 · 3 of 17 segments significant, sum 2.99'
      );
      fireEvent.change(input('Occlusion'), { target: { value: '0' } });
      expect(chip('ai_occlusion_any')?.textContent).toBe('Typed (AI: Yes (probability 0.63))');
      renderer.unmount();

      mockLanguage.current = 'fr-CA';
      await openLabelled();
      expect(chip('ai_occlusion_any')?.textContent).toBe(
        'AI · DeepCORO-JEPA 2.2.6 · Oui (probabilité 0.63)'
      );
    });
  });
});
