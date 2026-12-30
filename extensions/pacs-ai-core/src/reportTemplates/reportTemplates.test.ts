import en from '../locales/en-US/ReportTemplates.json';
import fr from '../locales/fr/ReportTemplates.json';
import Api from '../pacsAPIAxios';
import repository from '../api/reportTemplatesRepository';
import { reportTemplatesEnabled } from './flag';
import { carryReport, labelled, plainReport, splitLabel, withoutLabel } from './reportText';
import type { FilledReport } from './types';

jest.mock('../pacsAPIAxios', () => ({ __esModule: true, default: jest.fn() }));

const values = (text: string) => (text.match(/{{\w+}}/g) ?? []).sort();

describe('report templates', () => {
  it('are off unless the deployed configuration turns them on', () => {
    const config = (window as any).config;
    for (const [value, expected] of [
      [undefined, false],
      [{}, false],
      [{ enabled: false }, false],
      [{ enabled: 'maybe' }, false],
      [{ enabled: true }, true],
      [{ enabled: 'true' }, true],
    ] as const) {
      (window as any).config = { reportTemplates: value };
      expect(reportTemplatesEnabled()).toBe(expected);
    }
    (window as any).config = config;
  });

  it('have the same strings in English and French', () => {
    expect(Object.keys(fr).sort()).toEqual(Object.keys(en).sort());
    Object.entries(en).forEach(([key, text]) =>
      expect([key, values((fr as Record<string, string>)[key])]).toEqual([key, values(text)])
    );
  });

  it('split a sentence into label and value like the server', () => {
    expect(splitLabel({ fr: 'IVA : sévère ~80 %.', en: 'LAD: severe ~80%.' })).toEqual({
      label: { fr: 'IVA', en: 'LAD' },
      text: { fr: 'sévère ~80 %', en: 'severe ~80%' },
    });
    expect(splitLabel({ fr: 'Maladie d’un vaisseau.', en: 'One: vessel.' }).label).toBeNull();
    expect(splitLabel({ fr: 'A. B : c', en: 'A. B: c' }).label).toBeNull();
  });

  it('keep an edit on its own line when the report is filled again', () => {
    const line = (id: string, fr: string) => ({ id, text: { fr, en: fr } });
    const filled = (...sentences: unknown[]) => ({ sections: [{ id: 's', sentences }] }) as never;
    // Two lines that read the same are still two lines.
    const before = filled(line('s.1', 'x'), line('s.2', 'à préciser'), line('s.3', 'à préciser'));
    const after = filled(line('s.1', 'à préciser'), line('s.2', 'à préciser'), line('s.3', 'y'));
    const next = carryReport(before, after, { 's/s.1': 'first', 's/s.3': 'third' });
    // The line that is no longer there stays for the words of the user.
    expect(next.edits).toEqual({ 's/s.2': 'third', 's/kept.s.1': 'first' });
    expect(next.held).toEqual(['s/kept.s.1']);
    // Filled again, nothing is lost and nothing is there twice.
    const again = carryReport(next.report, before, next.edits, next.held);
    expect(again.edits).toEqual({ 's/s.3': 'third', 's/kept.s.1': 'first' });
    expect(again.report.sections[0].sentences).toHaveLength(4);
    // A line the user took out has no words to keep.
    expect(carryReport(before, after, { 's/s.1': '' })).toMatchObject({ edits: {}, held: [] });
  });

  it('print the short text of the registry beside the label', () => {
    const sentence = {
      fr: 'IVA : IVA moyenne modérée ~60 % (signalée par le modèle, à vérifier).',
      en: 'LAD: mid LAD moderate ~60% (flagged by the model, to verify).',
    };
    const shortText = {
      fr: 'moyenne modérée ~60 % (signalée par le modèle, à vérifier)',
      en: 'mid moderate ~60% (flagged by the model, to verify)',
    };
    expect(labelled({ sentence, shortText }, 'en')).toEqual({
      label: 'LAD',
      text: 'mid moderate ~60%',
    });
    // An older registry has none.
    expect(labelled({ sentence }, 'fr')).toEqual({
      label: 'IVA',
      text: 'moyenne modérée ~60 %',
    });
    expect(labelled({ sentence, shortText: null }, 'en').text).toContain('mid LAD moderate');
    // Without a label beside it, the short text would not say of which vessel.
    const unnamed = { fr: 'IVA moyenne modérée.', en: 'Mid LAD moderate.' };
    expect(labelled({ sentence: unnamed, shortText }, 'fr')).toEqual({
      label: '',
      text: 'IVA moyenne modérée',
    });
  });

  it('do not say the name of a vessel twice', () => {
    for (const [label, text, expected] of [
      [
        'IVA',
        'IVA proximale sévère ~80 %, puis IVA moyenne légère ~40 %',
        'proximale sévère ~80 %, puis moyenne légère ~40 %',
      ],
      ['Tronc commun', 'tronc commun sévère ~50 %', 'sévère ~50 %'],
      [
        'Cx',
        'Cx moyenne sévère ~80 % ; OM1 légère ~40 %',
        'moyenne sévère ~80 % ; OM1 légère ~40 %',
      ],
      // Only when the text starts with it: elsewhere the name carries the meaning.
      [
        'IVA',
        'IVA occluse, collatérales de la CD vers IVA distale',
        'occluse, collatérales de la CD vers IVA distale',
      ],
      ['CD', 'CDP légère ~40 %', 'CDP légère ~40 %'],
      ['LAD', 'prox LAD severe ~80%', 'prox LAD severe ~80%'],
      ['IVA', 'IVA', 'IVA'],
      ['', 'IVA', 'IVA'],
      // One colon, that of the label.
      ['Tronc commun', 'tronc commun : sténose signalée', 'sténose signalée'],
      ['Left main', 'left main: stenosis flagged', 'stenosis flagged'],
    ]) {
      expect(withoutLabel(label, text)).toBe(expected);
    }
  });

  it('copy as plain text, with the edits and without the removed lines', () => {
    const sentence = (id: string, text: string, label?: string) => ({
      id,
      text: { fr: `${text} fr`, en: text },
      ...(label ? { label: { fr: `${label} fr`, en: label } } : {}),
      state: 'written' as const,
      source: { kind: 'model' as const },
      sources: [],
    });
    const report = {
      template: { id: 't', name: { fr: 'Coro', en: 'Angiogram' }, dotPhrase: '.coro', version: 1 },
      sections: [
        {
          id: 'a',
          title: { fr: 'Résultats', en: 'Findings' },
          sentences: [sentence('1', 'severe', 'LAD'), sentence('2', 'x')],
        },
        { id: 'b', title: { fr: 'Fin', en: 'End' }, sentences: [sentence('1', 'y')] },
      ],
      pending: [],
      omitted: [],
    } as unknown as FilledReport;
    expect(plainReport(report, {}, 'fr')).toBe(
      'Coro\n\nRésultats\nLAD fr : severe fr\nx fr\n\nFin\ny fr'
    );
    expect(plainReport(report, { 'a/2': 'mine', 'b/1': '' }, 'en')).toBe(
      'Angiogram\n\nFindings\nLAD: severe\nmine'
    );
  });

  it('keep what the server says about a refused request', async () => {
    (Api as unknown as jest.Mock).mockReturnValue({
      post: jest.fn().mockRejectedValue({
        response: { status: 409, data: { errorCode: 'X', data: { usedBy: { fr: 'a', en: 'b' } } } },
      }),
      get: jest.fn().mockResolvedValue({ data: { data: null } }),
    });
    await expect(repository.Duplicate('builtin-coro', { fr: 'a', en: '' }, '.a')).rejects.toEqual({
      status: 409,
      errorCode: 'X',
      data: { usedBy: { fr: 'a', en: 'b' } },
    });
    await expect(repository.List()).resolves.toEqual([]);
  });
});
