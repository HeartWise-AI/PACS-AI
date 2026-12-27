// The aortic stenosis screening of EchoAlign in the drawer and on the model's own report page. asBlockPage.json has the
// rows of the page for invented exams of every grade, called or not (__fixtures__/asBlockPage.py makes it).
import { readFileSync } from 'fs';
import { join } from 'path';
import { brotliDecompressSync } from 'zlib';
import React from 'react';
import { render } from '@testing-library/react';
import { buildEchoAlignReport, EchoAlignResult } from '../EchoAlignResult';
import { parseEchoAlignResultPayload } from '../echoAlignContract';
import type { EchoSrResultPayload } from '../echoSrContract';
import { conclusionLines } from './echoReport';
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

// Up to 0.1.12 the report is made from the outputs that are there; later, every output has all its fields.
describe('a stored grade never reads as a normal exam', () => {
  const EARLIER = ['0.1.0', '0.1.2', '0.1.10', '0.1.11', '0.1.12'];
  const CURRENT = ['0.1.13', '0.1.14'];
  const CHANCES: Record<string, number[]> = {
    normal: [1, 0, 0, 0],
    mild: [0.5, 0.4, 0.1, 0],
    moderate: [0.1, 0.4, 0.4, 0.1],
    severe: [0, 0, 0.1, 0.9],
  };
  const GRADES = Object.keys(CHANCES);
  const ejection_fraction = { type: 'regression', value: 60, unit: '%' };
  const gradeHead = (grade: string, hasChances = false) => ({
    type: 'ordinal',
    grade,
    ...(hasChances
      ? { probabilities: Object.fromEntries(GRADES.map((g, i) => [g, CHANCES[grade][i]])) }
      : {}),
  });
  /** The drawer with these predictions: its conclusion, and the grade of its stenosis screening. */
  function read(predictions: Record<string, unknown>, version: string, more = {}) {
    const block = show({ predictions, ...more }, version, 'en');
    const said = Array.from(
      document.querySelectorAll(
        '[data-testid="echo-report-no-abnormality"], [data-testid="echo-report-not-assessed"]'
      ),
      element => element.textContent
    ).join(' ');
    return { said, text: document.body.textContent ?? '', grade: gradeRow(block) };
  }
  const NORMAL = /No significant abnormality/;
  const matrix = (versions: string[]) =>
    versions.flatMap(version =>
      GRADES.flatMap(grade => [true, false].map(has => [version, grade, has] as const))
    );

  test.each(matrix(EARLIER))('%s, grade %s, with probabilities: %s', (version, grade, has) => {
    const allHeads = { ejection_fraction, aortic_stenosis_grade: gradeHead(grade, has) };
    const { said, text, grade: row } = read({ allHeads }, version);
    const isAbnormal = ['moderate', 'severe'].includes(grade);
    expect(row?.querySelector('dd')?.textContent?.toLowerCase()).toBe(
      grade === 'normal' ? 'none' : grade
    );
    expect(row?.getAttribute('data-flagged')).toBe(String(isAbnormal));
    if (isAbnormal) {
      expect(text).not.toMatch(NORMAL);
      expect(said).toMatch(/^Abnormal AI estimate\(s\) shown in the sections/);
    } else {
      expect(said).toMatch(NORMAL);
    }
  });

  test.each(matrix(CURRENT))('%s, grade %s, with probabilities: %s', (version, grade, has) => {
    const allHeads = { ejection_fraction, aortic_stenosis_grade: gradeHead(grade, has) };
    const { said, text } = read({ allHeads }, version);
    expect(text).not.toMatch(NORMAL);
    expect(said).toMatch(/^Not assessed/);
  });

  // Whole stored results, as each version writes them, and the same without the probabilities of the grade.
  test.each(cases.map(item => [item.file, item.grade, item.called, item.index] as const))(
    '%s: grade %s, called %s (%d), with and without probabilities',
    (file, grade, _called, index) => {
      const result = results.get(file)![index].result as { predictions: Record<string, unknown> };
      const allHeads = result.predictions.allHeads as Record<string, Record<string, unknown>>;
      const head = { ...allHeads.aortic_stenosis_grade, probabilities: undefined };
      const without = {
        ...result,
        predictions: {
          ...result.predictions,
          allHeads: { ...allHeads, aortic_stenosis_grade: head },
        },
      };
      for (const stored of [result, without]) {
        const { container, unmount } = render(
          <EchoAlignResult
            payload={parseEchoAlignResultPayload(JSON.parse(JSON.stringify(stored)))!}
            modelName="EchoAlign"
            modelVersion={VERSIONS.get(file)!}
            status="completed"
          />
        );
        if (stored === without || ['moderate', 'severe'].includes(grade)) {
          expect(container.textContent).not.toMatch(NORMAL);
        }
        unmount();
      }
    }
  );

  describe.each(EARLIER)('%s, a grade that is not among the outputs', version => {
    const text = (grade: string) =>
      `[Research use only] AS grade ${grade} (P severe 0.90, P moderate or severe 0.95); AV Vmax estimate 3.10 m/s; MG estimate 30 mmHg; LVEF 60%`;
    const summary = (aorticStenosis: Record<string, unknown>) => ({
      allHeads: { ejection_fraction },
      summary: { aorticStenosis },
    });

    test.each(['moderate', 'severe'])('%s', grade => {
      for (const { text: shown } of [
        read(summary({ grade }), version),
        read({ allHeads: { ejection_fraction } }, version, { diagnosis: text(grade) }),
        read({ keyHeads: { ejection_fraction, aortic_stenosis_grade: gradeHead(grade) } }, version),
      ]) {
        expect(shown).not.toMatch(NORMAL);
      }
    });

    test('the call of the released classifier', () => {
      expect(read(summary({ moderateOrSevereCalled: true }), version).text).not.toMatch(NORMAL);
    });

    test('a normal one changes nothing', () => {
      expect(read(summary({ grade: 'normal' }), version).said).toMatch(NORMAL);
    });
  });

  test.each(EARLIER)('%s, "not run" with a severe grade', version => {
    const allHeads = { ejection_fraction, aortic_stenosis_grade: gradeHead('severe') };
    const measured = {
      schema: 'echo-sr-measurements/1',
      summary: { tapse: { value: 2.2, unit: 'cm' } },
      measurements: [
        {
          site: 'Tricuspid Valve',
          measurement: 'Tricuspid Annular Plane Systolic Excursion (TAPSE)',
          value: 2.2,
          unit: 'cm',
        },
      ],
      asGrading: null,
    } as unknown as EchoSrResultPayload;
    const result = { predictions: { allHeads, skipReason: 'NO_VIDEO_CLIPS' } };
    const report = buildEchoAlignReport(
      parseEchoAlignResultPayload(result)!,
      measured,
      null,
      version
    );
    expect(report.noAbnormality).toBe(false);
    expect(conclusionLines(report).join(' ')).not.toMatch(NORMAL);
  });
});
