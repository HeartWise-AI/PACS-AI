import React from 'react';
import { render, screen } from '@testing-library/react';
import JSONOutputModeModal from './JSONOutputModeModal';
import { AlertContext } from '@pacs-ai/extension-core/src/providers/AlertProvider';
import PacsAiErrorBoundary from '../../pacs-ai-shell/src/components/PacsAiErrorBoundary';

jest.mock('react-router-dom', () => ({ useNavigate: () => jest.fn() }));
jest.mock('react-router', () => ({ useNavigate: () => jest.fn() }));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { language: 'en' },
  }),
}));
jest.mock('./AddModelFeedback', () => ({
  __esModule: true,
  default: () => null,
}));
jest.mock('react-d3-speedometer', () => ({
  __esModule: true,
  default: () => null,
}));

const model = {
  modelId: 'json-model',
  containerId: 'container-json',
  containerName: 'json-model',
  modelName: 'JSON Model',
  version: '1.0.0',
  outputMode: 'JSON',
  supportedDicomModalities: ['US'],
  supportedAdditionalMetadata: [],
};

const recommendations = { en: 'Refer', fr: 'Orienter', presentable: true };

/**
 * Renders the modal the viewer opens after a JSON-mode predict call, inside the
 * viewer-layout error boundary. The predict body comes from the model container,
 * so its shape is not guaranteed.
 */
function renderResult(body: unknown) {
  return render(
    <AlertContext.Provider value={jest.fn()}>
      <PacsAiErrorBoundary context="Viewer layout">
        <div data-testid="viewer-study">study on screen</div>
        <JSONOutputModeModal
          isOpen
          onClose={jest.fn()}
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          data={body as any}
          loading={false}
          title="JSON Model (1.0.0-JSON)"
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          selectedInferenceModel={model as any}
        />
      </PacsAiErrorBoundary>
    </AlertContext.Provider>
  );
}

function expectViewerKeptResult(text: string) {
  expect(screen.getByTestId('viewer-study').textContent).toContain('study on screen');
  expect(screen.queryByTestId('pacs-ai-error-fallback')).toBeNull();
  expect(screen.getByRole('dialog').textContent).toContain(text);
}

describe('JSON predict results that are outside the diagnosis table', () => {
  beforeEach(() => {
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  test('shows the mapped label for a known diagnosis', () => {
    renderResult({
      diagnosis: 'pathological',
      predictions: {},
      modelRecommendations: recommendations,
    });
    expectViewerKeptResult('Pathological');
    expect(screen.getByRole('dialog').textContent).toContain('Refer');
  });

  test('shows the mapped label when the known diagnosis uses different casing', () => {
    renderResult({ diagnosis: 'NORMAL', predictions: {}, modelRecommendations: recommendations });
    expectViewerKeptResult('Normal');
  });

  test('keeps the viewer up and shows an unexpected diagnosis string', () => {
    renderResult({
      diagnosis: 'severe stenosis (flagged by the model, to verify)',
      predictions: {},
      modelRecommendations: recommendations,
    });
    expectViewerKeptResult('severe stenosis');
    expect(screen.getByRole('dialog').textContent).not.toContain('flagged');
    expect(screen.getByRole('dialog').textContent).toContain('Refer');
  });

  test('keeps the viewer up when the diagnosis is not a string', () => {
    renderResult({ diagnosis: 1, predictions: {}, modelRecommendations: recommendations });
    expectViewerKeptResult('1');
  });

  test('keeps the viewer up when the diagnosis only looks like a known label', () => {
    renderResult({ diagnosis: 'limit ', predictions: {}, modelRecommendations: recommendations });
    expectViewerKeptResult('limit ');
  });

  test('keeps the viewer up when the diagnosis names an Object.prototype key', () => {
    renderResult({
      diagnosis: 'constructor',
      predictions: {},
      modelRecommendations: recommendations,
    });
    expectViewerKeptResult('constructor');
  });

  test('keeps the viewer up when the recommendation object is omitted', () => {
    renderResult({ diagnosis: 'normal', predictions: {} });
    expectViewerKeptResult('Normal');
  });

  test('keeps the viewer up when the recommendation object is null', () => {
    renderResult({ diagnosis: 'limit', predictions: {}, modelRecommendations: null });
    expectViewerKeptResult('Limit');
  });

  test('keeps the viewer up when the response has no diagnosis and no recommendation', () => {
    renderResult({ diagnosis: '', predictions: {} });
    expectViewerKeptResult('JSON Model (1.0.0-JSON)');
  });

  test('keeps the viewer up when the whole response is null', () => {
    renderResult(null);
    expectViewerKeptResult('JSON Model (1.0.0-JSON)');
  });

  test('keeps the viewer up when predictions are omitted', () => {
    renderResult({ diagnosis: 'normal', modelRecommendations: recommendations });
    expectViewerKeptResult('Normal');
    expect(screen.getByRole('dialog').textContent).toContain('Refer');
  });

  test('keeps the viewer up when predictions is null', () => {
    renderResult({ diagnosis: 'normal', predictions: null, modelRecommendations: recommendations });
    expectViewerKeptResult('Refer');
  });

  test('keeps the viewer up when a prediction entry is null', () => {
    renderResult({
      diagnosis: 'normal',
      predictions: { LVEF: null },
      modelRecommendations: recommendations,
    });
    expectViewerKeptResult('Refer');
  });

  test('still shows a well-formed presentable prediction', () => {
    renderResult({
      diagnosis: 'normal',
      predictions: {
        LVEF: { presentable: true, displayResult: '55%', probability: 12, confidence: 'high' },
      },
      modelRecommendations: recommendations,
    });
    expectViewerKeptResult('LVEF');
    expect(screen.getByRole('dialog').textContent).toContain('55%');
    expect(screen.getByRole('dialog').textContent).toContain('12%');
  });
});
