import React from 'react';
import { render } from '@testing-library/react';
import { parseEchoPrimeResultPayload } from './echoPrimeContract';
import { echoPrimeResultFixtures } from './echoPrimeFixtures';
import { EchoPrimeResult } from './EchoPrimeResult';

// The texts the viewer ships; a key it lacks falls back to the English default, as in the app.
let mockLanguage = 'en-US';
const mockMissing = new Set<string>();
jest.mock('react-i18next', () => {
  const texts = {
    'en-US': jest.requireActual('@pacs-ai/extension-core/src/locales/en-US/StudyList.json'),
    fr: jest.requireActual('@pacs-ai/extension-core/src/locales/fr/StudyList.json'),
  };
  return {
    useTranslation: () => ({
      i18n: { language: mockLanguage },
      t: (key: string, options: Record<string, unknown> = {}) => {
        if (!texts[mockLanguage][key]) {
          mockMissing.add(key);
        }
        return String(texts[mockLanguage][key] ?? options.defaultValue ?? key);
      },
    }),
  };
});
afterEach(() => {
  mockLanguage = 'en-US';
  mockMissing.clear();
});

// Rendered text plus every attribute value (what the serialized render tree exposed).
function renderedContent(container: HTMLElement): string {
  const attributeValues = Array.from(container.querySelectorAll('*')).flatMap(element =>
    Array.from(element.attributes, attribute => attribute.value)
  );
  return [container.textContent ?? '', ...attributeValues].join('\n');
}

describe('EchoPrimeResult', () => {
  const show = (diagnosis: string) => {
    const payload = parseEchoPrimeResultPayload(echoPrimeResultFixtures.successfulV1)!;
    const { container } = render(
      <EchoPrimeResult
        payload={{ ...payload, diagnosis }}
        modelName="EchoPrime"
        modelVersion="1.2.0"
        status="completed"
      />
    );
    return container.textContent ?? '';
  };
  const ENGLISH = 'Left Ventricle: The cavity size is normal.[SEP]';
  const NOTE = /Texte généré par le modèle, en anglais/g;

  test('is in French but for the text of the model, which is as written, under one note', () => {
    mockLanguage = 'fr';
    const text = show(ENGLISH);
    expect([...mockMissing]).toEqual([]);
    expect(text).toContain('Rapport généré');
    expect(text).toContain('Insuffisance mitrale modérée ou sévère');
    expect(text).toContain('Non détecté');
    expect(text).toContain("Fraction d'éjection du VG");
    expect(text).not.toMatch(/Generated|Detected|findings|Moderate|Pacemaker|Unavailable/);
    expect(text).toContain('The cavity size is normal.');
    expect(text.match(NOTE)).toHaveLength(1);
  });

  test('has no note for a text in French, nor in an English viewer', () => {
    expect(show(ENGLISH)).not.toMatch(NOTE);
    expect([...mockMissing]).toEqual([]);
    mockLanguage = 'fr';
    expect(show('Ventricule gauche : La cavité est normale.[SEP]')).not.toMatch(NOTE);
  });

  test.each(['successfulV1', 'partialV1'] as const)(
    'renders responsive structured output for the %s fixture',
    fixture => {
      const payload = parseEchoPrimeResultPayload(echoPrimeResultFixtures[fixture])!;
      const { container } = render(
        <EchoPrimeResult
          payload={payload}
          modelName="EchoPrime"
          modelVersion="1.2.0"
          status="completed"
        />
      );

      expect(container.querySelectorAll('[data-testid="echoprime-result"]')).toHaveLength(1);
      expect(container.querySelectorAll('dl').length).toBeGreaterThan(0);
      expect(renderedContent(container)).toContain('Completed');
    }
  );

  test('shows report sections, units, threshold classifications, and null-safe values', () => {
    const payload = parseEchoPrimeResultPayload(echoPrimeResultFixtures.successfulV1)!;
    const { container } = render(
      <EchoPrimeResult
        payload={payload}
        modelName="EchoPrime"
        modelVersion="1.2.0"
        status="completed"
      />
    );

    const rendered = renderedContent(container);
    expect(rendered).toContain('Left Ventricle');
    expect(rendered).toContain('59.0 %');
    expect(rendered).toContain('22.5 mmHg');
    expect(rendered).toContain('Detected');
    expect(rendered).toContain('Not detected');
  });

  test('renders unknown and nested partial fields without throwing', () => {
    const payload = parseEchoPrimeResultPayload(echoPrimeResultFixtures.partialV1)!;
    const { container } = render(
      <EchoPrimeResult
        payload={payload}
        modelName="EchoPrime"
        modelVersion="1.2.0"
        status="completed"
      />
    );

    const rendered = renderedContent(container);
    expect(rendered).toContain('Future echo metric');
    expect(rendered).toContain('44.0%');
    expect(rendered).toContain('Unknown nested value');
  });
});
