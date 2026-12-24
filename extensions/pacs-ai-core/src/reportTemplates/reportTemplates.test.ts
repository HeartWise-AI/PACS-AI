import en from '../locales/en-US/ReportTemplates.json';
import fr from '../locales/fr/ReportTemplates.json';
import Api from '../pacsAPIAxios';
import repository from '../api/reportTemplatesRepository';
import { reportTemplatesEnabled } from './flag';
import { plainReport, splitLabel } from './reportText';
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
