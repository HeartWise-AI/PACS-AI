import React from 'react';
import type { ModelExecutionResult } from '@pacs-ai/extension-core/src/studyProcessing/types';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import {
  modelExecutionResultFailureFixtures,
  modelExecutionResultFixtures,
} from './executionResultFixtures';
import {
  initialModelExecutionResultQueryState,
  modelExecutionResultQueryKey,
  type ModelExecutionResultQueryState,
} from './executionResultQuery';
import {
  getModelResultDrawerFocusableElements,
  ModelExecutionResultDrawer,
} from './ModelExecutionResultDrawer';
import { cardioSyntaxResultFixtures } from './modelResults/cardioSyntaxFixtures';
import { cathEfClipResultFixtures } from './modelResults/cathEfClipFixtures';
import { cathEfResultFixtures } from './modelResults/cathEfFixtures';
import { deepCoroClipResultFixtures } from './modelResults/deepCoroClipFixtures';
import { deepCoroCtoResultFixtures } from './modelResults/deepCoroCtoFixtures';
import { deepCoroMaceResultFixtures } from './modelResults/deepCoroMaceFixtures';
import { deepCoroSyntaxResultFixtures } from './modelResults/deepCoroSyntaxFixtures';
import { deepRVClipResultFixtures } from './modelResults/deepRVClipFixtures';
import { echoPrimeResultFixtures } from './modelResults/echoPrimeFixtures';
import { echoSrResultFixtures } from './modelResults/echoSrFixtures';
import storedReports from './modelResults/echoReport/__fixtures__/storedReports.json';
import { deepRVResultFixtures } from './modelResults/deepRVFixtures';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options: Record<string, unknown> = {}) => {
      let translation = String(options.defaultValue ?? key);
      Object.entries(options).forEach(([name, value]) => {
        translation = translation.replace(`{{${name}}}`, String(value));
      });
      return translation;
    },
  }),
}));

const selection = {
  studyInstanceUID: modelExecutionResultFixtures.available.studyInstanceUID,
  runId: modelExecutionResultFixtures.available.runId,
  executionId: modelExecutionResultFixtures.available.executionId,
  modelName: modelExecutionResultFixtures.available.modelName,
  modelVersion: modelExecutionResultFixtures.available.modelVersion,
  status: 'completed' as const,
};

function queryState(
  overrides: Partial<ModelExecutionResultQueryState> = {}
): ModelExecutionResultQueryState {
  return {
    key: modelExecutionResultQueryKey(selection.runId, selection.executionId),
    selection,
    status: 'loading',
    result: null,
    failure: null,
    ...overrides,
  };
}

// Rendered text plus every attribute value (what the serialized render tree exposed).
function renderedContent(container: HTMLElement): string {
  const attributeValues = Array.from(container.querySelectorAll('*')).flatMap(element =>
    Array.from(element.attributes, attribute => attribute.value)
  );
  return [container.textContent ?? '', ...attributeValues].join('\n');
}

describe('ModelExecutionResultDrawer', () => {
  test('does not render before an explicit execution selection', () => {
    const { container } = render(
      <ModelExecutionResultDrawer
        state={initialModelExecutionResultQueryState}
        onClose={jest.fn()}
        onRetry={jest.fn()}
      />
    );

    expect(container.childNodes).toHaveLength(0);
  });

  test('opens an identified modal drawer in a polite loading state', () => {
    const { container } = render(
      <ModelExecutionResultDrawer
        state={queryState()}
        onClose={jest.fn()}
        onRetry={jest.fn()}
      />
    );

    const drawer = screen.getByTestId('model-execution-result-drawer');
    const loading = screen.getByTestId('model-execution-result-loading');
    expect(drawer.getAttribute('role')).toBe('dialog');
    expect(drawer.getAttribute('aria-modal')).toBe('true');
    expect(loading.getAttribute('role')).toBe('status');
    expect(renderedContent(container)).toContain('CardioSyntax');
    expect(renderedContent(container)).toContain('v1.0.0');
    expect(renderedContent(container)).not.toContain('syntax_score');
  });

  test('closes from the button, Escape key, and backdrop', () => {
    const onClose = jest.fn();
    render(
      <ModelExecutionResultDrawer
        state={queryState()}
        onClose={onClose}
        onRetry={jest.fn()}
      />
    );

    fireEvent.click(screen.getByTestId('model-execution-result-close'));
    fireEvent.keyDown(screen.getByTestId('model-execution-result-drawer'), { key: 'Escape' });
    fireEvent.mouseDown(screen.getByTestId('model-execution-result-overlay'));

    expect(onClose).toHaveBeenCalledTimes(3);
  });

  test('includes visible summary controls in the focus trap and excludes closed descendants', () => {
    const drawer = document.createElement('aside');
    drawer.innerHTML = `
      <button id="close">Close</button>
      <details>
        <summary id="root-summary">result</summary>
        <button id="hidden-button">hidden</button>
        <details>
          <summary id="nested-summary">nested</summary>
        </details>
      </details>
    `;

    expect(getModelResultDrawerFocusableElements(drawer).map(element => element.id)).toEqual([
      'close',
      'root-summary',
    ]);

    drawer.querySelector('details')?.setAttribute('open', '');
    expect(getModelResultDrawerFocusableElements(drawer).map(element => element.id)).toEqual([
      'close',
      'root-summary',
      'hidden-button',
      'nested-summary',
    ]);
  });

  test('a result of another procedure phase is shown with its warning, a diagnostic one without', () => {
    const withPhase = (runPhase: string) => ({
      ...modelExecutionResultFixtures.available,
      result: {
        ...(modelExecutionResultFixtures.available.result as object),
        diagnosticSelection: { runPhase },
      },
    });
    const drawer = (result: ModelExecutionResult) =>
      render(
        <ModelExecutionResultDrawer
          state={queryState({ status: 'ready', result })}
          onClose={jest.fn()}
          onRetry={jest.fn()}
        />
      );

    const postPci = drawer(withPhase('post_pci'));
    expect(postPci.getByTestId('model-execution-result-phase').textContent).toContain(
      'Reading after PCI: less reliable.'
    );
    postPci.unmount();
    const other = drawer(withPhase('staged'));
    expect(other.getByTestId('model-execution-result-phase').textContent).toContain(
      'another procedure phase'
    );
    other.unmount();
    expect(
      drawer(withPhase('diagnostic')).queryByTestId('model-execution-result-phase')
    ).toBeNull();
    // The phase api-pacs names on the result itself, when the result does not say it.
    const named = drawer({ ...modelExecutionResultFixtures.available, runPhase: 'post_pci' });
    expect(named.getByTestId('model-execution-result-phase').textContent).toContain(
      'Reading after PCI: less reliable.'
    );
    named.unmount();
    const unknown = drawer({ ...modelExecutionResultFixtures.available, runPhase: 'unknown' });
    expect(unknown.getByTestId('model-execution-result-phase').textContent).toContain(
      'another procedure phase'
    );
  });

  test('a provisional result is said so above the result, by the stored result or by the list it was opened from', () => {
    const partial = { kind: 'partial', seriesRead: 4, seriesAnnounced: 6, reason: 'early' };
    const drawer = (state: Partial<ModelExecutionResultQueryState>) =>
      render(
        <ModelExecutionResultDrawer
          state={queryState(state)}
          onClose={jest.fn()}
          onRetry={jest.fn()}
        />
      );
    const banner = 'model-execution-result-provisional';

    // Said by the stored result that api-pacs returns.
    const stored = drawer({
      status: 'ready',
      result: { ...modelExecutionResultFixtures.available, examCoverage: partial },
    });
    expect(stored.getByTestId(banner).textContent).toBe(
      'Provisional — exam still arriving (4 of 6 series)'
    );
    expect(stored.getByTestId(banner).getAttribute('role')).toBe('status');
    stored.unmount();

    // Said by the list (run history, AI Predictions): shown before the result is read.
    const listed = drawer({
      status: 'loading',
      selection: { ...selection, examCoverage: { ...partial, seriesAnnounced: null } },
    });
    expect(listed.getByTestId(banner).textContent).toBe('Provisional — exam still arriving');
    listed.unmount();

    // A coverage that is not "whole" is provisional, whatever else it says.
    const malformed = drawer({
      status: 'ready',
      result: {
        ...modelExecutionResultFixtures.available,
        examCoverage: { kind: null, seriesRead: null, seriesAnnounced: null, reason: null },
      },
    });
    expect(malformed.getByTestId(banner).textContent).toBe('Provisional — exam still arriving');
    malformed.unmount();

    // A result of the whole exam, and one that says nothing, have no banner.
    const whole = drawer({
      status: 'ready',
      result: {
        ...modelExecutionResultFixtures.available,
        examCoverage: { kind: 'whole', seriesRead: 6, seriesAnnounced: 6, reason: null },
      },
    });
    expect(whole.queryByTestId(banner)).toBeNull();
    whole.unmount();
    expect(
      drawer({ status: 'ready', result: modelExecutionResultFixtures.available }).queryByTestId(
        banner
      )
    ).toBeNull();
  });

  test('shows completion context and generic data only from the correlated loaded result', () => {
    const { container } = render(
      <ModelExecutionResultDrawer
        state={queryState({ status: 'ready', result: modelExecutionResultFixtures.available })}
        onClose={jest.fn()}
        onRetry={jest.fn()}
      />
    );

    const rendered = renderedContent(container);
    expect(rendered).toContain('2026');
    expect(rendered).toContain('syntax_score');
    expect(rendered).toContain('24.5');
  });

  test('selects the CardioSyntax renderer for an exact supported result', () => {
    const result = {
      ...modelExecutionResultFixtures.available,
      result: cardioSyntaxResultFixtures.validV1,
    };

    const { container } = render(
      <ModelExecutionResultDrawer
        state={queryState({ status: 'ready', result })}
        onClose={jest.fn()}
        onRetry={jest.fn()}
      />
    );

    expect(container.querySelectorAll('[data-testid="cardiosyntax-result"]')).toHaveLength(1);
    expect(
      container.querySelectorAll('[data-testid="generic-model-result-collection"]')
    ).toHaveLength(0);
  });

  test('selects the CathEF renderer for an exact supported result', () => {
    const result = {
      ...modelExecutionResultFixtures.available,
      modelName: 'CathEF',
      modelVersion: '1.6.0',
      result: cathEfResultFixtures.withLvefV1,
    };

    const { container } = render(
      <ModelExecutionResultDrawer
        state={queryState({ status: 'ready', result })}
        onClose={jest.fn()}
        onRetry={jest.fn()}
      />
    );

    expect(container.querySelectorAll('[data-testid="cathef-result"]')).toHaveLength(1);
    expect(
      container.querySelectorAll('[data-testid="generic-model-result-collection"]')
    ).toHaveLength(0);
  });

  test('selects the CathEF-CLIP renderer for an exact supported result', () => {
    const result = {
      ...modelExecutionResultFixtures.available,
      modelName: 'CathEF-CLIP',
      modelVersion: '1.0.0',
      result: cathEfClipResultFixtures.reducedV1,
    };

    const { container } = render(
      <ModelExecutionResultDrawer
        state={queryState({ status: 'ready', result })}
        onClose={jest.fn()}
        onRetry={jest.fn()}
      />
    );

    expect(container.querySelectorAll('[data-testid="cathef-clip-result"]')).toHaveLength(1);
    expect(
      container.querySelectorAll('[data-testid="generic-model-result-collection"]')
    ).toHaveLength(0);
  });

  test('retains the generic renderer for an unsupported CardioSyntax version', () => {
    const result = {
      ...modelExecutionResultFixtures.available,
      modelVersion: '2.0.0',
      result: cardioSyntaxResultFixtures.validV1,
    };

    const { container } = render(
      <ModelExecutionResultDrawer
        state={queryState({ status: 'ready', result })}
        onClose={jest.fn()}
        onRetry={jest.fn()}
      />
    );

    expect(container.querySelectorAll('[data-testid="cardiosyntax-result"]')).toHaveLength(0);
    expect(
      container.querySelectorAll('[data-testid="generic-model-result-collection"]').length
    ).toBeGreaterThan(0);
  });

  test('selects the DeepCORO-CLIP renderer for an exact supported result', () => {
    const result = {
      ...modelExecutionResultFixtures.available,
      modelName: 'DeepCORO-CLIP',
      modelVersion: '1.0.0',
      result: deepCoroClipResultFixtures.validV1,
    };

    const { container } = render(
      <ModelExecutionResultDrawer
        state={queryState({ status: 'ready', result })}
        onClose={jest.fn()}
        onRetry={jest.fn()}
      />
    );

    expect(container.querySelectorAll('[data-testid="deepcoro-clip-result"]')).toHaveLength(1);
    expect(
      container.querySelectorAll('[data-testid="generic-model-result-collection"]')
    ).toHaveLength(0);
  });

  test('selects the DeepRV renderer for an exact supported result', () => {
    const result = {
      ...modelExecutionResultFixtures.available,
      modelName: 'DeepRV',
      modelVersion: '1.0.0',
      result: deepRVResultFixtures.validV1,
    };

    const { container } = render(
      <ModelExecutionResultDrawer
        state={queryState({ status: 'ready', result })}
        onClose={jest.fn()}
        onRetry={jest.fn()}
      />
    );

    expect(container.querySelectorAll('[data-testid="deeprv-result"]')).toHaveLength(1);
    expect(
      container.querySelectorAll('[data-testid="generic-model-result-collection"]')
    ).toHaveLength(0);
  });

  test('selects the DeepRV-CLIP renderer for an exact supported result', () => {
    const result = {
      ...modelExecutionResultFixtures.available,
      modelName: 'DeepRV-CLIP',
      modelVersion: '1.0.0',
      result: deepRVClipResultFixtures.validV1,
    };

    const { container } = render(
      <ModelExecutionResultDrawer
        state={queryState({ status: 'ready', result })}
        onClose={jest.fn()}
        onRetry={jest.fn()}
      />
    );

    expect(container.querySelectorAll('[data-testid="deeprv-clip-result"]')).toHaveLength(1);
    expect(
      container.querySelectorAll('[data-testid="generic-model-result-collection"]')
    ).toHaveLength(0);
  });

  test('selects the DeepCORO-MACE renderer for an exact supported result', () => {
    const result = {
      ...modelExecutionResultFixtures.available,
      modelName: 'DeepCORO-MACE',
      modelVersion: '1.0.0',
      result: deepCoroMaceResultFixtures.validV1,
    };

    const { container } = render(
      <ModelExecutionResultDrawer
        state={queryState({ status: 'ready', result })}
        onClose={jest.fn()}
        onRetry={jest.fn()}
      />
    );

    expect(container.querySelectorAll('[data-testid="deepcoro-mace-result"]')).toHaveLength(1);
    expect(
      container.querySelectorAll('[data-testid="generic-model-result-collection"]')
    ).toHaveLength(0);
  });

  test.each([
    ['DeepCORO-CTO', '2.0.0', deepCoroCtoResultFixtures.validV2, 'deepcoro-cto-result'],
    ['DeepCORO-SYNTAX', '5.0.0', deepCoroSyntaxResultFixtures.validV5, 'deepcoro-syntax-result'],
  ])(
    'selects the %s renderer for an exact supported result',
    (modelName, modelVersion, result, testId) => {
      const { container } = render(
        <ModelExecutionResultDrawer
          state={queryState({
            status: 'ready',
            result: {
              ...modelExecutionResultFixtures.available,
              modelName,
              modelVersion,
              result,
            },
          })}
          onClose={jest.fn()}
          onRetry={jest.fn()}
        />
      );

      expect(container.querySelectorAll(`[data-testid="${testId}"]`)).toHaveLength(1);
      expect(
        container.querySelectorAll('[data-testid="generic-model-result-collection"]')
      ).toHaveLength(0);
    }
  );

  test.each([
    [modelExecutionResultFailureFixtures.notReady, 'viewable completed result'],
    [modelExecutionResultFailureFixtures.terminalWithoutResult, 'missing'],
    [modelExecutionResultFailureFixtures.malformed, 'missing'],
    [modelExecutionResultFailureFixtures.forbidden, 'permission'],
    [modelExecutionResultFailureFixtures.notFound, 'unavailable'],
    [modelExecutionResultFailureFixtures.upstreamUnavailable, 'temporarily unavailable'],
  ])('shows operator-safe state for a normalized result failure', (failure, expectedCopy) => {
    const { container } = render(
      <ModelExecutionResultDrawer
        state={queryState({ status: 'error', failure })}
        onClose={jest.fn()}
        onRetry={jest.fn()}
      />
    );

    const rendered = renderedContent(container);
    expect(rendered).toContain(expectedCopy);
    expect(rendered).not.toMatch(/patient|credential|upstream body|job[_ -]?id/i);
  });

  test('offers retry only for a transient failure', () => {
    const onRetry = jest.fn();
    const { container, rerender } = render(
      <ModelExecutionResultDrawer
        state={queryState({
          status: 'error',
          failure: modelExecutionResultFailureFixtures.upstreamUnavailable,
        })}
        onClose={jest.fn()}
        onRetry={onRetry}
      />
    );

    const retry = screen.getByTestId('model-execution-result-retry');
    fireEvent.click(retry);
    expect(onRetry).toHaveBeenCalledTimes(1);

    rerender(
      <ModelExecutionResultDrawer
        state={queryState({
          status: 'error',
          failure: modelExecutionResultFailureFixtures.notFound,
        })}
        onClose={jest.fn()}
        onRetry={onRetry}
      />
    );
    expect(container.querySelectorAll('[data-testid="model-execution-result-retry"]')).toHaveLength(
      0
    );
  });

  test.each([
    ['empty object', modelExecutionResultFixtures.emptyObject],
    ['empty array', modelExecutionResultFixtures.emptyArray],
  ])('shows an intentional empty state for an %s result', (_label, result) => {
    const { container } = render(
      <ModelExecutionResultDrawer
        state={queryState({ status: 'ready', result })}
        onClose={jest.fn()}
        onRetry={jest.fn()}
      />
    );

    expect(screen.getByTestId('model-execution-result-empty').getAttribute('role')).toBe('status');
    expect(renderedContent(container)).toContain('contains no fields');
  });
});

describe('an echo report opened from the work list or AI Predictions', () => {
  const NORMAL = 'PanEcho 1.3.3: normal, no measurement';
  const AI_ONLY = 'No significant abnormality detected (AI only)';
  const NOT_READ = 'the measured values of the study were not read';
  const normal = (storedReports as unknown as Record<string, unknown>)[NORMAL];
  const sr = {
    studyInstanceUID: selection.studyInstanceUID,
    modelName: 'echo-sr-measurements',
    studyServiceJobId: 'job-sr',
  };
  const echoResult = (modelName: string, modelVersion: string, result: unknown) => ({
    ...modelExecutionResultFixtures.available,
    modelName,
    modelVersion,
    result,
  });

  async function open(
    repository: Record<'loadLatestResults' | 'loadJobResult', jest.Mock>,
    result = echoResult('PanEcho', '1.3.3', normal)
  ) {
    const { modelName, modelVersion } = result;
    const state = queryState({
      status: 'ready',
      result,
      selection: { ...selection, modelName, modelVersion },
    });
    const view = render(
      <ModelExecutionResultDrawer
        state={state}
        onClose={jest.fn()}
        onRetry={jest.fn()}
        measuredValuesRepository={repository as never}
      />
    );
    // Never the report before its measured values.
    expect(view.queryByTestId('model-execution-result-loading')).toBeTruthy();
    expect(view.container.textContent).not.toContain(AI_ONLY);
    await waitFor(() => expect(view.queryByTestId('model-execution-result-loading')).toBeNull());
    return view.container.textContent;
  }
  const repository = (results: unknown[], stored: unknown = null) => ({
    loadLatestResults: jest.fn(async () => results),
    loadJobResult: jest.fn(async () => ({ result: stored })),
  });

  test('has the measured values of the study, read as in the viewer', async () => {
    const source = repository([sr], echoSrResultFixtures.severeGe);
    const text = await open(source);
    expect(source.loadLatestResults).toHaveBeenCalledWith(selection.studyInstanceUID);
    expect(source.loadJobResult).toHaveBeenCalledWith(sr);
    expect(text).toContain('4.31');
    expect(text).not.toContain('(AI only)');
    expect(text).not.toContain(NOT_READ);
  });

  test('says "(AI only)" when the study is known to have no measured values', async () => {
    expect(await open(repository([]))).toContain(AI_ONLY);
  });

  test.each([
    [
      'the results of the study',
      { ...repository([]), loadLatestResults: jest.fn(async () => Promise.reject(new Error('x'))) },
    ],
    [
      'the measured values',
      { ...repository([sr]), loadJobResult: jest.fn(async () => Promise.reject(new Error('x'))) },
    ],
    ['measured values that can be read', repository([sr], 'damaged')],
    ['the job of the measured values', repository([{ ...sr, studyServiceJobId: null }])],
  ])('reassures of nothing without %s', async (_name, source) => {
    const text = await open(source);
    expect(text).toContain(NOT_READ);
    expect(text).not.toContain('No significant abnormality');
  });

  test('shows them above an EchoPrime result, and asks for none for another model', async () => {
    const [prime] = Object.values(echoPrimeResultFixtures);
    const text = await open(
      repository([sr], echoSrResultFixtures.severeGe),
      echoResult('EchoPrime', '1.2.0', prime)
    );
    expect(text).toContain('4.31');

    const source = repository([sr]);
    render(
      <ModelExecutionResultDrawer
        state={queryState({ status: 'ready', result: modelExecutionResultFixtures.available })}
        onClose={jest.fn()}
        onRetry={jest.fn()}
        measuredValuesRepository={source as never}
      />
    );
    expect(source.loadLatestResults).not.toHaveBeenCalled();
  });

  describe('EchoPrime', () => {
    const prime = echoResult('EchoPrime', '1.2.0', echoPrimeResultFixtures.successfulV1);
    const REASSURING = /Normal left ventricular size|Not detected/;
    const damaged = {
      ...echoSrResultFixtures.severeGe,
      summary: { ...echoSrResultFixtures.severeGe.summary, avVmax: { value: 'bad', unit: 'm/s' } },
    };

    test('is complete for a study without measured values', async () => {
      const text = await open(repository([]), prime);
      expect(text).toContain('Normal left ventricular size');
      expect(text).toContain('Not detected');
      expect(text).not.toContain('Not assessed');
    });

    test.each([
      [
        'no list',
        { ...repository([]), loadLatestResults: jest.fn(() => Promise.reject(new Error())) },
      ],
      [
        'no values',
        { ...repository([sr]), loadJobResult: jest.fn(() => Promise.reject(new Error())) },
      ],
      ['unreadable values', repository([sr], 'damaged')],
    ])(
      'says that the measured values were not read, and reassures of nothing: %s',
      async (_name, source) => {
        const text = await open(source, prime);
        expect(text).toContain(`Not assessed: ${NOT_READ}`);
        expect(text).not.toMatch(REASSURING);
        // What it did find stays.
        expect(text).toContain('Moderate or severe mitral regurgitation');
      }
    );

    test('says that some measured values could not be read', async () => {
      const text = await open(repository([sr], damaged), prime);
      expect(text).toContain('Not assessed: some measured values could not be read');
      expect(text).toContain('Measured values (SR)');
      expect(text).not.toMatch(REASSURING);
    });

    test('another version does not show its stored text either', async () => {
      const text = await open(repository([sr], 'damaged'), { ...prime, modelVersion: '1.0.0' });
      expect(text).toContain(`Not assessed: ${NOT_READ}`);
      expect(text).not.toMatch(REASSURING);
    });
  });

  test.each([
    ['PanEcho', '1.3.3', {}],
    ['PanEcho', '1.3.3', []],
    ['EchoAlign', '0.1.13', {}],
    ['EchoPrime', '1.2.0', {}],
    ['EchoPrime', '1.2.0', []],
  ])(
    'an empty %s %s result is not assessed and keeps the measured values: %j',
    async (name, version, empty) => {
      const text = await open(
        repository([sr], echoSrResultFixtures.severeGe),
        echoResult(name, version, empty)
      );
      expect(text).toContain('Not assessed');
      expect(text).toContain('4.31');
    }
  );

  test('"Try again" reads measured values that could not be read again', async () => {
    const source = repository([sr], echoSrResultFixtures.severeGe);
    source.loadLatestResults.mockRejectedValueOnce(new Error('503'));
    expect(await open(source)).toContain(NOT_READ);
    fireEvent.click(screen.getByTestId('measured-values-retry'));
    await waitFor(() => expect(document.body.textContent).toContain('4.31'));
    expect(document.body.textContent).not.toContain(NOT_READ);
    expect(screen.queryByTestId('measured-values-retry')).toBeNull();
  });

  test('keeps the focus inside, so that Escape closes it, once a button that was used is gone', async () => {
    const source = repository([sr], echoSrResultFixtures.severeGe);
    source.loadLatestResults.mockRejectedValueOnce(new Error('503'));
    const onClose = jest.fn();
    const picked = { ...selection, modelName: 'PanEcho', modelVersion: '1.3.3' };
    const drawer = (state: Parameters<typeof queryState>[0]) => (
      <ModelExecutionResultDrawer
        state={queryState({ selection: picked, ...state })}
        onClose={onClose}
        onRetry={jest.fn()}
        measuredValuesRepository={source as never}
      />
    );
    const escape = () => {
      onClose.mockClear();
      expect(screen.getByRole('dialog').contains(document.activeElement)).toBe(true);
      fireEvent.keyDown(document.activeElement as Element, { key: 'Escape' });
      expect(onClose).toHaveBeenCalledTimes(1);
    };
    const press = (testId: string) => {
      const button = screen.getByTestId(testId);
      button.focus();
      fireEvent.click(button);
    };
    const failure = modelExecutionResultFailureFixtures.upstreamUnavailable;
    const view = render(drawer({ status: 'error', failure }));
    press('model-execution-result-retry');
    view.rerender(drawer({ status: 'loading' }));
    escape();
    view.rerender(drawer({ status: 'ready', result: echoResult('PanEcho', '1.3.3', normal) }));
    await waitFor(() => press('measured-values-retry'));
    expect(screen.queryByTestId('model-execution-result-loading')).toBeTruthy();
    escape();
    await waitFor(() => expect(document.body.textContent).toContain('4.31'));
    escape();
  });

  test('Escape and Tab reach it when the focus was lost to the page', () => {
    const onClose = jest.fn();
    const drawer = (state = queryState()) => (
      <ModelExecutionResultDrawer
        state={state}
        onClose={onClose}
        onRetry={jest.fn()}
      />
    );
    const view = render(drawer());
    const viewer = jest.fn();
    document.addEventListener('keydown', viewer);
    // As when the element with the focus, a notice for example, is removed.
    (document.activeElement as HTMLElement).blur();
    expect(document.activeElement).toBe(document.body);
    fireEvent.keyDown(document.body, { key: 'Tab' });
    expect(screen.getByRole('dialog').contains(document.activeElement)).toBe(true);
    (document.activeElement as HTMLElement).blur();
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(viewer).not.toHaveBeenCalled();
    view.unmount();
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(viewer).toHaveBeenCalledTimes(1);
    document.removeEventListener('keydown', viewer);
  });

  test('a click on its text keeps the focus inside', () => {
    render(
      <ModelExecutionResultDrawer
        state={queryState()}
        onClose={jest.fn()}
        onRetry={jest.fn()}
      />
    );
    // A browser focuses the nearest focusable ancestor of what is clicked.
    const text = screen.getByText('Loading model result…');
    const focusable = text.closest<HTMLElement>('[tabindex]');
    focusable?.focus();
    expect(document.activeElement).toBe(screen.getByRole('dialog'));
    // Shift+Tab from there does not leave it.
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(screen.getByTestId('model-execution-result-close'));
  });

  test('asks for the measured values once the result is there: not for one that failed or is refused', async () => {
    const source = repository([sr], echoSrResultFixtures.severeGe);
    const result = echoResult('PanEcho', '1.3.3', normal);
    const picked = { ...selection, modelName: 'PanEcho', modelVersion: '1.3.3' };
    const drawer = (state: Parameters<typeof queryState>[0]) => (
      <ModelExecutionResultDrawer
        state={queryState({ selection: picked, ...state })}
        onClose={jest.fn()}
        onRetry={jest.fn()}
        measuredValuesRepository={source as never}
      />
    );
    const view = render(drawer({ status: 'loading' }));
    view.rerender(drawer({ status: 'error' }));
    await waitFor(() => expect(source.loadLatestResults).not.toHaveBeenCalled());
    // The user tries again, and the result comes.
    view.rerender(drawer({ status: 'loading' }));
    view.rerender(drawer({ status: 'ready', result }));
    await waitFor(() => expect(view.container.textContent).toContain('4.31'));
    expect(source.loadLatestResults).toHaveBeenCalledTimes(1);
  });

  test('applies the limits of the sex of the patient, as the viewer does', async () => {
    const lvidd = { value: 5.5, unit: 'cm' };
    const values = {
      ...echoSrResultFixtures.normal,
      measurements: [
        {
          site: 'Left Ventricle',
          measurement: 'Left Ventricle Internal End Diastolic Dimension',
          ...lvidd,
        },
      ],
    };
    const textFor = async (sex: string | null) => {
      const source = { ...repository([sr], values), loadPatientSex: jest.fn(async () => sex) };
      const text = await open(source, echoResult('PanEcho', '1.3.3', normal));
      cleanup();
      return text;
    };
    expect(await textFor(null)).toContain('Sex not available');
    const female = await textFor('F');
    expect(female).not.toContain('Sex not available');
    expect(female).toContain('5.5 cm');
  });
});
