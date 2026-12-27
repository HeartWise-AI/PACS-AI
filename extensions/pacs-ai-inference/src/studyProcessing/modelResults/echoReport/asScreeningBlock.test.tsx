// The aortic stenosis screening of EchoAlign in the drawer and on the model's own report page. asBlockPage.json has the
// rows of the page for invented exams of every grade, called or not (__fixtures__/asBlockPage.py makes it).
import { readFileSync } from 'fs';
import { join } from 'path';
import { brotliDecompressSync } from 'zlib';
import React from 'react';
import { render } from '@testing-library/react';
import { EchoAlignResult } from '../EchoAlignResult';
import { parseEchoAlignResultPayload } from '../echoAlignContract';
import pageCases from './__fixtures__/asBlockPage.json';

let mockLanguage = 'en-US';
jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options: Record<string, unknown> = {}) =>
      String(
        jest.requireActual(`@pacs-ai/extension-core/src/locales/${mockLanguage}/StudyList.json`)[
          key
        ] ??
          options.defaultValue ??
          key
      ),
    i18n: { language: mockLanguage },
  }),
}));

type Rows = string[][];
interface PageCase {
  file: string;
  index: number;
  grade: string;
  called: boolean;
  en: Rows;
  fr: Rows;
}
const cases = pageCases as PageCase[];
const VERSIONS = new Map([
  ['olderResults', '0.1.12'],
  ['engineResults12', '0.1.13'],
  ['engineResults13', '0.1.14'],
]);
const results = new Map(
  Array.from(VERSIONS.keys(), file => [
    file,
    JSON.parse(
      brotliDecompressSync(
        readFileSync(join(__dirname, '__fixtures__', `${file}.json.br`))
      ).toString()
    ) as { result: unknown }[],
  ])
);

function show(result: unknown, modelVersion: string, lang: 'en' | 'fr') {
  mockLanguage = lang === 'fr' ? 'fr' : 'en-US';
  return render(
    <EchoAlignResult
      payload={parseEchoAlignResultPayload(result)!}
      modelName="EchoAlign"
      modelVersion={modelVersion}
      status="completed"
    />
  ).container.querySelector('[data-testid="echo-report-as-screening"]');
}
/** Label and value of each row, without the sentence under the velocity. */
const rowsOf = (block: Element | null): Rows =>
  Array.from(block?.querySelectorAll('dl > div') ?? []).map(row =>
    ['dt', 'dd'].map(tag => row.querySelector(tag)?.textContent ?? '')
  );
const gradeRow = (block: Element | null) =>
  block?.querySelector('[data-testid="echo-report-as-ai-grade"]');

test('the page cases have every grade, called and not called', () => {
  for (const file of ['engineResults12', 'engineResults13']) {
    const kinds = cases.filter(item => item.file === file).map(c => `${c.grade} ${c.called}`);
    expect(new Set(kinds).size).toBe(8);
  }
});

describe.each(['en', 'fr'] as const)('the rows of the report page (%s)', lang => {
  test.each(cases.map(item => [item.file, item.grade, item.called, item.index, item] as const))(
    '%s: grade %s, called %s (%d)',
    (file, grade, _called, index, item) => {
      const block = show(results.get(file)![index].result, VERSIONS.get(file)!, lang);
      expect(rowsOf(block)).toEqual(item[lang]);
      // Shown for every grade, highlighted as before: a moderate or severe one only, and in a result
      // up to 0.1.12 only when the conclusion has no finding (this one has).
      const isHighlighted = file !== 'olderResults' && ['moderate', 'severe'].includes(grade);
      expect(gradeRow(block)?.getAttribute('data-flagged')).toBe(String(isHighlighted));
    }
  );
});

describe('an earlier result that lacks a field', () => {
  const vmax = { type: 'regression', value: 1.2, unit: 'm/s' };
  const classifier = { type: 'classification', probability: 0.02, threshold: 0.0177 };
  const shown = (heads: Record<string, unknown>, lang: 'en' | 'fr' = 'en') =>
    rowsOf(
      show(
        { predictions: { allHeads: { transaortic_peak_velocity: vmax, ...heads } } },
        '0.1.2',
        lang
      )
    );
  const [EN, FR] = [
    'P(moderate or severe AS), released classifier',
    'P(SA modérée ou sévère), classificateur publié',
  ];

  test('no call: neither flagged nor "not flagged"', () => {
    const heads = { aortic_stenosis_classification: classifier };
    expect(shown(heads)).toContainEqual([EN, '2 % (threshold 2 %)']);
    expect(shown(heads, 'fr')).toContainEqual([FR, '2 % (seuil 2 %)']);
  });

  test('no threshold: the call alone', () => {
    const heads = {
      aortic_stenosis_classification: { ...classifier, called: true, threshold: undefined },
    };
    expect(shown(heads)).toContainEqual([EN, '2 % (Flagged)']);
    expect(shown(heads, 'fr')).toContainEqual([FR, '2 % (Signalé)']);
  });

  test('no grade and no classifier: no such rows', () => {
    expect(shown({}).map(([label]) => label)).toEqual([
      'P(severe AS)',
      'P(any AS)',
      'AV peak velocity (AI estimate)',
    ]);
  });
});
