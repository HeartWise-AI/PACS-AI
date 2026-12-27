// Results of PanEcho 1.3.3 / EchoAlign 0.1.13. __fixtures__/storedReports.json holds what echo_report.py (thresholds
// 2026-12-25.11 and .12) stores for invented outputs and invented measurements (no patient).
import { readFileSync } from 'fs';
import { join } from 'path';
import { brotliDecompressSync } from 'zlib';
import React from 'react';
import { render } from '@testing-library/react';
import { EchoAlignResult } from '../EchoAlignResult';
import { PanEchoResult } from '../PanEchoResult';
import {
  ECHO_SR_NOT_READ,
  parseEchoSrResultPayload,
  type EchoSrNotRead,
  type EchoSrResultPayload,
} from '../echoSrContract';
import { panEchoResultFixtures } from '../panEchoFixtures';
import { resolveModelResultRenderer } from '../modelResultRendererRegistry';
import { buildCurrentReport, reassures } from './currentReport';
import { ECHO_REPORT_CONFIG, aiFindings, conclusionLines, incompleteLine } from './echoReport';
import { fourDigits } from './readResult';
import fixtures from './__fixtures__/storedReports.json';
import shapes from './__fixtures__/engineShapes.json';
import shapes12 from './__fixtures__/engineShapes12.json';
import fourDigitCases from './__fixtures__/fourDigitCases.json';

let mockLanguage = 'en-US';
jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options: Record<string, unknown> = {}) =>
      String(
        (mockLanguage === 'fr'
          ? jest.requireActual('@pacs-ai/extension-core/src/locales/fr/StudyList.json')[key]
          : null) ??
          options.defaultValue ??
          ''
      ).replace(/\{\{(\w+)\}\}/g, (_m, name) => String(options[name] ?? '')),
    i18n: { language: mockLanguage },
  }),
}));

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- stored JSON
type Json = Record<string, any>;
type Texts = { en: string; fr: string };
const stored = fixtures as unknown as Record<string, Json>;
const strings = ECHO_REPORT_CONFIG.strings as Record<string, Texts>;
const names = Object.keys(stored).filter(name =>
  /^(PanEcho 1\.3\.3|EchoAlign 0\.1\.13):/.test(name)
);

const PAN_NORMAL = 'PanEcho 1.3.3: normal, no measurement';
const PAN_MILD = 'PanEcho 1.3.3: mild finding, worse class named';
const PAN_HIGHLIGHTED = 'PanEcho 1.3.3: highlighted, no finding';
const ALIGN_NORMAL = 'EchoAlign 0.1.13: normal, no measurement';
const ALIGN_FINDING = 'EchoAlign 0.1.13: AI finding, no measurement';
const TOO_LARGE = 'EchoAlign 0.1.13: study too large, no measurement';

const PAN_IMPOSSIBLE = 'PanEcho 1.3.3: impossible value';
const PAN_MEASURED_FINDING = 'PanEcho 1.3.3: measured finding';
const STENOSIS_GRADE = 'EchoAlign 0.1.13: stenosis grade without a call';

const both = (texts: Texts) => [[texts.en], [texts.fr]];
const withText = (text: Texts, name: string, value: Texts): Texts => ({
  en: text.en.replace(name, value.en),
  fr: text.fr.replace(name, value.fr),
});

function show(
  name: string,
  result: Json = stored[name],
  measured: EchoSrResultPayload | EchoSrNotRead | null = null,
  language = 'en-US',
  patientSex: string | null = null
) {
  mockLanguage = language;
  const [modelName, modelVersion] = name.split(':')[0].split(' ');
  const resolved = resolveModelResultRenderer({ modelName, modelVersion, result });
  const shared = { modelName, modelVersion, status: 'completed', measured, patientSex } as const;
  if (resolved.kind === 'panecho') {
    return render(
      <PanEchoResult
        payload={resolved.payload}
        {...shared}
      />
    ).container;
  }
  if (resolved.kind === 'echoalign') {
    return render(
      <EchoAlignResult
        payload={resolved.payload}
        {...shared}
      />
    ).container;
  }
  return null;
}

const textsOf = (container: HTMLElement | null, ids: string[]) =>
  Array.from(
    container?.querySelectorAll(ids.map(id => `[data-testid="echo-report-${id}"]`).join()) ?? []
  ).map(element => element.textContent);
const CONCLUSION = [
  'no-abnormality',
  'not-assessed',
  'sex-finding',
  'conclusion-item',
  'ai-flagged-item',
  'incomplete',
];
const lines = (
  name: string,
  result: Json = stored[name],
  measured: EchoSrResultPayload | EchoSrNotRead | null = null,
  patientSex: string | null = null
) =>
  ['en-US', 'fr'].map(language =>
    textsOf(show(name, result, measured, language, patientSex), CONCLUSION)
  );
const changed = (name: string, change: (result: Json) => void): Json => {
  const copy = JSON.parse(JSON.stringify(stored[name]));
  change(copy);
  return copy;
};
const rowOf = (container: HTMLElement | null, label: string) =>
  Array.from(container?.querySelectorAll('[data-testid="echo-report-ai-row"]') ?? []).find(
    row => row.querySelector('dt')?.textContent === label
  );

const sr = (summary: Json, measurements: Json[]) =>
  parseEchoSrResultPayload({
    schema: 'echo-sr-measurements/1',
    summary,
    measurements,
    asGrading: null,
  });
const tapse = (value: unknown) =>
  sr({ tapse: { value, unit: 'cm' } }, [
    {
      site: 'Tricuspid Valve',
      measurement: 'Tricuspid Annular Plane Systolic Excursion (TAPSE)',
      value,
      unit: 'cm',
    },
  ]);

describe('a report is shown as the model stored it', () => {
  test.each(names)('%s', name => {
    const report = stored[name].structuredReport;
    const { conclusion, noAbnormalityText: silent, incompleteText: missing } = report;
    // The methods of the SR are in English in the report.
    const shownAs = (text: string, lang: string) =>
      lang === 'fr'
        ? text.replace('Method of Disks, Biplane', 'méthode des disques, biplan')
        : text;
    (['en', 'fr'] as const).forEach((lang, at) => {
      const container = show(name, stored[name], null, ['en-US', 'fr'][at]);
      expect(textsOf(container, ['conclusion-item'])).toEqual(
        conclusion.map((item: Json) => shownAs(item.line[lang], lang))
      );
      expect(textsOf(container, ['no-abnormality'])).toEqual(silent ? [silent[lang]] : []);
      if (missing && conclusion.length) {
        expect(textsOf(container, ['incomplete'])).toEqual([missing[lang]]);
      }
      expect(textsOf(container, ['not-assessed', 'stored-unreadable'])).toEqual([]);
      const flagged = report.sections.flatMap((section: Json) =>
        section.ai.map((r: Json) => r.flagged)
      );
      const shown = Array.from(
        container!.querySelectorAll('[data-testid="echo-report-ai-row"]')
      ).map(row => row.getAttribute('data-flagged') === 'true');
      expect(shown).toEqual(flagged);
      expect(container!.textContent).not.toMatch(/\bnull\b|undefined|NaN|\[object/);
      expect(reassures(container!.textContent)).toBe(reassures(silent?.[lang] ?? ''));
    });
  });
});

describe('what the rows say', () => {
  const narrow = ECHO_REPORT_CONFIG.aiHighlights.notAnEstimate.outputs.EchoAlign.rvsp as Texts;

  test('an EchoAlign output that is no measurement: no band, no highlight, and why', () => {
    const name = 'EchoAlign 0.1.13: high pressure and velocity, no measurement';
    (['en', 'fr'] as const).forEach((lang, at) => {
      const container = show(name, stored[name], null, ['en-US', 'fr'][at]);
      const rows = Array.from(
        container!.querySelectorAll('[data-testid="echo-report-ai-row"]')
      ).filter(row => row.textContent?.includes(narrow[lang]));
      expect(rows).toHaveLength(3);
      rows.forEach(row => {
        expect(row.getAttribute('data-flagged')).toBe('false');
        expect(row.textContent).not.toContain('±');
      });
      expect(textsOf(container, ['as-vmax-detail'])).toEqual([narrow[lang]]);
      expect(textsOf(container, ['as-vmax'])[0]).not.toContain('±');
    });
  });

  test('a size without an index: the class and its limit, no highlight, and still a normal exam', () => {
    const name = 'PanEcho 1.3.3: size not indexed, no finding';
    const row = stored[name].structuredReport.sections
      .flatMap((section: Json) => section.ai)
      .find((item: Json) => item.key === 'LV end-diastolic volume');
    expect(row.detail.en).toMatch(/^PanEcho class: .* \(cut-off not indexed to body size\)$/);
    expect(row.detail.fr).toMatch(
      /^classe de PanEcho : .* \(seuil non indexé à la taille corporelle\)$/
    );
    for (const [lang, language] of [
      ['en', 'en-US'],
      ['fr', 'fr'],
    ]) {
      const shown = rowOf(show(name, stored[name], null, language), row.label[lang]);
      expect(shown?.textContent).toContain(row.detail[lang]);
      expect(shown?.getAttribute('data-flagged')).toBe('false');
    }
    expect(lines(name)).toEqual(both(strings.noAbnormalityAiOnly));
  });

  test('highlighted rows without a line: the conclusion points to them', () => {
    expect(lines(PAN_HIGHLIGHTED)).toEqual(both(strings.abnormalNotRetained));
    const container = show(PAN_HIGHLIGHTED);
    expect(container!.querySelectorAll('[data-flagged="true"]').length).toBeGreaterThan(0);
  });

  test('a doubtful normal class keeps its class, in French the one of the dictionary', () => {
    const name = 'PanEcho 1.3.3: normal class less likely than the others';
    const row = stored[name].structuredReport.sections
      .flatMap((section: Json) => section.ai)
      .find((item: Json) => item.key === 'LV systolic function');
    const fr = rowOf(show(name, stored[name], null, 'fr'), row.label.fr);
    expect(row.displayFr).toBe('Normal / Hyperdynamique');
    expect(fr?.textContent).toContain('Normale / hyperdynamique');
    expect(fr?.textContent).not.toContain(row.displayFr);
    expect(fr?.textContent).toContain(row.detail.fr);
  });

  test('a stenosis grade that the classifier does not call is shown', () => {
    const name = 'EchoAlign 0.1.13: stenosis grade without a call';
    expect(textsOf(show(name), ['as-flagged-grade'])[0]).toContain('Moderate');
    expect(textsOf(show(name, stored[name], null, 'fr'), ['as-flagged-grade'])[0]).toContain(
      'Modérée'
    );
  });
});

describe('a result that cannot be read is "not assessed"', () => {
  const report = (result: Json) => result.structuredReport;
  const firstRow = (result: Json) => report(result).sections[0].ai[0];
  const damages: [string, (result: Json) => void][] = [
    ['an unknown thresholds version', r => (report(r).thresholdsVersion = '2099-01-01.1')],
    ['a version that was never released', r => (report(r).thresholdsVersion = '2026-12-25.2')],
    ['an earlier thresholds version', r => (report(r).thresholdsVersion = '2026-12-25.1')],
    ['no thresholds version', r => delete report(r).thresholdsVersion],
    ['another schema', r => (report(r).schema = 'echo-structured-report/2')],
    ['another model', r => (report(r).model = 'Other')],
    ['no report', r => (r.structuredReport = null)],
    ['a report that is a text', r => (r.structuredReport = 'x')],
    ['a report and why there is none', r => (r.reportNotAssessed = { text: strings.notAssessed })],
    ['sections that are none', r => (report(r).sections = {})],
    ['a row without its flag', r => delete firstRow(r).flagged],
    ['a highlighted row', r => (firstRow(r).flagged = true)],
    ['a value that is not the printed one', r => (firstRow(r).value += 7)],
    ['a text that is not the value', r => (firstRow(r).display = '3.0 %')],
    ['an incomplete report', r => (report(r).incompleteText = { en: 'x', fr: 'x' })],
    ['a half sentence', r => delete report(r).noAbnormalityText.fr],
    ['another source', r => (report(r).noAbnormalityText = strings.noAbnormality)],
    ['a sentence with noAbnormality false', r => (report(r).noAbnormality = false)],
    ['a finding beside the sentence', r => report(r).conclusion.push({ concept: 'x' })],
    ['a normal wording elsewhere', r => (firstRow(r).detail = { en: 'No abnormality', fr: 'x' })],
    ['a note', r => report(r).sections[0].notes.push({ en: 'x', fr: 'x' })],
  ];
  test.each(damages)('%s', (_name, change) => {
    for (const name of [PAN_NORMAL, ALIGN_NORMAL]) {
      expect(lines(name, changed(name, change))).toEqual(both(strings.notAssessed));
    }
  });

  test('the outputs say something else than the report', () => {
    const pan = changed(PAN_NORMAL, r => {
      r.diagnosis = stored[PAN_MILD].diagnosis;
      r.predictions = stored[PAN_MILD].predictions;
    });
    const [en] = lines(PAN_NORMAL, pan);
    expect(en[0]).toBe(strings.notAssessed.en);
    expect(en[1]).toContain('Mildly reduced LV systolic function');
    const align = changed(ALIGN_NORMAL, r => (r.predictions = stored[ALIGN_FINDING].predictions));
    expect(lines(ALIGN_NORMAL, align)[1]).toEqual([
      strings.notAssessed.fr,
      expect.stringContaining('Dysfonction systolique VD'),
    ]);
  });

  test('a finding that does not match its outputs', () => {
    const item = (result: Json) => report(result).conclusion[0];
    for (const change of [
      (r: Json) => (item(r).moderateOrSevereProbability = 0.9),
      (r: Json) => delete item(r).moderateOrSevereProbability,
      (r: Json) => (item(r).probability = 0.6),
      (r: Json) => (item(r).line.en = 'x'),
      (r: Json) => (item(r).concept = 'other'),
    ]) {
      expect(lines(PAN_MILD, changed(PAN_MILD, change))[0][0]).toBe(strings.notAssessed.en);
    }
  });

  test('a later thresholds version beside an earlier model version', () => {
    const name = 'PanEcho 1.3.2: x';
    const later = changed(PAN_NORMAL, r => (report(r).thresholdsVersion = '2099-01-01.1'));
    expect(lines(name, later)).toEqual(both(strings.notAssessed));
    expect(lines(name, stored[PAN_NORMAL])).toEqual(both(strings.noAbnormalityAiOnly));
  });

  test('the model could not build its report: its own list, without words of a normal exam', () => {
    const line = { en: 'Left ventricle — x', fr: 'Ventricule gauche — x' };
    const failed = changed(PAN_NORMAL, r => {
      r.structuredReport = null;
      r.reportNotAssessed = {
        text: strings.noAbnormality,
        aiFlagged: [line, strings.noAbnormality],
        complete: true,
      };
    });
    expect(lines(PAN_NORMAL, failed)).toEqual([
      [strings.notAssessed.en, line.en],
      [strings.notAssessed.fr, line.fr],
    ]);
  });

  test.each([PAN_HIGHLIGHTED, PAN_MEASURED_FINDING, STENOSIS_GRADE, PAN_IMPOSSIBLE])(
    '%s: a report with one changed field is not shown',
    name => {
      const paths: (string | number)[][] = [];
      const walk = (value: unknown, path: (string | number)[]) => {
        paths.push(path);
        if (value && typeof value === 'object') {
          Object.entries(value).forEach(([key, item]) => walk(item, [...path, key]));
        }
      };
      walk(stored[name].structuredReport, []);
      const others = [
        null,
        undefined,
        '',
        'x',
        0,
        7,
        true,
        false,
        [],
        {},
        strings.noAbnormalityAiOnly,
        'Normal echocardiogram — within normal limits',
      ];
      const family = name.startsWith('Pan') ? 'PanEcho' : 'EchoAlign';
      // The code of a measurement is not shown, and nothing else in the report can confirm it.
      const text = (value: unknown) =>
        JSON.stringify(value, (key, item) => (key === 'code' ? undefined : item));
      const asStored = text(buildCurrentReport(family, stored[name]));
      const asJson = JSON.stringify(stored[name].structuredReport);
      const unnoticed: string[] = [];
      for (const path of paths.slice(1)) {
        for (const other of others) {
          const structuredReport = JSON.parse(asJson);
          const holder = path.slice(0, -1).reduce((value, key) => value[key], structuredReport);
          holder[path[path.length - 1]] = other;
          const result = { ...stored[name], structuredReport };
          const shown = buildCurrentReport(family, result);
          // Some of these values are the one that was there, or say the same (null and none).
          const isAsStored = text(shown) === asStored;
          if (!shown.notAssessed && !isAsStored) {
            unnoticed.push(`${path.join('.')}: ${JSON.stringify(other)}`);
          }
          expect([path, other, reassures(shown)]).toEqual([path, other, false]);
        }
      }
      // Normal measured rows that are gone: nothing that is left says that they were there.
      const normal = [1, 2, 5, 6].map(section => `sections.${section}.measured: []`);
      expect(unnoticed).toEqual(name === PAN_MEASURED_FINDING ? normal : []);
    },
    120000
  );
});

describe('a report and its outputs that contradict each other', () => {
  const noAbnormality = (text: Texts) => (result: Json) =>
    Object.assign(result.structuredReport, {
      conclusion: [],
      noAbnormality: true,
      noAbnormalityText: text,
    });
  const NORMAL_WORDS = {
    en: 'Normal echocardiogram — within normal limits',
    fr: 'Échocardiogramme normal — examen normal',
  };
  const rowsOf = (result: Json): Json[] =>
    result.structuredReport.sections.flatMap((section: Json) => section.ai);
  const clearFlags = (result: Json) =>
    rowsOf(result)
      .filter(row => row.flagged)
      .forEach(row => {
        row.flagged = false;
        delete row.detail;
      });
  const all =
    (...changes: ((result: Json) => void)[]) =>
    (result: Json) =>
      changes.forEach(change => change(result));
  const NOT_READ = withText(strings.incomplete, '{reason}', strings.measuredNotRead);
  const ALIGN_LOST = 'EchoAlign 0.1.13: AI finding, measured values not read';
  const PAN_ABNORMAL = 'PanEcho 1.3.3: abnormal exam';

  const cases: [string, string, (result: Json) => void][] = [
    [
      'an abnormal measured value without its finding',
      PAN_MEASURED_FINDING,
      noAbnormality(strings.noAbnormality),
    ],
    [
      'an impossible measured value',
      'PanEcho 1.3.3: normal, measured values',
      r =>
        Object.assign(
          r.structuredReport.sections
            .flatMap((section: Json) => section.measured)
            .find((row: Json) => row.measurement === 'Left Ventricular Ejection Fraction'),
          { value: -50, display: '-50 %' }
        ),
    ],
    [
      'another normal sentence beside highlighted rows',
      PAN_HIGHLIGHTED,
      r => (r.structuredReport.noAbnormalityText = NORMAL_WORDS),
    ],
    [
      'another normal sentence beside an impossible value',
      PAN_IMPOSSIBLE,
      r => (r.structuredReport.noAbnormalityText = NORMAL_WORDS),
    ],
    [
      'an impossible value that is not named',
      PAN_IMPOSSIBLE,
      all(noAbnormality(strings.noAbnormalityAiOnly), r => {
        delete r.structuredReport.incompleteText;
        delete r.structuredReport.impossibleValues;
      }),
    ],
    [
      'a stenosis grade read as normal',
      STENOSIS_GRADE,
      all(noAbnormality(strings.noAbnormalityAiOnly), r =>
        Object.assign(
          r.structuredReport.sections.find((section: Json) => section.id === 'av').asScreening,
          { grade: 'normal', flagged: false }
        )
      ),
    ],
    [
      'highlights that were taken away',
      PAN_HIGHLIGHTED,
      all(noAbnormality(strings.noAbnormalityAiOnly), clearFlags),
    ],
    [
      'a doubtful class whose highlight was taken away',
      'PanEcho 1.3.3: normal class less likely than the others',
      all(noAbnormality(strings.noAbnormalityAiOnly), clearFlags),
    ],
    [
      'an impossible output and its row',
      PAN_NORMAL,
      r => {
        r.predictions['Left ventricular (LV) ejection fraction'] = 150;
        Object.assign(
          rowsOf(r).find(row => row.key === 'Left ventricular (LV) ejection fraction')!,
          { value: 150, display: '150.0 %' }
        );
      },
    ],
    [
      'an output that its threshold calls',
      ALIGN_NORMAL,
      r => {
        const values = { probability: 0.95, threshold: 0.0043 };
        Object.assign(r.predictions.allHeads.rv_systolic_dysfunction, values, { called: false });
        Object.assign(rowsOf(r).find(row => row.key === 'rv_systolic_dysfunction')!, values);
      },
    ],
    [
      'a normal class beside an abnormal probability',
      PAN_NORMAL,
      r => (r.predictions['LV systolic function'] = [0.05, 0.9, 0.05]),
    ],
    [
      'findings left out of an incomplete report',
      ALIGN_LOST,
      all(clearFlags, r =>
        Object.assign(r.structuredReport, {
          conclusion: [],
          noAbnormalityText: withText(
            strings.notAssessedReason,
            '{reason}',
            strings.measuredNotRead
          ),
        })
      ),
    ],
    [
      'findings left out of a report that says it is incomplete',
      PAN_ABNORMAL,
      all(clearFlags, r =>
        Object.assign(r.structuredReport, {
          conclusion: [],
          incompleteText: NOT_READ,
          noAbnormalityText: withText(
            strings.notAssessedReason,
            '{reason}',
            strings.measuredNotRead
          ),
        })
      ),
    ],
    [
      'findings left out beside one note',
      PAN_ABNORMAL,
      r => {
        r.structuredReport.sections[0].notes = [{ en: 'Note', fr: 'Note' }];
        Object.assign(r.structuredReport, {
          conclusion: [],
          noAbnormalityText: strings.abnormalNotRetained,
        });
      },
    ],
    [
      'a row with another probability than its finding',
      ALIGN_FINDING,
      r =>
        Object.assign(rowsOf(r).find(row => row.key === 'rv_systolic_dysfunction')!, {
          probability: 0.01,
          threshold: 0.95,
        }),
    ],
    [
      'a French class that is not the English one',
      PAN_ABNORMAL,
      r => (rowsOf(r).find(row => row.key === 'LV systolic function')!.displayFr = 'Normale'),
    ],
    [
      'a finding in the words of a normal one',
      PAN_ABNORMAL,
      r => {
        const item = r.structuredReport.conclusion.find(
          (line: Json) => line.concept === 'lvSystolic'
        );
        item.text.en = 'Normal LV systolic function (AI estimate, 90 %)';
        item.line.en = `Left ventricle — ${item.text.en}`;
      },
    ],
    ...(
      [
        ['a unit that is no text', { unit: {} }],
        ['another unit', { display: '61.0 mmHg' }],
        ['another error band', { band: 0.01 }],
      ] as [string, Json][]
    ).map(([what, values]): [string, string, (result: Json) => void] => [
      what,
      PAN_NORMAL,
      r =>
        Object.assign(
          rowsOf(r).find(row => row.key === 'Left ventricular (LV) ejection fraction')!,
          values
        ),
    ]),
    [
      'other words on an output that is no measurement',
      ALIGN_NORMAL,
      r =>
        (rowsOf(r).find(row => row.key === 'rvsp')!.detail = {
          en: 'accurate measurement',
          fr: 'mesure précise',
        }),
    ],
    [
      'a peak velocity without error',
      PAN_NORMAL,
      r =>
        (r.structuredReport.sections.find(
          (section: Json) => section.id === 'av'
        ).asScreening.vmaxBand = 0),
    ],
  ];
  test.each(cases)('%s', (_what, name, change) => {
    const result = changed(name, change);
    const shown = lines(name, result);
    expect(shown.map(texts => texts[0])).toEqual([strings.notAssessed.en, strings.notAssessed.fr]);
    for (const texts of shown) {
      expect(reassures(texts.join())).toBe(false);
      expect(texts.join()).not.toMatch(/normal limits|examen normal|Normal LV/);
    }
  });

  test('findings left out are listed from the outputs', () => {
    const lost = changed(ALIGN_LOST, r => (r.structuredReport.conclusion = []));
    expect(lines(ALIGN_LOST, lost)[0][1]).toContain('RV systolic dysfunction');
    const abnormal = changed(PAN_ABNORMAL, r => (r.structuredReport.conclusion = []));
    expect(lines(PAN_ABNORMAL, abnormal)[0].length).toBeGreaterThan(10);
  });

  test('a report without any output, or whose sources gave nothing', () => {
    const empty = changed(PAN_NORMAL, r => {
      Object.assign(r, { diagnosis: '{}', predictions: {} });
      delete r.binaryProbabilities;
      delete r.asScreening;
      r.structuredReport.sections = [];
    });
    expect(lines(PAN_NORMAL, empty)).toEqual(both(strings.notAssessed));
    const oneHead = changed(ALIGN_NORMAL, r => {
      r.predictions.allHeads = { heart_failure: r.predictions.allHeads.heart_failure };
    });
    expect(lines(ALIGN_NORMAL, oneHead)).toEqual(both(strings.notAssessed));
    const skipped = changed(TOO_LARGE, r => {
      const { skip } = { skip: r.structuredReport.aiSkipped };
      Object.assign(r.structuredReport, {
        conclusionSources: { measured: true, ai: false },
        noAbnormalityText: withText(strings.aiNotRunMeasured, '{reason}', skip.reason),
      });
    });
    expect(lines(TOO_LARGE, skipped)).toEqual(both(strings.notAssessed));
  });

  test('rounded grades that add up to a little more than 1 are a probability of 1', () => {
    const probabilities = {
      normal: 0,
      mild_enlargement: 0.7,
      moderate_enlargement: 0.15,
      severe_enlargement: 0.1501,
    };
    const head = { type: 'ordinal', grade: 'mild_enlargement', probabilities };
    const [finding] = aiFindings(
      'EchoAlign',
      { predictions: { allHeads: { lv_enlargement_grade: head } } },
      null
    );
    expect(finding.probability).toBe(1);
  });
});

test('PanEcho 1.4.0 of the worklist, which has no report, keeps its display', () => {
  const [en, fr] = lines('PanEcho 1.4.0: x', panEchoResultFixtures.successfulV1);
  expect(en.join()).not.toContain('Not assessed');
  expect(fr.join()).not.toContain('Non évalué');
  // One with a report is read as the others.
  expect(lines('PanEcho 1.4.0: x', stored[PAN_NORMAL])).toEqual(both(strings.noAbnormalityAiOnly));
  const failed = changed(PAN_NORMAL, r => (r.structuredReport = null));
  expect(lines('PanEcho 1.4.0: x', failed)).toEqual(both(strings.notAssessed));
});

describe('the SR values of the drawer, when the model had none', () => {
  test('normal values beside a normal exam', () => {
    for (const name of [PAN_NORMAL, ALIGN_NORMAL]) {
      expect(lines(name, stored[name], tapse(2.2))).toEqual(both(strings.noAbnormality));
      expect(textsOf(show(name, stored[name], tapse(2.2)), ['measured-row'])).toHaveLength(1);
    }
  });

  test('normal values never turn a highlighted row into a normal exam', () => {
    expect(lines(PAN_HIGHLIGHTED, stored[PAN_HIGHLIGHTED], tapse(2.2))).toEqual(
      both(strings.abnormalNotRetained)
    );
  });

  test('an abnormal value is a finding, first of its structure', () => {
    const [en, fr] = lines(ALIGN_NORMAL, stored[ALIGN_NORMAL], tapse(1.2));
    expect(en).toEqual([
      expect.stringMatching(/TAPSE < 1.7 cm\) \(measured: TAPSE 1.20? cm\) \(disc/),
    ]);
    expect(fr).toEqual([expect.stringContaining('(mesuré : ')]);
    const beside = lines(ALIGN_FINDING, stored[ALIGN_FINDING], tapse(1.2))[0];
    expect(beside).toHaveLength(1);
    expect(beside[0]).not.toContain('discordant');
  });

  test('a normal value outranks an AI finding, which goes to a note', () => {
    expect(lines(ALIGN_FINDING, stored[ALIGN_FINDING], tapse(2.2))).toEqual(
      both(strings.abnormalNotRetained)
    );
    expect(
      textsOf(show(ALIGN_FINDING, stored[ALIGN_FINDING], tapse(2.2)), ['discordance'])
    ).toEqual([expect.stringContaining('the measured values prevail')]);
  });

  test('a value that cannot be read, or that no patient can have', () => {
    const partly = withText(strings.notAssessedReason, '{reason}', strings.measuredNotRead);
    expect(lines(ALIGN_NORMAL, stored[ALIGN_NORMAL], tapse('?'))).toEqual(both(partly));
    const [en, fr] = lines(ALIGN_NORMAL, stored[ALIGN_NORMAL], tapse(40));
    expect(en).toEqual([
      expect.stringMatching(/^Not assessed: impossible value left out: TAPSE 40 cm$/),
    ]);
    expect(fr).toEqual([
      expect.stringMatching(/^Non évalué : valeur impossible écartée : TAPSE 40 cm$/),
    ]);
  });

  test('a study that the model did not run is not normal', () => {
    const notRun = [
      'Not assessed: the AI model did not run (study too large for this model)',
      "Non évalué : le modèle IA n'a pas été exécuté (étude trop volumineuse pour ce modèle)",
    ];
    expect(lines(TOO_LARGE, stored[TOO_LARGE], tapse(2.2))).toEqual(notRun.map(text => [text]));
    expect(lines(TOO_LARGE, stored[TOO_LARGE], tapse(1.2))[0][0]).toContain('TAPSE');
  });

  test('a report that cannot be read still shows them', () => {
    const damaged = changed(ALIGN_NORMAL, r => (r.structuredReport.sections = null));
    const [en] = lines(ALIGN_NORMAL, damaged, tapse(1.2));
    expect(en).toEqual([strings.notAssessed.en, expect.stringContaining('TAPSE')]);
    expect(lines(ALIGN_NORMAL, damaged, tapse(2.2))).toEqual(both(strings.notAssessed));
  });

  test('only the impossible measurement is left out, not others of the same number', () => {
    const values = sr({ tapse: { value: 20, unit: 'cm' } }, [
      tapse(20)!.measurements[0] as unknown as Json,
      { site: 'Mitral Valve', measurement: 'Mean Gradient', value: 20, unit: 'mmHg' },
      { site: 'Right Atrium', measurement: 'Right Atrium Systolic Area', value: 20, unit: 'cm2' },
    ]);
    const [en, fr] = lines(ALIGN_NORMAL, stored[ALIGN_NORMAL], values);
    expect(en).toEqual([
      expect.stringContaining('RA enlargement'),
      expect.stringContaining('mitral mean gradient'),
      'Incomplete report: impossible value left out: TAPSE 20 cm',
    ]);
    expect(fr).toHaveLength(3);
    expect(
      textsOf(show(ALIGN_NORMAL, stored[ALIGN_NORMAL], values), ['measured-row'])
    ).toHaveLength(2);
  });

  const LV = 'Left Ventricle';
  const LVIDD = `${LV} Internal End Diastolic Dimension`;
  test.each([
    [
      'the second of two',
      [
        { site: LV, measurement: LVIDD, value: 4.8, unit: 'cm' },
        { site: LV, measurement: LVIDD, value: 400, unit: 'cm' },
      ],
      'impossible value left out: LVIDd 400 cm',
    ],
    [
      'one without a cut-off',
      [{ site: LV, measurement: `${LV} Internal Systolic Dimension`, value: -50, unit: 'cm' }],
      'impossible value left out: ',
    ],
    [
      'one in another unit',
      [{ ...tapse(2.2)!.measurements[0], unit: 'mm' }],
      'the measured values of the study were not read',
    ],
  ] as [string, Json[], string][])('a measurement that cannot be true: %s', (_w, extra, why) => {
    const isTapse = extra[0].unit === 'mm';
    const normal = tapse(2.2)!;
    const values = isTapse
      ? sr({ tapse: { value: 2.2, unit: 'mm' } }, extra)
      : sr(normal.summary as unknown as Json, [
          ...(normal.measurements as unknown as Json[]),
          ...extra,
        ]);
    const [en, fr] = lines(ALIGN_NORMAL, stored[ALIGN_NORMAL], values);
    expect(en).toEqual([expect.stringMatching(/^Not assessed: /)]);
    expect(en[0]).toContain(why);
    expect(fr).toEqual([expect.stringMatching(/^Non évalué : /)]);
    expect(show(ALIGN_NORMAL, stored[ALIGN_NORMAL], values)!.textContent).not.toMatch(
      /400\.00|-50\.00/
    );
  });

  test('SR values that could not be loaded or read are not silent', () => {
    const missing = withText(strings.notAssessedReason, '{reason}', strings.measuredNotRead);
    const noGrade = parseEchoSrResultPayload({
      schema: 'echo-sr-measurements/1',
      summary: {},
      measurements: [],
      asGrading: { grade: 'severe', label: null, basis: ['AV Vmax 4.5 m/s'], discordant: false },
    });
    const noName = sr({}, [{ site: LV, measurement: null, value: 20, unit: '%' }]);
    for (const name of [PAN_NORMAL, ALIGN_NORMAL]) {
      for (const values of [ECHO_SR_NOT_READ, noGrade, noName]) {
        expect(lines(name, stored[name], values)).toEqual(both(missing));
      }
      const failed = changed(name, r => (r.structuredReport = null));
      expect(lines(name, failed, ECHO_SR_NOT_READ)[0]).toEqual([
        strings.notAssessed.en,
        withText(strings.incomplete, '{reason}', strings.measuredNotRead).en,
      ]);
    }
    expect(lines(ALIGN_FINDING, stored[ALIGN_FINDING], ECHO_SR_NOT_READ)[0]).toEqual([
      expect.stringContaining('RV systolic dysfunction'),
      withText(strings.incomplete, '{reason}', strings.measuredNotRead).en,
    ]);
  });

  test('a value without a Finding Site has its row', () => {
    const lvef = { measurement: 'Left Ventricular Ejection Fraction', value: 32, unit: '%' };
    const container = show(
      PAN_NORMAL,
      stored[PAN_NORMAL],
      sr({ lvef: { value: 32, unit: '%' } }, [{ site: '', ...lvef }])
    );
    expect(textsOf(container, ['conclusion-item'])).toEqual([
      expect.stringContaining('reduced LVEF (measured: LVEF 32 %)'),
    ]);
    const section = container!.querySelector('[data-testid="echo-report-section-lv"]')!;
    expect(
      section.querySelector('[data-testid="echo-report-measured-row"]')?.textContent
    ).toContain('32');
  });

  test('a value that only one sex makes abnormal', () => {
    const values = sr({}, [{ site: LV, measurement: LVIDD, value: 5.5, unit: 'cm' }]);
    const shownFor = (sex: string | null) => lines(PAN_NORMAL, stored[PAN_NORMAL], values, sex);
    expect(shownFor(null)).toEqual([[], []]);
    expect(textsOf(show(PAN_NORMAL, stored[PAN_NORMAL], values), ['sex-needed'])[0]).toMatch(
      /^Sex not available: .*LVIDd 5\.5 cm/
    );
    expect(shownFor('M')).toEqual(both(strings.noAbnormality));
    expect(shownFor('F')[0]).toEqual([expect.stringContaining('LV dilation (measured: LVIDd')]);
  });

  test('the sex of the open study does not hide with which cut-offs a stored report was made', () => {
    const name = 'PanEcho 1.3.3: normal, measured values';
    const result = changed(name, r =>
      Object.assign(r.structuredReport, { sex: null, sexUnknown: true })
    );
    for (const values of [null, tapse(1.2)]) {
      expect(lines(name, result, values, 'F')).toEqual(both(strings.noAbnormality));
      expect(show(name, result, values, 'en-US', 'F')!.textContent).toContain('male cut-offs used');
    }
  });

  test('the values that the model read are the ones of its report', () => {
    const name = 'EchoAlign 0.1.13: normal, measured values';
    expect(lines(name, stored[name], tapse(1.2))).toEqual(both(strings.noAbnormality));
  });
});

test('PanEcho without a standard view, or that failed: not assessed, whatever the drawer has', () => {
  const selection = { status: 'skipped', skipReason: 'NO_STANDARD_TTE_VIEWS' };
  const skipped = { diagnosis: '{}', predictions: {}, viewSelection: selection };
  const failed = { diagnosis: 'Error in _run_inference', predictions: {} };
  for (const result of [skipped, failed]) {
    for (const measured of [null, tapse(2.2)]) {
      const [en, fr] = lines(PAN_NORMAL, result, measured);
      expect(en).toEqual([expect.stringMatching(/^Not assessed: the AI model did not run/)]);
      expect(fr).toEqual([expect.stringMatching(/^Non évalué : le modèle IA n'a pas été exécuté/)]);
    }
  }
});

test('no AI finding depends on the sex, which the reader does not apply to a stored report', () => {
  const { aiRules, measuredRules } = ECHO_REPORT_CONFIG;
  for (const rule of [...aiRules.PanEcho, ...aiRules.EchoAlign].filter(
    r => r.kind === 'regression'
  )) {
    expect(Object.keys(measuredRules.find((r: Json) => r.id === rule.rule).cuts)).toEqual(['any']);
  }
});

test('the reason of an incomplete report is left out only when both sentences have it', () => {
  const { incompleteText, noAbnormalityText } = stored[PAN_IMPOSSIBLE].structuredReport;
  const report = buildCurrentReport('PanEcho', stored[PAN_IMPOSSIBLE]);
  expect(incompleteLine(report)).toBeNull();
  expect(
    incompleteLine({ ...report, noAbnormalityText: { ...noAbnormalityText, fr: 'Non évalué' } })
  ).toEqual(incompleteText);
});

// What the engine stores for less common measured values (engineShapes.json, invented).
describe('every shape that the engine stores is read', () => {
  const made = shapes as unknown as Record<string, Json>;
  const isNegative = (name: string) => name.includes('negative size');

  test.each(Object.keys(made).filter(name => !isNegative(name)))('%s', name => {
    const { noAbnormalityText: silent, conclusion } = made[name].structuredReport;
    const said = (['en', 'fr'] as const).map(lang => [
      ...(silent ? [silent[lang]] : []),
      ...conclusion.map((item: Json) =>
        lang === 'fr' ? expect.stringContaining('FEVG 32 %') : item.line.en
      ),
    ]);
    expect(lines(name, made[name])).toEqual(said);
  });

  // Thresholds 2026-12-25.12: the engine does not read a value whose sign cannot be, and names it.
  const newest = shapes12 as unknown as Record<string, Json>;
  test.each(Object.keys(newest))('%s: read as it was stored', name => {
    const { structuredReport: report } = newest[name];
    const sex = report.sex ?? 'M';
    const shown = buildCurrentReport(name.split(' ')[0] as 'PanEcho', newest[name], null, sex);
    expect(JSON.parse(JSON.stringify(shown))).toEqual(report);
    const isNormal = /can be negative|woman/.test(name);
    expect(report.noAbnormality).toBe(isNormal);
    (['en', 'fr'] as const).forEach((lang, index) => {
      const said = lines(name, newest[name])[index].join(' ');
      expect(said.includes(strings.noAbnormality[lang])).toBe(isNormal);
      const isNamed = /impossible value left out: |valeur impossible écartée : /.test(said);
      expect(isNamed).toBe(!isNormal);
    });
  });

  test('a report of these thresholds that shows such a value, or names a possible one, is not read', () => {
    const name = 'EchoAlign 0.1.13 (thresholds .12): negative size that is only shown';
    const old = 'EchoAlign 0.1.13: negative size that is only shown';
    const copy = JSON.parse(JSON.stringify(made[old]));
    copy.structuredReport.thresholdsVersion = '2026-12-25.12';
    expect(lines(name, copy)).toEqual(both(strings.notAssessed));
    const other = JSON.parse(JSON.stringify(newest[name]).replace(/-50/g, '50'));
    expect(lines(name, other)).toEqual(both(strings.notAssessed));
  });

  test('an SR value of the drawer: the same rule', () => {
    const name = 'EchoAlign 0.1.13: normal, no measurement';
    const of = (measurement: string, value: number, unit: string) => {
      const entry = { site: 'Left Ventricle', measurement, value, unit };
      const sr = { schema: 'echo-sr-measurements/1', measurements: [entry], summary: {} };
      return lines(name, stored[name], sr as unknown as EchoSrResultPayload)[0].join();
    };
    expect(of('Left Ventricle Internal Systolic Dimension', 0, 'cm')).toContain('impossible value');
    expect(of('Isovolumic Relaxation Time', -80, 'ms')).toContain('impossible value');
    expect(of('Peak Strain Rate', -1.1, '1/s')).not.toContain('impossible value');
  });

  test('a value without a Finding Site has the site "Unspecified": the engine reads no empty one', () => {
    const name = 'EchoAlign 0.1.13: finding without a Finding Site';
    const container = show(name, made[name]);
    expect(container!.textContent).toMatch(/Left Atrial End Systolic Volume Index.*28\.0 mL\/m²/);
    const emptied = JSON.parse(
      JSON.stringify(made[name]).replace(/"site":"Unspecified"/g, '"site":""')
    );
    expect(lines(name, emptied)).toEqual(both(strings.notAssessed));
  });

  test('a negative size, which the engine shows and does not call impossible, is not a normal exam', () => {
    const name = 'EchoAlign 0.1.13: negative size that is only shown';
    expect(made[name].structuredReport.noAbnormality).toBe(true);
    expect(lines(name, made[name])).toEqual([
      [
        'Not assessed: impossible value left out: Left Ventricle Internal Systolic Dimension -50 cm',
      ],
      [
        'Non évalué : valeur impossible écartée : Left Ventricle Internal Systolic Dimension -50 cm',
      ],
    ]);
    expect(show(name, made[name])!.textContent).toContain('4.80 cm');
    const finding = 'PanEcho 1.3.3: negative size beside a finding';
    expect(lines(finding, made[finding])[0]).toEqual([
      expect.stringContaining('Moderately reduced LVEF (measured: LVEF 32 %'),
      'Incomplete report: impossible value left out: Left Ventricle Internal Systolic Dimension -50 cm',
    ]);
  });

  test('four digits as `:.4g` of Python writes them', () => {
    const written = (fourDigitCases as [number, string][]).map(([value]) => fourDigits(value));
    expect(written).toEqual(fourDigitCases.map(([, text]) => text));
  });
});

describe('the sex with which a stored report graded its measured values', () => {
  // The engine uses the male cut-offs when it does not know the sex, and says so below the conclusion.
  const name = 'PanEcho 1.3.3: normal, measured values';
  const withDiameter = (value: number, sex: string | null) =>
    changed(name, result => {
      const row = result.structuredReport.sections[0].measured.find(
        (r: Json) => r.measurement === 'Left Ventricle Internal End Diastolic Dimension'
      );
      row.value = value;
      row.display = `${value.toFixed(2)} cm`;
      result.structuredReport.sex = sex;
      result.structuredReport.sexUnknown = sex === null;
    });
  const notice = (result: Json, patientSex: string | null, language = 'en-US') =>
    textsOf(show(name, result, null, language, patientSex), ['sex-cut-offs']);
  const isStored = (result: Json, patientSex: string | null) => {
    expect(lines(name, result, null, patientSex)).toEqual(both(strings.noAbnormality));
    const { sexUnknown } = result.structuredReport;
    const text = show(name, result, null, 'en-US', patientSex)!.textContent;
    expect(text!.includes(strings.sexUnknown.en)).toBe(sexUnknown);
  };

  const EN =
    'Male cut-offs were used but this patient is a woman: LVIDd 5.5 cm is above the female cut-off — not listed in the report';
  const FR =
    'Seuils masculins utilisés alors que cette patiente est une femme : DTDVG 5,5 cm dépasse le seuil féminin — non repris dans le rapport';

  test('a value that is abnormal for this woman takes the place of the reassuring sentence', () => {
    for (const sex of [null, 'male']) {
      const result = withDiameter(5.5, sex);
      expect(lines(name, result, null, 'F')).toEqual([[EN], [FR]]);
      const report = buildCurrentReport('PanEcho', result, null, 'F');
      expect(conclusionLines(report)).toEqual([EN]);
      expect(report).toMatchObject({ noAbnormality: false, noAbnormalityText: null });
      const container = show(name, result, null, 'en-US', 'F')!;
      expect(container.textContent).not.toContain(strings.noAbnormality.en);
      expect(container.textContent!.includes(strings.sexUnknown.en)).toBe(sex === null);
      // In the list of the findings, highlighted.
      const line = container.querySelector('ul [data-testid="echo-report-sex-finding"]')!;
      expect(line.className).toContain('font-semibold');
      expect(notice(result, 'F')).toEqual([]);
      isStored(result, 'M');
    }
  });

  test('two values, and beside a finding of the model', () => {
    const two = withDiameter(5.5, null);
    const volume = two.structuredReport.sections[0].measured.find(
      (r: Json) => r.measurement === 'Interventricular Septum Diastolic Thickness'
    );
    volume.value = 1;
    volume.display = '1.00 cm';
    const report = buildCurrentReport('PanEcho', two, null, 'F');
    const [en] = conclusionLines(report);
    expect(en).toMatch(/LVIDd 5\.5 cm; .*1\.0 cm are above the female cut-off — not listed/);
    expect(conclusionLines(report, 'fr')[0]).toMatch(/dépassent le seuil féminin — non repris/);

    const exam = 'PanEcho 1.3.3: abnormal exam';
    const found = changed(exam, result => {
      result.structuredReport.sex = null;
      result.structuredReport.sexUnknown = true;
    });
    const unknown = conclusionLines(buildCurrentReport('PanEcho', found));
    const woman = conclusionLines(buildCurrentReport('PanEcho', found, null, 'F'));
    expect(unknown.length).toBeGreaterThan(1);
    expect(woman).toEqual(expect.arrayContaining(unknown));
  });

  test('regrading changes nothing, or the sex is not known: the sentence and footnote of the model', () => {
    isStored(withDiameter(4.8, null), 'F');
    expect(notice(withDiameter(4.8, null), 'F')).toEqual([]);
    isStored(withDiameter(5.5, null), null);
    expect(notice(withDiameter(5.5, null), null)).toEqual([
      'Male cut-offs used: for a woman, LVIDd 5.5 cm would be graded otherwise.',
    ]);
  });

  test('a value that is normal for both needs no notice, unless the sex differs', () => {
    expect(notice(withDiameter(4.8, null), null)).toEqual([]);
    expect(notice(withDiameter(4.8, 'female'), 'F')).toEqual([]);
    expect(notice(withDiameter(4.8, 'female'), null)).toEqual([]);
    expect(notice(withDiameter(4.8, 'male'), 'F')).toEqual([
      'Male cut-offs used, but this patient is a woman: no value would be graded otherwise.',
    ]);
  });
});

describe('a study that was not run', () => {
  const skipped = (result: Json, code = 'NO_STANDARD_TTE_VIEWS'): Json => ({
    ...result,
    structuredReport: null,
    reportNotAssessed: null,
    viewSelection: { status: 'skipped', skipReason: code, clipsUsed: 0, totalClips: 2 },
  });
  const empty = { predictions: {}, diagnosis: '{}', binaryProbabilities: {}, asScreening: null };

  test('with outputs, it is a contradiction: what the AI flagged is listed', () => {
    const name = 'PanEcho 1.3.3: abnormal exam';
    const [en] = lines(name, skipped(stored[name]));
    expect(en[0]).toBe(strings.notAssessed.en);
    expect(en.length).toBeGreaterThan(10);
    expect(lines(name, skipped(empty))[0]).toEqual([
      'Not assessed: the AI model did not run (no standard transthoracic view (A2C, A4C, A5C, PLAX, PSAX))',
    ]);
  });

  test('a reason that the viewer does not know is not repeated', () => {
    const code = 'Normal echocardiogram';
    const align = {
      ...stored[TOO_LARGE],
      structuredReport: null,
      predictions: { ...stored[TOO_LARGE].predictions, skipReason: code },
    };
    for (const [name, result] of [
      [PAN_NORMAL, skipped(empty, code)],
      [TOO_LARGE, align],
    ] as [string, Json][]) {
      expect(lines(name, result)).toEqual(both(strings.notAssessed));
      const container = show(name, result);
      expect(container!.textContent).not.toMatch(/normal echo|no usable/i);
    }
  });

  test('a flagged line that names no structure, or says normal, is dropped and said', () => {
    const line = (en: string, fr: string) => ({ en, fr });
    const listed = [
      line('Normal echocardiogram — within normal limits', 'Échocardiogramme normal'),
      line('Left ventricle — Normal', 'Ventricule gauche — Normal'),
      line('Left ventricle — Mild LV dilation', 'Ventricule gauche — Dilatation VG légère'),
    ];
    const result = {
      ...stored[PAN_NORMAL],
      structuredReport: null,
      reportNotAssessed: { text: strings.notAssessed, aiFlagged: listed, complete: true },
    };
    expect(lines(PAN_NORMAL, result)).toEqual([
      [strings.notAssessed.en, listed[2].en],
      [strings.notAssessed.fr, listed[2].fr],
    ]);
    expect(textsOf(show(PAN_NORMAL, result), ['ai-flagged-incomplete'])).toHaveLength(1);
  });
});

// Checked in a browser from 360 px up: a label with "min-w-0" beside a value that does not shrink
// was squeezed to one letter per line ("HVG modérée ou plus").
test('a long value of a report row leaves room for the words of its label', () => {
  const container = show(PAN_MILD, stored[PAN_MILD], tapse(2.2), 'fr');
  for (const kind of ['ai', 'measured']) {
    const rows = [
      ...(container?.querySelectorAll(`[data-testid="echo-report-${kind}-row"]`) ?? []),
    ];
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      expect(row.querySelector('dt')?.className).not.toContain('min-w-0');
      expect(row.querySelector('dd')?.className).toContain('max-w-[60%]');
      // Narrower still beside a long word of the label: the row does not leave the card.
      expect(row.querySelector('dd')?.className).toMatch(/\bmin-w-0 break-words\b/);
      expect(row.querySelector('dd')?.className).not.toContain('shrink-0');
    }
  }
});

// Results of PanEcho 1.3.4 and EchoAlign 0.1.14 (see engineResults.test.ts, which checks all of them).
describe('what the drawer shows since thresholds 2026-12-25.13', () => {
  const results: { name: string; model: string; result: Json }[] = JSON.parse(
    brotliDecompressSync(
      readFileSync(join(__dirname, '__fixtures__/engineResults13.json.br'))
    ).toString()
  );
  const resultOf = (model: string, name: string): Json =>
    results.find(item => item.model === model && item.name === name)!.result;
  const pointer = strings.abnormalNotRetained;
  const POINTED = [
    ['PanEcho 1.3.4: x', 'row beside a finding: Global longitudinal strain'],
    ['EchoAlign 0.1.14: x', 'stenosis grade 3 beside a finding'],
  ];

  test.each(POINTED)(
    '%s: the sentence on the other highlighted rows is a note',
    (version, name) => {
      const result = resultOf(version.split(' ')[0], name);
      (['en', 'fr'] as const).forEach((lang, at) => {
        const container = show(version, result, null, ['en-US', 'fr'][at]);
        const findings = textsOf(container, ['conclusion-item']);
        expect(findings).toHaveLength(result.structuredReport.conclusion.length - 1);
        expect(findings.join()).not.toContain(pointer[lang]);
        expect(textsOf(container, ['conclusion-note'])).toEqual([pointer[lang]]);
        const [note] = Array.from(
          container!.querySelectorAll('[data-testid="echo-report-conclusion-note"]')
        );
        // After the last finding, and not one of the list.
        expect(note.closest('li')).toBeNull();
        expect(note.previousElementSibling?.tagName).toBe('UL');
      });
    }
  );

  test.each(POINTED)('%s: without it the report is not assessed', (version, name) => {
    const copy = JSON.parse(JSON.stringify(resultOf(version.split(' ')[0], name)));
    copy.structuredReport.conclusion.pop();
    expect(lines(version, copy).map(said => said[0])).toEqual([
      strings.notAssessed.en,
      strings.notAssessed.fr,
    ]);
    expect(textsOf(show(version, copy), ['conclusion-note', 'conclusion-item'])).toEqual([]);
  });

  test.each(['PanEcho 1.3.4: x', 'EchoAlign 0.1.14: x'])(
    '%s: a value that nothing explains is shown and named, and the exam is not normal',
    version => {
      const result = resultOf(version.split(' ')[0], 'measured, unknown with a point');
      const named = ['Device No. 2 marker -1.5 %', 'Device No. 2 marker -1,5 %'];
      expect(lines(version, result)).toEqual([
        [`Not assessed: negative or zero value not verified: ${named[0]}`],
        [`Non évalué : valeur négative ou nulle non vérifiée : ${named[1]}`],
      ]);
      ['en-US', 'fr'].forEach(language => {
        const container = show(version, result, null, language);
        expect(textsOf(container, ['measured-row']).join()).toContain('Device No. 2 marker');
        expect(reassures(container!.textContent)).toBe(false);
      });
    }
  );

  test('a normal exam reads as one, and a version that is not known does not', () => {
    for (const version of ['PanEcho 1.3.4: x', 'EchoAlign 0.1.14: x']) {
      const result = resultOf(version.split(' ')[0], 'measured, can be absent');
      expect(lines(version, result)).toEqual(both(strings.noAbnormality));
      const next = JSON.parse(JSON.stringify(result));
      next.structuredReport.thresholdsVersion = '2026-12-25.14';
      expect(lines(version, next)).toEqual(both(strings.notAssessed));
    }
  });

  test('an SR value of the drawer that nothing explains', () => {
    const entry = { site: 'Left Ventricle', measurement: 'Device marker', value: -3.25, unit: '%' };
    const values = sr({}, [entry]);
    const earlier = 'PanEcho 1.3.1: normal, no measurement';
    for (const name of [PAN_NORMAL, ALIGN_NORMAL, earlier]) {
      const container = show(name, stored[name], values);
      expect(container!.textContent).toContain('value not verified: Device marker -3.25 %');
      expect(textsOf(container, ['measured-row'])).toHaveLength(1);
      expect(reassures(container!.textContent)).toBe(false);
    }
  });

  test('an aortic root of 20 cm in a report of the version before is left out and named', () => {
    const copy = JSON.parse(
      JSON.stringify(stored[ALIGN_NORMAL]).replace(
        /("aortic_root_dimension":\{"type":"regression","value":)3.4/,
        '$120'
      )
    );
    const row = copy.structuredReport.sections
      .flatMap((section: Json) => section.ai)
      .find((item: Json) => item.key === 'aortic_root_dimension');
    Object.assign(row, { value: 20, display: '20.0 cm' });
    const [en] = lines(ALIGN_NORMAL, copy);
    expect(en).toEqual([
      'Not assessed: some AI results could not be read; impossible value left out: Aortic root 20 cm',
    ]);
  });
});
