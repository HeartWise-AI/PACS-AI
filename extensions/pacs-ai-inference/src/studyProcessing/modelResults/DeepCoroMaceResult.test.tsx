import React from 'react';
import { render } from '@testing-library/react';
import mockEnglish from '@pacs-ai/extension-core/src/locales/en-US/StudyList.json';
import mockFrench from '@pacs-ai/extension-core/src/locales/fr/StudyList.json';
import mockTest from '@pacs-ai/extension-core/src/locales/test-LNG/StudyList.json';
import { parseDeepCoroMaceResultPayload } from './deepCoroMaceContract';
import { deepCoroMaceResultFixtures, deepCoroMaceResultV110 } from './deepCoroMaceFixtures';
import { DeepCoroMaceResult } from './DeepCoroMaceResult';

const mockI18n = { language: 'en-US', defaults: false };
jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options: Record<string, unknown> = {}) => {
      const strings: Record<string, string> = mockI18n.language === 'fr' ? mockFrench : mockEnglish;
      const text = mockI18n.defaults ? String(options.defaultValue) : (strings[key] ?? key);
      return text.replace(/\{\{(\w+)\}\}/g, (_match, name) => String(options[name]));
    },
    i18n: mockI18n,
  }),
}));

const { validV1 } = deepCoroMaceResultFixtures;

/** The 1.0.x result of these three probabilities. */
function stored(revascularization: number, infarction: number, occlusion: number) {
  const { primary } = validV1.predictions;
  return {
    ...validV1,
    predictions: {
      ...validV1.predictions,
      primary: {
        ...primary,
        urgentRevascularization: {
          ...primary.urgentRevascularization,
          probability: revascularization,
        },
        nonFatalMyocardialInfarction: {
          ...primary.nonFatalMyocardialInfarction,
          probability: infarction,
        },
        completeCoronaryOcclusion: { ...primary.completeCoronaryOcclusion, probability: occlusion },
      },
    },
  };
}

function show(result: unknown, language = 'en-US', defaults = false): HTMLElement {
  Object.assign(mockI18n, { language, defaults });
  return render(<DeepCoroMaceResult payload={parseDeepCoroMaceResultPayload(result)!} />).container;
}

const lines = (container: HTMLElement) =>
  Array.from(container.querySelectorAll('[data-testid="deepcoro-mace-risk"] > *'), node =>
    node.textContent?.replace(/\u00a0/g, ' ')
  );

describe('DeepCoroMaceResult', () => {
  test.each([
    [
      'low',
      [0.081, 0.034, 0.022],
      [
        'Low risk: urgent revascularization, infarction or complete coronary occlusion within 1 year',
        'In validation, 136 of 152 exams in this group had none of these events (NPV 89%)',
        'Overall rate: 29% (75 of 262)',
        'Combined risk score 0.13 (low: below 0.22)',
      ],
      [
        'Risque faible : revascularisation urgente, infarctus ou occlusion coronaire complète à 1 an',
        "En validation, 136 examens sur 152 de ce groupe n'ont eu aucun de ces événements (VPN 89 %)",
        'Taux global : 29 % (75 sur 262)',
        'Score de risque combiné 0,13 (faible : moins de 0,22)',
      ],
    ],
    [
      'intermediate',
      [0.246, 0.118, 0.097],
      [
        'Intermediate risk: urgent revascularization, infarction or complete coronary occlusion within 1 year',
        'In validation, 29 of 62 exams in this group had one of these events (47%)',
        'Overall rate: 29% (75 of 262)',
        'Combined risk score 0.40 (intermediate: 0.22 to below 0.52)',
      ],
      [
        'Risque intermédiaire : revascularisation urgente, infarctus ou occlusion coronaire complète à 1 an',
        'En validation, 29 examens sur 62 de ce groupe ont eu un de ces événements (47 %)',
        'Taux global : 29 % (75 sur 262)',
        'Score de risque combiné 0,40 (intermédiaire : de 0,22 à moins de 0,52)',
      ],
    ],
    [
      'high',
      [0.412, 0.203, 0.231],
      [
        'High risk: urgent revascularization, infarction or complete coronary occlusion within 1 year',
        'In validation, 30 of 48 exams in this group had one of these events (PPV 62%)',
        'Overall rate: 29% (75 of 262)',
        'Combined risk score 0.64 (high: 0.52 or more)',
      ],
      [
        'Risque élevé : revascularisation urgente, infarctus ou occlusion coronaire complète à 1 an',
        'En validation, 30 examens sur 48 de ce groupe ont eu un de ces événements (VPP 62 %)',
        'Taux global : 29 % (75 sur 262)',
        'Score de risque combiné 0,64 (élevé : 0,52 ou plus)',
      ],
    ],
  ])(
    'leads with the %s group and its validation exams',
    (_group, probabilities, english, french) => {
      const result = stored(...(probabilities as [number, number, number]));
      expect(lines(show(result))).toEqual(english);
      expect(lines(show(result, 'en-US', true))).toEqual(english);
      expect(lines(show(result, 'fr'))).toEqual(french);
    }
  );

  test('shows a 1.1.0 result like the 1.0.x result of the same scores', () => {
    for (const language of ['en-US', 'fr']) {
      expect(show(deepCoroMaceResultV110, language).innerHTML).toBe(
        show(validV1, language).innerHTML
      );
    }
  });

  test('lists the four experimental subscores with their validation', () => {
    const rows = (language: string) =>
      Array.from(show(stored(0.412, 0.203, 0.004), language).querySelectorAll('tr'), row =>
        Array.from(row.children, cell => cell.textContent)
      );
    expect(rows('en-US')).toEqual([
      ['Outcome', 'Score', 'Validation AUROC', 'Validation exams with the event'],
      ['Urgent revascularization', '0.41', '0.77', '61 / 262'],
      ['Non-fatal myocardial infarction', '0.20', '0.78', '21 / 262'],
      ['Complete coronary occlusion', '0.004', '0.85', '20 / 262'],
      ['Composite MACE', '0.62', '0.69', '105 / 262'],
    ]);
    expect(rows('fr')).toEqual([
      ['Événement', 'Score', 'AUROC en validation', "Examens de validation avec l'événement"],
      ['Revascularisation urgente', '0,41', '0,77', '61 / 262'],
      ['Infarctus du myocarde non fatal', '0,20', '0,78', '21 / 262'],
      ['Occlusion coronaire complète', '0,004', '0,85', '20 / 262'],
      ['MACE composite', '0,62', '0,69', '105 / 262'],
    ]);
  });

  test('has one caution, and no text of the stored result or 0.5 flag', () => {
    const container = show(validV1);
    expect(container.querySelectorAll('[role="note"]')).toHaveLength(1);
    expect(container.textContent?.match(/Research use only/g)).toHaveLength(1);
    expect(container.textContent).not.toMatch(/threshold|Synthetic|shock|stroke|arrhythmia|death/i);
    expect(container.querySelectorAll('strong')).toHaveLength(0);
  });

  test('has the same strings in every language', () => {
    const own = (strings: object) =>
      Object.entries(strings)
        .filter(([key]) => key.startsWith('ProcessingDeepCoroMace'))
        .map(([key, text]) => [key, (String(text).match(/\{\{\w+\}\}/g) ?? []).sort()]);
    expect(own(mockFrench)).toEqual(own(mockEnglish));
    expect(own(mockTest)).toEqual(own(mockEnglish));
  });
});
