import React from 'react';
import { render } from '@testing-library/react';
import { modelExecutionResultFixtures } from '../executionResultFixtures';
import { cardioSyntaxResultFixtures } from './cardioSyntaxFixtures';
import { cathEfClipResultFixtures } from './cathEfClipFixtures';
import { cathEfResultFixtures } from './cathEfFixtures';
import { deepCoroClipResultFixtures } from './deepCoroClipFixtures';
import { deepCoroCtoResultFixtures } from './deepCoroCtoFixtures';
import { deepCoroMaceResultFixtures } from './deepCoroMaceFixtures';
import * as deepCoroSyntaxCard from './DeepCoroSyntaxCallResult';
import {
  deepCoroSyntaxResultFixtures,
  storedDeepCoroSyntaxV604,
  storedDeepCoroSyntaxV620,
} from './deepCoroSyntaxFixtures';
import { deepRVClipResultFixtures } from './deepRVClipFixtures';
import { deepRVResultFixtures } from './deepRVFixtures';
import { echoPrimeResultFixtures } from './echoPrimeFixtures';
import { panEchoResultFixtures } from './panEchoFixtures';
import type { EchoSrResultPayload } from './echoSrContract';
import * as echoReportView from './echoReport/EchoStructuredReportView';
import storedReports from './echoReport/__fixtures__/storedReports.json';
import { readableResultFixtures } from '../readableResultFixtures';
import { ModelResultRenderer, ModelResultRendererBoundary } from './ModelResultRenderer';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (_key: string, options: Record<string, unknown> = {}) => String(options.defaultValue ?? ''),
  }),
}));

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- stored JSON
type Json = Record<string, any>;

function ThrowingRenderer(): React.ReactElement {
  throw new Error('synthetic renderer failure');
}

// Rendered text plus every attribute value (what the serialized render tree exposed).
function renderedContent(container: HTMLElement): string {
  const attributeValues = Array.from(container.querySelectorAll('*')).flatMap(element =>
    Array.from(element.attributes, attribute => attribute.value)
  );
  return [container.textContent ?? '', ...attributeValues].join('\n');
}

describe('ModelResultRenderer', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  test('shows no text of a stored result with the flag of the model, also in its raw data', () => {
    const { container } = render(
      <ModelResultRenderer
        result={{
          ...modelExecutionResultFixtures.available,
          modelName: 'DeepCORO-JEPA',
          modelVersion: '2.2.12',
          result: {
            diagnosis: 'dist LAD mild ~20% (flagged by the model, to verify)',
            predictions: {
              lines: [{ fr: 'Cx moyenne légère ~20 % (signalée par le modèle, à vérifier)' }],
            },
          },
        }}
      />
    );
    expect(container.textContent).toContain('dist LAD mild ~20%');
    expect(container.textContent).toContain('Cx moyenne légère ~20 %');
    expect(renderedContent(container)).not.toMatch(/by the model|par le modèle/);
  });

  test.each(['16.18', '31.0'] as const)(
    'shows the card of the stored DeepCORO-SYNTAX 6.2.0 result of %s without the flag',
    score => {
      const result = storedDeepCoroSyntaxV620[score];
      expect(JSON.stringify(result)).toMatch(/by the model/);
      const { container } = render(
        <ModelResultRenderer
          result={{
            ...modelExecutionResultFixtures.available,
            modelName: 'DeepCORO-SYNTAX',
            modelVersion: '6.2.0',
            result,
          }}
        />
      );
      const limit = result.predictions.screening.call === 'high' ? 33 : 23;
      const call = container.querySelector('[data-testid="deepcoro-syntax-call"]');
      // The card: the class, as before.
      expect(call?.querySelector('p')?.textContent).toBe(`SYNTAX score ${limit} or more`);
      expect(call?.textContent).not.toMatch(/by the model|par le modèle|to verify/);
      // The raw data: what was stored, without the flag after the class and the category.
      const raw = container.querySelector('[data-testid="deepcoro-syntax-call-raw"]');
      expect(raw?.textContent).toContain(`SYNTAX score ${limit} or more. Estimated score: `);
      expect(raw?.textContent).toContain(`Score SYNTAX de ${limit} ou plus. Score estimé : `);
      expect(raw?.textContent).toContain(
        result.predictions.syntax.band.replace(', flagged by the model, to verify', '')
      );
      expect(renderedContent(container)).not.toMatch(
        /by the model|par le modèle|to verify|à vérifier/
      );
    }
  );

  test('renders a valid CardioSyntax payload with the custom component', () => {
    const { container } = render(
      <ModelResultRenderer
        result={{
          ...modelExecutionResultFixtures.available,
          result: cardioSyntaxResultFixtures.validV1,
        }}
      />
    );

    expect(container.querySelectorAll('[data-testid="cardiosyntax-result"]')).toHaveLength(1);
  });

  test.each([
    ['6.2.0', storedDeepCoroSyntaxV620['20.0'], 'intermediate_or_higher'],
    ['6.2.1', storedDeepCoroSyntaxV620['31.0'], 'high'],
    ['6.0.4', storedDeepCoroSyntaxV604(22.9, 'Low (1-22)', 1), 'intermediate_or_higher'],
  ])('leads with the class of a DeepCORO-SYNTAX %s result', (modelVersion, result, call) => {
    const { getByTestId, queryByTestId } = render(
      <ModelResultRenderer
        result={{
          ...modelExecutionResultFixtures.available,
          modelName: 'DeepCORO-SYNTAX',
          modelVersion,
          result,
        }}
      />
    );

    expect(getByTestId('deepcoro-syntax-call').getAttribute('data-call')).toBe(call);
    expect(queryByTestId('readable-model-result')).toBeNull();
  });

  test('renders a valid CathEF payload with the custom component', () => {
    const { container } = render(
      <ModelResultRenderer
        result={{
          ...modelExecutionResultFixtures.available,
          modelName: 'CathEF',
          modelVersion: '1.6.0',
          result: cathEfResultFixtures.withLvefV1,
        }}
      />
    );

    expect(container.querySelectorAll('[data-testid="cathef-result"]')).toHaveLength(1);
    expect(
      container.querySelectorAll('[data-testid="generic-model-result-collection"]')
    ).toHaveLength(0);
  });

  test('renders a valid CathEF-CLIP payload with the custom component', () => {
    const { container } = render(
      <ModelResultRenderer
        result={{
          ...modelExecutionResultFixtures.available,
          modelName: 'CathEF-CLIP',
          modelVersion: '1.0.0',
          result: cathEfClipResultFixtures.reducedV1,
        }}
      />
    );

    expect(container.querySelectorAll('[data-testid="cathef-clip-result"]')).toHaveLength(1);
    expect(
      container.querySelectorAll('[data-testid="generic-model-result-collection"]')
    ).toHaveLength(0);
  });

  test('renders a valid DeepCORO-CLIP payload with the custom component', () => {
    const { container } = render(
      <ModelResultRenderer
        result={{
          ...modelExecutionResultFixtures.available,
          modelName: 'DeepCORO-CLIP',
          modelVersion: '1.0.0',
          result: deepCoroClipResultFixtures.validV1,
        }}
      />
    );

    expect(container.querySelectorAll('[data-testid="deepcoro-clip-result"]')).toHaveLength(1);
    expect(
      container.querySelectorAll('[data-testid="generic-model-result-collection"]')
    ).toHaveLength(0);
  });

  test('renders a valid DeepRV payload with the custom component', () => {
    const { container } = render(
      <ModelResultRenderer
        result={{
          ...modelExecutionResultFixtures.available,
          modelName: 'DeepRV',
          modelVersion: '1.0.0',
          result: deepRVResultFixtures.validV1,
        }}
      />
    );

    expect(container.querySelectorAll('[data-testid="deeprv-result"]')).toHaveLength(1);
    expect(
      container.querySelectorAll('[data-testid="generic-model-result-collection"]')
    ).toHaveLength(0);
  });

  test('renders a valid DeepRV-CLIP payload with the custom component', () => {
    const { container } = render(
      <ModelResultRenderer
        result={{
          ...modelExecutionResultFixtures.available,
          modelName: 'DeepRV-CLIP',
          modelVersion: '1.0.0',
          result: deepRVClipResultFixtures.validV1,
        }}
      />
    );

    expect(container.querySelectorAll('[data-testid="deeprv-clip-result"]')).toHaveLength(1);
    expect(
      container.querySelectorAll('[data-testid="generic-model-result-collection"]')
    ).toHaveLength(0);
  });

  test('renders a valid DeepCORO-MACE payload with the custom component', () => {
    const { container } = render(
      <ModelResultRenderer
        result={{
          ...modelExecutionResultFixtures.available,
          modelName: 'DeepCORO-MACE',
          modelVersion: '1.0.0',
          result: deepCoroMaceResultFixtures.validV1,
        }}
      />
    );

    expect(container.querySelectorAll('[data-testid="deepcoro-mace-result"]')).toHaveLength(1);
    expect(
      container.querySelectorAll('[data-testid="generic-model-result-collection"]')
    ).toHaveLength(0);
  });

  test('renders a valid DeepCORO-CTO payload with the custom component', () => {
    const { container } = render(
      <ModelResultRenderer
        result={{
          ...modelExecutionResultFixtures.available,
          modelName: 'DeepCORO-CTO',
          modelVersion: '2.0.0',
          result: deepCoroCtoResultFixtures.validV2,
        }}
      />
    );
    expect(container.querySelectorAll('[data-testid="deepcoro-cto-result"]')).toHaveLength(1);
    expect(
      container.querySelectorAll('[data-testid="generic-model-result-collection"]')
    ).toHaveLength(0);
  });

  test('shows no stored category when the DeepCORO-SYNTAX card itself fails', () => {
    const consoleError = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const original = deepCoroSyntaxCard.DeepCoroSyntaxCallResult;
    const card = jest
      .spyOn(deepCoroSyntaxCard, 'DeepCoroSyntaxCallResult')
      .mockImplementation(props => {
        if (props.reading.kind === 'earlier') {
          throw new Error('synthetic');
        }
        return original(props);
      });
    const { container, getByTestId } = render(
      <ModelResultRenderer
        result={{
          ...modelExecutionResultFixtures.available,
          modelName: 'DeepCORO-SYNTAX',
          modelVersion: '6.0.6',
          result: storedDeepCoroSyntaxV604(22.9, 'Low (1-22)', 1),
        }}
      />
    );
    expect(getByTestId('deepcoro-syntax-call').getAttribute('data-call')).toBe('unreadable');
    container.querySelectorAll('details').forEach(item => item.remove());
    expect(container.textContent).not.toMatch(/22[.,]9|[Ll]ow|faible/);
    card.mockRestore();
    consoleError.mockRestore();
  });

  // 33.0 Intermediate: the model takes the band before it rounds the score.
  test.each([
    [0.2, 'Zero', 0, 'In the zero category.', 'Dans la catégorie zéro.'],
    [12, 'Low (1-22)', 1, 'In the low category.', 'Dans la catégorie faible.'],
    [
      33,
      'Intermediate (23-32)',
      2,
      'In the intermediate category.',
      'Dans la catégorie intermédiaire.',
    ],
    [40, 'High (>=33)', 3, 'In the high category.', 'Dans la catégorie élevée.'],
  ])(
    'says the category of a stored DeepCORO-SYNTAX %s %s, not the threshold',
    (value, band, bandIndex, en, fr) => {
      const stored = storedDeepCoroSyntaxV604(value, band, bandIndex);
      const { getByTestId } = render(
        <ModelResultRenderer
          result={{
            ...modelExecutionResultFixtures.available,
            modelName: 'DeepCORO-SYNTAX',
            modelVersion: '6.0.4',
            result: stored,
          }}
        />
      );

      const shown = getByTestId('readable-model-result').textContent ?? '';
      expect(shown).toContain(`(${band}). ${en} `);
      expect(shown).toContain(`(${band}). ${fr} `);
      expect(shown).not.toMatch(/operating threshold|seuil|<.?strong>/);
      // The raw data is the stored result.
      expect(getByTestId('readable-model-result-raw').textContent).toContain('operating threshold');
    }
  );

  test('keeps the long text and the tags of another model without a renderer as before', () => {
    const long = `Synthetic ECG diagnosis ${'x'.repeat(426)}`;
    const { getByTestId } = render(
      <ModelResultRenderer
        result={{
          ...modelExecutionResultFixtures.available,
          modelName: 'DeepECG-CLIP-DINOv3',
          modelVersion: '1.4.0',
          result: { diagnosis: long, modelRecommendations: { en: '<strong>Short.</strong>' } },
        }}
      />
    );

    expect(long).toHaveLength(450);
    const shown = getByTestId('readable-model-result').textContent ?? '';
    expect(shown).not.toContain('Synthetic ECG diagnosis');
    expect(shown).toContain('<strong>Short.</strong>');
    expect(getByTestId('readable-model-result-raw').textContent).toContain(long);
  });

  test('renders a valid DeepCORO-SYNTAX payload with the custom component', () => {
    const { container } = render(
      <ModelResultRenderer
        result={{
          ...modelExecutionResultFixtures.available,
          modelName: 'DeepCORO-SYNTAX',
          modelVersion: '5.0.0',
          result: deepCoroSyntaxResultFixtures.validV5,
        }}
      />
    );
    expect(container.querySelectorAll('[data-testid="deepcoro-syntax-result"]')).toHaveLength(1);
    expect(
      container.querySelectorAll('[data-testid="generic-model-result-collection"]')
    ).toHaveLength(0);
  });

  test.each([
    ['PanEcho', '1.0.0', panEchoResultFixtures.successfulV1, 'panecho-result'],
    ['EchoPrime', '1.2.0', echoPrimeResultFixtures.successfulV1, 'echoprime-result'],
  ])(
    'renders a valid %s payload with its custom component',
    (modelName, modelVersion, payload, id) => {
      const { container } = render(
        <ModelResultRenderer
          result={{
            ...modelExecutionResultFixtures.available,
            modelName,
            modelVersion,
            result: payload,
          }}
        />
      );

      expect(container.querySelectorAll(`[data-testid="${id}"]`)).toHaveLength(1);
    }
  );

  test.each([['EchoPrime', '1.2.0', 'malformed scalar payload']])(
    'shows raw troubleshooting access for unsupported %s output',
    (modelName, modelVersion, payload) => {
      const { container } = render(
        <ModelResultRenderer
          result={{
            ...modelExecutionResultFixtures.available,
            modelName,
            modelVersion,
            result: payload,
          }}
        />
      );

      expect(container.querySelectorAll('[data-testid="unsupported-model-result"]')).toHaveLength(
        1
      );
      expect(
        container.querySelectorAll('[data-testid="unsupported-model-result-raw"]')
      ).toHaveLength(1);
      expect(renderedContent(container)).toContain('View raw result');
    }
  );

  test('renders a flat result of a model without a template as a readable table', () => {
    const { container } = render(
      <ModelResultRenderer
        result={{
          ...modelExecutionResultFixtures.available,
          modelName: 'Synthetic model',
          modelVersion: '0.1.0',
          result: readableResultFixtures.serialisedDiagnosis,
        }}
      />
    );

    expect(container.querySelectorAll('[data-testid="readable-model-result"]')).toHaveLength(1);
    expect(container.querySelectorAll('[data-testid="readable-model-result-raw"]')).toHaveLength(1);
  });

  describe('PanEcho and EchoAlign results without a report to show', () => {
    const [pan, align] = ['PanEcho 1.3.3', 'EchoAlign 0.1.13'].map(
      name => (storedReports as Json)[`${name}: normal, no measurement`]
    );
    const abnormal = (storedReports as Json)['PanEcho 1.3.3: abnormal exam'];
    const UNKNOWN = 'Not assessed: this version is not known to the viewer';
    const FAILED = 'Not assessed: this report could not interpret any result';
    const measured = {
      schema: 'echo-sr-measurements/1',
      summary: { tapse: { value: 1.1, unit: 'cm' } },
      asGrading: null,
      measurements: [
        {
          site: 'Tricuspid Valve',
          measurement: 'Tricuspid Annular Plane Systolic Excursion (TAPSE)',
          value: 1.1,
          unit: 'cm',
        },
      ],
    } as unknown as EchoSrResultPayload;
    const show = (modelName: string, modelVersion: string | null, result: unknown, sr?: boolean) =>
      render(
        <ModelResultRenderer
          result={{ ...modelExecutionResultFixtures.available, modelName, modelVersion, result }}
          measured={sr ? measured : null}
        />
      ).container;

    test.each([
      ['PanEcho', '2.0.0', pan, UNKNOWN],
      ['PanEcho', '1.0.3', readableResultFixtures.serialisedDiagnosis, UNKNOWN],
      ['PanEcho', null, pan, UNKNOWN],
      ['EchoAlign', '0.2.0', align, UNKNOWN],
      ['EchoAlign (research use only)', '0.2.0', align, UNKNOWN],
      ['PanEcho', '1.3.3', { ...pan, predictions: null }, FAILED],
      ['PanEcho', '1.1.0', { ...pan, predictions: null }, FAILED],
      ['PanEcho', '1.3.3', 'Normal echocardiogram', FAILED],
      ['EchoAlign', '0.1.13', { ...align, predictions: { allHeads: 'corrupt' } }, FAILED],
      ['EchoAlign', '0.1.10', { diagnosis: 'AS grade normal' }, FAILED],
    ])('%s %s: no class and no number of the AI', (modelName, version, result, said) => {
      const container = show(modelName, version, result);
      expect(renderedContent(container)).toContain(said);
      expect(renderedContent(container)).not.toMatch(/\bnormal\b|61\.0|62 ?%|no significant/i);
      const rows = '[data-testid="readable-model-result"], [data-testid="echo-report-ai-row"]';
      expect(container.querySelectorAll(rows)).toHaveLength(0);
    });

    test('the measured values of the study are still shown', () => {
      for (const version of ['2.0.0', '1.3.3']) {
        const container = show('PanEcho', version, { ...pan, predictions: null }, true);
        expect(renderedContent(container)).toContain('(measured: TAPSE 1.1 cm)');
      }
    });

    test('a template that fails: neither its classes nor the stored text', () => {
      jest.spyOn(console, 'error').mockImplementation(() => undefined);
      jest.spyOn(echoReportView, 'EchoStructuredReportView').mockImplementation(() => {
        throw new Error('synthetic renderer failure');
      });
      for (const [name, version, result] of [
        ['PanEcho', '1.3.3', pan],
        ['EchoAlign', '0.1.13', align],
        ['PanEcho', '2.0.0', pan],
      ] as const) {
        const container = show(name, version, result);
        expect(container.querySelector('[role="alert"]')?.textContent).toContain('Not assessed');
        expect(renderedContent(container)).not.toMatch(/\bnormal\b|no significant/i);
      }
    });

    test('what a damaged result flags is listed, not that of an unknown version', () => {
      const damaged = { ...abnormal, diagnosis: 7 };
      expect(renderedContent(show('PanEcho', '1.3.3', damaged))).toContain(
        'Moderately reduced LVEF'
      );
      expect(renderedContent(show('PanEcho', '2.0.0', damaged))).not.toContain(
        'Moderately reduced LVEF'
      );
    });
  });

  test('keeps the alert for an unsupported result that cannot be tabulated', () => {
    const { container } = render(
      <ModelResultRenderer
        result={{
          ...modelExecutionResultFixtures.available,
          modelName: 'EchoPrime',
          modelVersion: '0.0.1',
          result: { predictions: { 'LV size': [0.9, 0.1] } },
        }}
      />
    );

    expect(container.querySelectorAll('[role="alert"]')).toHaveLength(1);
    expect(container.querySelectorAll('[data-testid="readable-model-result"]')).toHaveLength(0);
    expect(container.querySelectorAll('[data-testid="unsupported-model-result-raw"]')).toHaveLength(
      1
    );
  });

  test('renders unsupported and malformed payload content as generic text', () => {
    const payload = {
      diagnosis: '<img src=x onerror=alert(1)>',
      predictions: {},
    };

    const { container } = render(
      <ModelResultRenderer
        result={{ ...modelExecutionResultFixtures.available, result: payload }}
      />
    );

    const rendered = renderedContent(container);
    expect(container.querySelectorAll('[data-testid="cardiosyntax-result"]')).toHaveLength(0);
    expect(rendered).toContain('<img src=x onerror=alert(1)>');
    expect(container.querySelectorAll('img')).toHaveLength(0);
  });

  test('replaces a crashing custom renderer with the generic fallback', () => {
    jest.spyOn(console, 'error').mockImplementation(() => undefined);

    const { container } = render(
      <ModelResultRendererBoundary
        fallback={<p data-testid="safe-generic-fallback">Safe fallback</p>}
        resetKey="execution-1"
      >
        <ThrowingRenderer />
      </ModelResultRendererBoundary>
    );

    expect(container.querySelectorAll('[data-testid="safe-generic-fallback"]')).toHaveLength(1);
  });

  test('resets a prior renderer failure when a different execution is selected', () => {
    jest.spyOn(console, 'error').mockImplementation(() => undefined);

    const { container, rerender } = render(
      <ModelResultRendererBoundary
        fallback={<p data-testid="safe-generic-fallback">Safe fallback</p>}
        resetKey="execution-1"
      >
        <ThrowingRenderer />
      </ModelResultRendererBoundary>
    );

    rerender(
      <ModelResultRendererBoundary
        fallback={<p data-testid="safe-generic-fallback">Safe fallback</p>}
        resetKey="execution-2"
      >
        <p data-testid="next-renderer">Next renderer</p>
      </ModelResultRendererBoundary>
    );

    expect(container.querySelectorAll('[data-testid="safe-generic-fallback"]')).toHaveLength(0);
    expect(container.querySelectorAll('[data-testid="next-renderer"]')).toHaveLength(1);
  });
});
