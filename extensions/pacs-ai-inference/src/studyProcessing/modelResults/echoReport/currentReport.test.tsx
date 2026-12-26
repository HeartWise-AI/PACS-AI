// Results of PanEcho 1.3.3 / EchoAlign 0.1.13. __fixtures__/storedReports.json holds what echo_report.py (thresholds
// 2026-12-25.11) stores for invented outputs and invented measurements (no patient).
import React from 'react';
import { render } from '@testing-library/react';
import { EchoAlignResult } from '../EchoAlignResult';
import { PanEchoResult } from '../PanEchoResult';
import { parseEchoSrResultPayload, type EchoSrResultPayload } from '../echoSrContract';
import { resolveModelResultRenderer } from '../modelResultRendererRegistry';
import { isPrinted, reassures } from './currentReport';
import { ECHO_REPORT_CONFIG } from './echoReport';
import fixtures from './__fixtures__/storedReports.json';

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

const both = (texts: Texts) => [[texts.en], [texts.fr]];
const withText = (text: Texts, name: string, value: Texts): Texts => ({
  en: text.en.replace(name, value.en),
  fr: text.fr.replace(name, value.fr),
});

function show(
  name: string,
  result: Json = stored[name],
  measured: EchoSrResultPayload | null = null,
  language = 'en-US'
) {
  mockLanguage = language;
  const [modelName, modelVersion] = name.split(':')[0].split(' ');
  const resolved = resolveModelResultRenderer({ modelName, modelVersion, result });
  const shared = { modelName, modelVersion, status: 'completed', measured } as const;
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
  'conclusion-item',
  'ai-flagged-item',
  'incomplete',
];
const lines = (
  name: string,
  result: Json = stored[name],
  measured: EchoSrResultPayload | null = null
) => ['en-US', 'fr'].map(language => textsOf(show(name, result, measured, language), CONCLUSION));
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

  test('a doubtful normal class keeps its class, in French the one of the report', () => {
    const name = 'PanEcho 1.3.3: normal class less likely than the others';
    const row = stored[name].structuredReport.sections
      .flatMap((section: Json) => section.ai)
      .find((item: Json) => item.key === 'LV systolic function');
    const fr = rowOf(show(name, stored[name], null, 'fr'), row.label.fr);
    expect(fr?.textContent).toContain(row.displayFr);
    expect(fr?.textContent).toContain(row.detail.fr);
    const size = changed(name, result => {
      const rows = result.structuredReport.sections.flatMap((section: Json) => section.ai);
      Object.assign(
        rows.find((item: Json) => item.key === 'LV size'),
        {
          flagged: true,
          detail: { en: 'mild, moderate or severe dilation: 55 %', fr: 'dilatation : 55 %' },
        }
      );
    });
    expect(rowOf(show(name, size), 'LV size')?.textContent).toContain('Normal');
    expect(rowOf(show(name, size), 'LV size')?.textContent).not.toContain('Flagged');
  });

  test('a stenosis grade that the classifier does not call is shown', () => {
    const name = 'EchoAlign 0.1.13: stenosis grade without a call';
    expect(textsOf(show(name), ['as-flagged-grade'])[0]).toContain('moderate');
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

  test.each([PAN_HIGHLIGHTED, 'EchoAlign 0.1.13: stenosis grade without a call'])(
    '%s: no damage to one field of the report gives a normal exam or an error',
    name => {
      const paths: (string | number)[][] = [];
      const walk = (value: unknown, path: (string | number)[]) => {
        paths.push(path);
        if (value && typeof value === 'object') {
          Object.entries(value).forEach(([key, item]) => walk(item, [...path, key]));
        }
      };
      walk(stored[name].structuredReport, ['structuredReport']);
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
      ];
      paths
        .filter(path => !['label', 'title'].includes(String(path[path.length - 2])))
        .forEach((path, index) => {
          const other = others[index % others.length];
          const result = changed(name, copy => {
            const holder = path.slice(0, -1).reduce((value, key) => value[key], copy);
            holder[path[path.length - 1]] = other;
          });
          const container = show(name, result);
          expect(container).not.toBeNull();
          expect([path, reassures(container!.textContent)]).toEqual([path, false]);
        });
    },
    60000
  );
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

test('printed numbers are compared as numbers', () => {
  expect(isPrinted('61.0 %', 60.96)).toBe(true);
  expect(isPrinted('61,0 %', 60.96)).toBe(true);
  expect(isPrinted('2.0 cm', 2)).toBe(true);
  expect(isPrinted('61.0 %', 61.2)).toBe(false);
  expect(isPrinted('—', 61)).toBe(false);
});
