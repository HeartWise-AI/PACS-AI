import { readdirSync, readFileSync } from 'fs';
import path from 'path';
import { inLanguage, labelled, modelWords, plainReport } from '../reportTemplates/reportText';
import library from '../reportTemplates/testUtils/library.json';
import type { ElementWords, FilledReport } from '../reportTemplates/types';
import {
  SEGMENT_NAMES,
  withoutModelFlag,
  withoutModelFlagIn,
  withoutModelFlagInAnswer,
} from './modelFlag';

const EN = 'flagged by the model, to verify';
const FR = 'signalée par le modèle, à vérifier';
const FLAG_WORDS =
  /flagged\s+by\s+the\s+model(?!s)|signal(?:é|\\u00e9)e?s?\s+par\s+le\s+mod(?:è|\\u00e8)le/i;

const CHECK = 'flagged by the model, to check';
const MASC = 'signalé par le modèle, à vérifier';
const PLURAL = 'signalées par le modèle, à vérifier';
const MASC_PLURAL = 'signalés par le modèle, à vérifier';

describe('text stored with the flag of the model', () => {
  // The values of the dictionaries of pacs-ai-backend 1f16ae64, the same files in both models.
  it('knows exactly the names of the segments of the models', () => {
    const backend = {
      NAME_EN:
        'left main|prox LAD|mid LAD|dist LAD|D1|D2|prox LCx|mid LCx|dist LCx|OM1|OM2|ramus|prox RCA|mid RCA|dist RCA|PDA|PL',
      NAME_FR:
        'tronc commun|IVA proximale|IVA moyenne|IVA distale|D1|D2|Cx proximale|Cx moyenne|Cx distale|OM1|OM2|ramus|CD proximale|CD moyenne|CD distale|IVP|RVG',
      SEGMENT_NAMES:
        'Proximal RCA|Mid RCA|Distal RCA|PDA|Posterolateral|Left main|Proximal LAD|Mid LAD|Distal LAD|First diagonal|Second diagonal|Proximal LCx|Mid LCx|Distal LCx|First obtuse marginal|Second obtuse marginal|Ramus (bisector)|Posterior left ventricular',
      SEGMENT_NAMES_FR:
        'CD proximale|CD moyenne|CD distale|IVP|RVG (postérolatérale)|Tronc commun|IVA proximale|IVA moyenne|IVA distale|Première diagonale|Deuxième diagonale|Cx proximale|Cx moyenne|Cx distale|Première marginale|Deuxième marginale|Ramus (bissectrice)|Ventriculaire gauche postérieure',
      SHORT:
        'Prox RCA|Mid RCA|Dist RCA|PDA|PL|Left main|Prox LAD|Mid LAD|Dist LAD|D1|D2|Prox LCx|Mid LCx|Dist LCx|OM1|OM2|Ramus|PLV',
      SHORT_FR:
        'CD prox|CD moy|CD dist|IVP|RVG|Tronc commun|IVA prox|IVA moy|IVA dist|D1|D2|Cx prox|Cx moy|Cx dist|OM1|OM2|Ramus|VGP',
    };
    expect([...SEGMENT_NAMES].sort()).toEqual(
      [...new Set(Object.values(backend).flatMap(names => names.split('|')))].sort()
    );
    expect(new Set(SEGMENT_NAMES).size).toBe(SEGMENT_NAMES.length);
  });

  it.each([
    // A: what final_reading.py wrote (invented findings).
    [`left main mild ~20% (${EN})`, 'left main mild ~20%'],
    [`tronc commun léger ~20 % (${MASC})`, 'tronc commun léger ~20 %'],
    [`OM1, OM2 légères ~20 % (${PLURAL}).`, 'OM1, OM2 légères ~20 %.'],
    [`OM1, ramus légers à modérés ~40 % (${MASC_PLURAL})`, 'OM1, ramus légers à modérés ~40 %'],
    [
      `Final reading: Left main: left main mild ~20% (${EN}). LAD: mid LAD critical ~90%, then dist LAD mild ~20% (${EN}); D1 mild to moderate ~40% (${EN}), D2 mild ~25% (${EN}).\nRCA: PDA severe ~70%.`,
      'Final reading: Left main: left main mild ~20%. LAD: mid LAD critical ~90%, then dist LAD mild ~20%; D1 mild to moderate ~40%, D2 mild ~25%.\nRCA: PDA severe ~70%.',
    ],
    [
      `IVA : IVA moyenne critique ~90 %, puis IVA distale légère ~20 % (${FR}) ; D1 légère à modérée ~40 % (${FR}), D2 légère ~20 % (${FR}) ; atteinte légère ailleurs.`,
      'IVA : IVA moyenne critique ~90 %, puis IVA distale légère ~20 % ; D1 légère à modérée ~40 %, D2 légère ~20 % ; atteinte légère ailleurs.',
    ],
    [`<dd>dist LAD mild ~20% (${EN}); D1`, '<dd>dist LAD mild ~20%; D1'],
    [`D1 légère ~20\u00a0% (${FR})`, 'D1 légère ~20\u00a0%'],
    // The short text of study-service, beside the name of the vessel.
    [
      `prox moderate ~50%, then mid moderate ~65% (${EN})`,
      'prox moderate ~50%, then mid moderate ~65%',
    ],
    [
      `proximale modérée ~50 %, puis moyenne légère ~20 % (${FR})`,
      'proximale modérée ~50 %, puis moyenne légère ~20 %',
    ],
    [`mild ~20% (${EN})`, 'mild ~20%'],
    [`LAD 70% (${EN}). · 2 citations`, 'LAD 70%. · 2 citations'],
    // A: what the chat wrote.
    [
      `Left main stenosis 27 % (mild, ${CHECK}) (DeepCORO-JEPA).`,
      'Left main stenosis 27 % (mild) (DeepCORO-JEPA).',
    ],
    [`left main 27% (mild, ${CHECK}); Severe`, 'left main 27% (mild); Severe'],
    [
      `Sténose de la Cx proximale 42 % (légère à modérée, ${FR}) ; x`,
      'Sténose de la Cx proximale 42 % (légère à modérée) ; x',
    ],
    [`Sténose du tronc commun 27 % (légère, ${FR})`, 'Sténose du tronc commun 27 % (légère)'],
    [
      `Left main stenosis (27 %, mild, ${CHECK}), Proximal LAD`,
      'Left main stenosis (27 %, mild), Proximal LAD',
    ],
    [`Mild to moderate stenosis, 35%, ${CHECK}`, 'Mild to moderate stenosis, 35%'],
    // Only beside a percentage.
    [`D1 mild ~20% (${EN})\r\nramus (${EN})`, `D1 mild ~20%\r\nramus (${EN})`],
    [`Mild stenosis, 35%, ${CHECK}\r\nx`, 'Mild stenosis, 35%\r\nx'],
  ])('is cleaned in the shapes of the writers: %s', (stored, shown) => {
    expect(withoutModelFlag(stored)).toBe(shown);
    expect(withoutModelFlag(shown)).toBe(shown);
  });

  it.each([
    '',
    'Possible stent flagged by the model: mid LAD, to verify (half are false).',
    'Stent possible : à vérifier',
    'thrombus signalé : IVA moyenne ; CTO signalée : CD distale',
    // Brackets with more in them.
    `mid RCA mild ~40% (calcified; ${EN}), then dist RCA occluded`,
    `légère ~10 % (calcifiée ; ${FR}) ; OM2`,
    `mid LCx ~40% (mild to moderate; ${EN}); D1`,
    `D1 (moderate calcification; ${EN})`,
    `D1 (calcification modérée ; ${FR})`,
    `Left main (low quality; ${EN})`,
    `Tronc commun (qualité faible ; ${MASC})`,
    `Ramus (probability 65%; ${EN})`,
    `OM1 (probabilité 65 % ; ${FR})`,
    `LCx severe ~80% (left main, calcified; ${EN})`,
    `IVA sévère ~80 % (tronc commun, calcifié ; ${MASC})`,
    `LCx 40% (left main, ${EN})`,
    `Cx 40 % (tronc commun, ${MASC})`,
    `D1 (${EN}; calcified)`,
    `D1 *(${EN}; calcified)*`,
    `D1 mild ~20% (${EN} and calcified)`,
    `tronc commun léger (calcifié ; ${MASC})`,
    // Negations, thresholds and decimals.
    `Left main not severe (${EN})`,
    `Left main not severe ~80% (${EN})`,
    `Tronc commun non sévère (${MASC})`,
    `Cx pas d'atteinte sévère (${FR})`,
    `Left main non-severe (${EN})`,
    `Left main non-severe ~40% (${EN})`,
    `Left main no ≥50% stenosis (${EN})`,
    `Left main <45% (${EN})`,
    `Left main < 45% (${EN})`,
    `Left main ≥ 45% (${EN})`,
    `Left main under 45% (${EN})`,
    `IVA <50 % (${FR})`,
    `IVA moins de 50 % (${FR})`,
    `Ramus 0.4% (${EN})`,
    `ramus 0,4 % (${MASC})`,
    `ramus 0, 4 % (${MASC})`,
    `Ramus 42.5% (${EN})`,
    `Ramus 0% (${EN})`,
    `Ramus 140% (${EN})`,
    `Ramus probability 65% (${EN})`,
    `D1 0 % (normal, ${CHECK})`,
    `D1 < 42 % (mild, ${CHECK})`,
    `Left main stenosis 27 % (mild, ${CHECK}; low quality)`,
    `Left main stenosis 27 % (mild, ${CHECK}`,
    `Left main stenosis (27 %, mild, ${CHECK}; low quality)`,
    // A segment without a percentage: its finding may not be a stenosis.
    `ramus (${EN})`,
    `Left main: left main (${EN}).`,
    `tronc commun (${MASC})`,
    `1. Left main (${EN})`,
    `2) Tronc commun (${MASC})`,
    `D1, D2 (${PLURAL})`,
    `OM1, ramus (${MASC_PLURAL}) ; D1`,
    `Mid LAD severe ~80%. Left main (${EN}).`,
    `IVA moyenne sévère ~80 %. OM1 (${FR}).`,
    `OM1 severe ~80%, ramus (${EN})`,
    `Cx moyenne sévère ~80 %, OM1 (${FR})`,
    `Ramus (bisector) (${EN}); LAD normal`,
    `Proximal LAD (aneurysm); mid LAD (${EN})`,
    `1. LAD (aneurysm)\n2. Left main (${EN})`,
    `LAD (thrombus)\nmid LAD (${EN})`,
    `D1 (possible stent); D2 (${EN})`,
    `LAD (FFR 0.76 abnormal). Mid LAD (${EN}).`,
    `D1 (moderate calcification; ${EN}); D2 (${EN})`,
    `IVA proximale (anévrisme) ; IVA moyenne (${FR})`,
    `D1 (calcification modérée ; ${FR}) ; D2 (${FR})`,
    `D1, (${EN}) D2 severe ~80%`,
    `Left main: (${EN}) mid LAD severe ~80%`,
    `Tronc commun : (${MASC}) IVA moyenne sévère ~80 %`,
    `Mid LAD aneurysm (${EN})`,
    `Aneurysm: mid LAD (${EN})`,
    `Aneurysms:\nmid LAD (${EN})`,
    `Anévrisme de l'IVA moyenne (${MASC})`,
    `LAD predicted FFR 0.76 abnormal (${EN})`,
    `FFR prédite IVA anormale (${FR})`,
    `Severe proximal ascending aortic aneurysm (${EN})`,
    `Severe mid-ventricular hypokinesia (${EN})`,
    `Hypokinésie sévère de la paroi moyenne (${FR})`,
    `Aorte proximale (${FR})`,
    `LAD thrombus (${EN})`,
    `x: left main (${EN}`,
    // Both, or only the second?
    `D1, D2 (${EN})`,
    `D1, D2 (${FR})`,
    `OM1 (${PLURAL})`,
    // A segment or a word that the models do not write so.
    `LAD severe ~80% LVp (${EN})`,
    `| LAD severe ~80% | Posterior LV (${EN}) |`,
    `IVA moyenne sévère ~80 % ou postéro-latérale (${FR})`,
    `LAD severe ~80% and left main (${EN})`,
    `IVA sévère ~80 % et Cx (${FR})`,
    `prox severe ~80%, then mid (${EN})`,
    `Mild ~20% mid LAD (${EN})`,
    `Sténose modérée ~50 % de l'IVA moyenne (${FR})`,
    `tronc commun léger (${MASC})`,
    `OM1, ramus légers (${MASC_PLURAL})`,
    `left main mild (${EN})`,
    `Mild to moderate (${EN}); model estimate 37`,
    `Left main (segment 5) (${EN})`,
    // Without the brackets of the flag.
    `OM1 40 %, ${FR} ; D1`,
    `Left main (segment 5): ${EN}`,
    `Left main (segment 5), ${EN}`,
    `Cx (segment 11), ${FR}`,
    `Obtuse marginal (OM 1), ${EN}`,
    `Left main, ${EN}; LAD normal`,
    `OM1, ${FR} ; Cx normale`,
    `D1 ~20%; ${EN}`,
    `Left main: left main ${EN}`,
    `Cx : ramus ${MASC}`,
    `17 segments: 3 severe, ${EN}`,
    '17 segments: 3 severe, 1 flagged by the model (to verify); sum 3.6',
    'LCx 55 % (moderate, flagged by the model); other',
    // Words of a user.
    `Confirm mid LAD lesion (${EN}) with FFR`,
    `Lésion Cx (${FR}) à confirmer`,
    // Other words about a SYNTAX score, and the count of the vessels.
    `SYNTAX ≥ 23 (${EN}; model's estimate 22.9)`,
    `<dd>SYNTAX &ge; 23 (${EN}; model's estimate 22.9)</dd>`,
    `SYNTAX score 23 or more, ${EN}`,
    `SYNTAX score 43 or more (${EN}).`,
    `Low (under 23), ${EN}`,
    `Two-vessel coronary artery disease (LAD, RCA). Lesion ${EN}, not counted: LCx.`,
    `Lésion ${FR}, non\u00a0comptée : Cx.`,
    // The legend, and other ways to write the letters and the spaces.
    `<span>Flagged by the model, to verify: shown below 70% · Signalée par le modèle, à vérifier</span>`,
    `garde le mot de son % avec la mention «&nbsp;${FR}&nbsp;».`,
    `keeps its word, followed by “${EN}”. Next`,
    '<dd>IVA moyenne s&eacute;v&egrave;re ~80 % (signal&eacute;e par le mod&egrave;le, &agrave; v&eacute;rifier)</dd>',
    `<b>~20 %</b> (${FR}) ; D1`,
    `D1 mild ~20%  (${EN})`,
    `D1 mild ~20%\n(${EN})`,
    `**LCx 42 %** *(${EN})*, D1`,
  ])('comes back as it is in any other text: %s', text => {
    expect(withoutModelFlag(text)).toBe(text);
  });

  // What DeepCORO-SYNTAX 6.2.0 stores (logic.py `_class_sentence`, CLASS_EN, CLASS_FR, its facts),
  // and what study-service wrote before 2026-12-29.
  it.each([
    [
      `Score SYNTAX de 23 ou plus (${MASC}). Score estimé : 26,7 (gauche 19,5 + droite 7,2).`,
      'Signalé pour SYNTAX ≥ 23, à vérifier. Score estimé : 26,7 (gauche 19,5 + droite 7,2).',
    ],
    [
      `SYNTAX score 23 or more (${EN}). Estimated score: 26.7 (left 19.5 + right 7.2).`,
      'Flagged for SYNTAX ≥ 23, to verify. Estimated score: 26.7 (left 19.5 + right 7.2).',
    ],
    [
      `<strong>Score SYNTAX de 33 ou plus (${MASC}). Score estimé : 33,0 (gauche 24,1 + droite 8,9).</strong> Dans le test`,
      '<strong>Signalé pour SYNTAX ≥ 33, à vérifier. Score estimé : 33,0 (gauche 24,1 + droite 8,9).</strong> Dans le test',
    ],
    [
      `DeepCORO-SYNTAX (modified SYNTAX score): SYNTAX score 33 or more (${EN}). Estimated score: 33.0 (left 24.1 + right 8.9).`,
      'DeepCORO-SYNTAX (modified SYNTAX score): Flagged for SYNTAX ≥ 33, to verify. Estimated score: 33.0 (left 24.1 + right 8.9).',
    ],
    [`Intermediate (23–32), ${EN}`, 'Intermediate (23–32), to verify'],
    [`High (33 or more), ${EN}`, 'High (33 or more), to verify'],
    [`Intermédiaire (23 à 32), ${MASC}`, 'Intermédiaire (23 à 32), à vérifier'],
    [`Élevé (33 ou plus), ${MASC}`, 'Élevé (33 ou plus), à vérifier'],
    [
      `Estimated SYNTAX score: ~26.7 points; screening: 23 or more, ${EN}.`,
      'Estimated SYNTAX score: ~26.7 points; screening: flagged for SYNTAX ≥ 23, to verify.',
    ],
    [
      `Catégorie SYNTAX, tête de sévérité : 1 à 22 ; dépistage : 33 ou plus, ${MASC}.`,
      'Catégorie SYNTAX, tête de sévérité : 1 à 22 ; dépistage : signalé pour SYNTAX ≥ 33, à vérifier.',
    ],
    [
      `from 16.18: 23 or more, ${EN}; from 26.38: 33 or more, ${EN}. Both`,
      'from 16.18: flagged for SYNTAX ≥ 23, to verify; from 26.38: flagged for SYNTAX ≥ 33, to verify. Both',
    ],
    [
      `Estimated SYNTAX score: at least 23 (model's estimate 18.9); ${EN}.`,
      "Estimated SYNTAX score: at least 23 (model's estimate 18.9); flagged for SYNTAX ≥ 23, to verify.",
    ],
    [
      `Score SYNTAX estimé : au moins 23 (somme du modèle 19,0) ; ${MASC}.`,
      'Score SYNTAX estimé : au moins 23 (somme du modèle 19,0) ; signalé pour SYNTAX ≥ 23, à vérifier.',
    ],
  ])('says a positive SYNTAX screen in the words of the owner: %s', (stored, shown) => {
    expect(withoutModelFlag(stored)).toBe(shown);
    expect(withoutModelFlag(shown)).toBe(shown);
    expect(shown).not.toMatch(/signalé par le modèle|flagged by the model/);
    expect(withoutModelFlagIn({ predictions: { text: stored } })).toEqual({
      predictions: { text: shown },
    });
  });

  // The only difference: the bracket goes after a percentage.
  it.each([
    [EN, ['Left main', 'mid LAD', 'OM1', 'LAD', 'Aneurysm', 'not', 'Ramus (bisector)']],
    [FR, ['Tronc commun', 'IVA moyenne', 'OM1', 'Cx', 'Anévrisme', 'pas de', 'ramus']],
  ])('changes nothing else in any order of findings: %s', (flag, names) => {
    const isFrench = flag === FR;
    const bracket = ` (${flag})`;
    const values = isFrench
      ? ['', ' sévère ~80 %', ' légère', ' <45 %', ' 42,5 %', ' 40 %', ' (calcifiée)', ' ~20 % x']
      : ['', ' severe ~80%', ' mild', ' <45%', ' 42.5%', ' 40%', ' (calcified)', ' ~20% x'];
    const flags = [bracket, '', ` (x; ${flag})`, `, ${flag}`, ` ${flag}`];
    const findings = names.flatMap(name =>
      values.flatMap(value => flags.map(form => `${name}${value}${form}`))
    );
    // Every way that the brackets of a text may be shown.
    const isAllowed = (text: string, shown: string) => {
      const parts = text.split(bracket);
      let ends = shown.startsWith(parts[0]) ? [parts[0].length] : [];
      parts.slice(1).forEach((part, index) => {
        const before = parts[index];
        const options = [bracket];
        if (/(?:^|[ ~])[1-9]\d? ?%$/.test(before) && !/[<>≤≥,.]\s?\d+ ?%$/.test(before)) {
          options.push('');
        }
        ends = ends.flatMap(end =>
          options
            .filter(option => shown.startsWith(option + part, end))
            .map(option => end + option.length + part.length)
        );
      });
      return ends.includes(shown.length);
    };
    const wrong: string[] = [];
    let changed = 0;
    findings.forEach((finding, index) => {
      for (const joint of [
        '; ',
        ' ; ',
        ', ',
        '. ',
        ', then ',
        ', puis ',
        '\n',
        '\n2. ',
        ' - ',
        ': ',
      ]) {
        for (const step of [1, 7, 38, 101]) {
          const text = [0, step, 2 * step]
            .map(i => findings[(index + i) % findings.length])
            .join(joint);
          const shown = withoutModelFlag(text);
          changed += shown === text ? 0 : 1;
          if (!isAllowed(text, shown) || withoutModelFlag(shown) !== shown) {
            wrong.push(`${text} -> ${shown}`);
          }
        }
      }
    });
    expect(wrong.slice(0, 5)).toEqual([]);
    expect(changed).toBeGreaterThan(500);
  });

  it('takes the time of the length of the text', () => {
    const started = Date.now();
    withoutModelFlag(`${' '.repeat(200_000)}flagged${' '.repeat(200_000)}`);
    expect(withoutModelFlag(`D1 1% (${EN}); `.repeat(20_000))).toBe('D1 1%; '.repeat(20_000));
    withoutModelFlag(`ramus (${EN}); `.repeat(20_000));
    withoutModelFlag(`by the model${'('.repeat(100_000)}${'D1, '.repeat(50_000)}`);
    expect(Date.now() - started).toBeLessThan(2000);
  });

  const long = (part: string) => part.repeat(Math.ceil(200_000 / part.length));

  it.each([
    ['texts of JSON that never end', () => withoutModelFlagIn(long('"\\a')), null],
    ['the same in brackets', () => withoutModelFlagIn(`["\\a${long('\\"\\a')}`), null],
    [
      'a JSON text full of escapes',
      () => withoutModelFlagIn(`{"a":"${long('\\"\\\\a')}; D1 ~20% (${EN})"}`),
      `{"a":"${long('\\"\\\\a')}; D1 ~20%"}`,
    ],
    [
      'spaces after a JSON text',
      () => withoutModelFlagIn(`["a"${long(' ')},"b"${long(' ')}]`),
      null,
    ],
    ['cards that never end', () => withoutModelFlagInAnswer(long('```cardio-card\n')), null],
    ['cards with no line', () => withoutModelFlagInAnswer(long('```cardio-card \t')), null],
    [
      'line breaks in a card',
      () => withoutModelFlagInAnswer(`\`\`\`cardio-card\n${long('\r\n')}`),
      null,
    ],
    ['cards that end', () => withoutModelFlagInAnswer(long('```cardio-card\n{}\n```\n')), null],
    ['names in a text', () => withoutModelFlag(`by the model ${long('then mid LAD ')}`), null],
  ])('takes less than 200 ms for 200,000 characters: %s', (_name, clean, expected) => {
    const started = performance.now();
    const shown = clean();
    expect(performance.now() - started).toBeLessThan(200);
    if (expected !== null) {
      expect(shown === expected).toBe(true);
    }
  });

  it('is cleaned anywhere in a stored result, and any other result is the same object', () => {
    const other = { a: [1, null, { b: 'x' }] };
    expect(withoutModelFlagIn(other)).toBe(other);
    const stored = { lines: [{ en: `D1 ~20% (${EN})`, pct: 20 }], other };
    expect(withoutModelFlagIn(stored)).toEqual({ lines: [{ en: 'D1 ~20%', pct: 20 }], other });
    expect(stored.lines[0].en).toContain(EN);
  });

  it('is cleaned in a JSON document stored as a text, which stays the same document', () => {
    const escaped = '(signal\\u00e9e par le mod\\u00e8le, \\u00e0 v\\u00e9rifier)';
    const stored = `{"a": 1.0, "Cx": "l\\u00e9g\\u00e8re ~20 % ${escaped}", "b": ["x\\"y"], "c": "l\\u00e9g\\u00e8re"}`;
    const cleaned = withoutModelFlagIn({ diagnosis: stored }).diagnosis;
    expect(cleaned).toBe(
      '{"a": 1.0, "Cx": "légère ~20 %", "b": ["x\\"y"], "c": "l\\u00e9g\\u00e8re"}'
    );
    expect(withoutModelFlagIn(cleaned)).toBe(cleaned);
    expect(withoutModelFlagIn(`{not JSON; D1 ~20% (${EN})`)).toBe('{not JSON; D1 ~20%');
  });

  it('is cleaned in a card with other line breaks, and in one that cannot be read', () => {
    const fence = (body: string) => `\`\`\`cardio-card\r\n${body}\r\n\`\`\``;
    expect(
      withoutModelFlagInAnswer(
        fence('{"a":"D1 ~20 % (signal\\u00e9e par le mod\\u00e8le, \\u00e0 v\\u00e9rifier)"}')
      )
    ).toBe(fence('{"a":"D1 ~20 %"}'));
    expect(withoutModelFlagInAnswer(fence(`{"a":"D1 ~20% (${EN})`))).toBe(fence('{"a":"D1 ~20%'));
  });

  it('is cleaned in the Markdown and the cards of an answer', () => {
    const card = (body: string) => `\n\n\`\`\`cardio-card\n${body}\n\`\`\`\n\n`;
    const answer = (flag: string, body: string) => `D1 ~20%${flag}${card(body)}D2 ~30%${flag}`;
    expect(withoutModelFlagInAnswer(answer(` (${EN})`, `{"body":"D1 1% (${EN})"}`))).toBe(
      answer('', '{"body":"D1 1%"}')
    );
  });
});

describe('a report template filled by a server that still sends the flag', () => {
  const words: ElementWords[] = [];
  const collect = (value: unknown): void => {
    if (value && typeof value === 'object') {
      if ('sentence' in value) {
        words.push(value as ElementWords);
      }
      Object.values(value).forEach(collect);
    }
  };
  collect(library);

  it('shows the lines of the vessels of the registry without it', () => {
    expect(JSON.stringify(words)).toMatch(FLAG_WORDS);
    for (const language of ['en', 'fr'] as const) {
      const shown = words.map(item => labelled(item, language).text);
      // Only the list of the segments, whose brackets say more, and the count of the vessels.
      const left = shown.filter(text => FLAG_WORDS.test(text));
      expect(left).toHaveLength(2);
      expect(left[0]).toContain(
        { en: `(mild to moderate; ${EN})`, fr: `légère à modérée ; ${FR})` }[language]
      );
      expect(left[1]).toMatch(/, not counted: LCx|, non comptée : Cx/);
    }
    expect(words.map(item => labelled(item, 'fr').text)).toContain(
      'proximale modérée ~50 %, puis moyenne légère à modérée ~40 % ; OM1 modérée ~65 %'
    );
  });

  it('is copied without it, and keeps what the user wrote', () => {
    const text = { fr: `légère ~20 % (${FR})`, en: `mild ~20% (${EN})` };
    const label = { fr: 'Cx', en: 'LCx' };
    const source = { kind: 'model' };
    const sentences = ['a', 'b'].map(id => ({ id, label, text, state: 'written', source }));
    const report = {
      template: { name: { fr: 'Coro', en: 'Angio' } },
      sections: [{ id: 's', title: { fr: 'Résultats', en: 'Findings' }, sentences }],
    } as unknown as FilledReport;
    expect(plainReport(report, { 's/b': `à moi (${FR})` }, 'fr')).toBe(
      `Coro\n\nRésultats\nCx : légère ~20 %\nCx : à moi (${FR})`
    );
    expect(modelWords(text, 'en')).toBe('mild ~20%');
  });

  const shownAs = (sentence: Record<string, unknown>) =>
    plainReport(
      {
        template: { name: { en: '' } },
        sections: [{ id: 's', title: { en: '' }, sentences: [{ id: 'a', ...sentence }] }],
      } as unknown as FilledReport,
      {},
      'en'
    ).trim();
  const typed = `Confirm the mid LAD lesion ~60% (${EN}) with FFR`;

  it.each([
    ['an answer', { source: { kind: 'question' }, sources: [{ kind: 'question' }] }],
    ['a labelled answer', { label: { en: 'Plan' }, source: { kind: 'question' }, sources: [] }],
    ['the text of a template', { source: { kind: 'text' }, sources: [{ kind: 'text' }] }],
    // The source of a line is that of the model when it has one.
    [
      'an answer beside a value',
      { source: { kind: 'model' }, sources: [{ kind: 'model' }, { kind: 'question' }] },
    ],
    ['a text beside a value', { source: { kind: 'model' }, sources: [{ kind: 'model' }] }],
    ['a text beside a rule', { source: { kind: 'rule' }, sources: [{ kind: 'rule' }] }],
  ])('keeps the words of the user: %s', (_name, sentence) => {
    expect(shownAs({ ...sentence, text: { en: typed } })).toContain(typed);
  });

  it.each([
    ['model', `SYNTAX score 23 or more (${EN}). Estimated score: 23.0 (left 16.8 + right 6.2).`],
    ['rule', `Two-vessel disease (LAD, RCA). Lesion ${EN}, not counted: LCx.`],
  ])('keeps a line without a label, which can hold words of the user: %s', (kind, text) => {
    const source = { kind };
    expect(
      shownAs({ label: { en: '', fr: '' }, source, sources: [source], text: { en: text } })
    ).toBe(text);
  });

  it('keeps the names that a user gave', () => {
    expect(inLanguage({ en: typed }, 'en')).toBe(typed);
  });
});

describe('the words of the viewer', () => {
  const root = path.resolve(__dirname, '../../../..');
  // What older versions of the models stored, given to tests.
  const isInput = (file: string) =>
    /\.test\.|[\\/](?:testUtils|__fixtures__|__mocks__)[\\/]|Fixtures\.|Samples\.json$|Cases\.json$/.test(
      file
    ) ||
    // These know the words to remove them, and to compare stored lines.
    /[\\/](?:modelFlag|coronaryReading)\.ts$/.test(file);
  const filesOf = (folder: string): string[] =>
    readdirSync(folder, { withFileTypes: true }).flatMap(entry => {
      const file = path.join(folder, entry.name);
      if (entry.isDirectory()) {
        return ['node_modules', 'dist'].includes(entry.name) ? [] : filesOf(file);
      }
      return /\.(?:[jt]sx?|json|html)$/.test(entry.name) && !isInput(file) ? [file] : [];
    });

  it('never say that a lesion or a score is flagged by the model, to verify', () => {
    const files = readdirSync(path.join(root, 'extensions'))
      .filter(name => name.startsWith('pacs-ai-'))
      .flatMap(name => filesOf(path.join(root, 'extensions', name)));
    expect(files.length).toBeGreaterThan(300);
    expect(files.some(file => file.endsWith(path.join('fr', 'StudyList.json')))).toBe(true);
    const found = files.filter(file => FLAG_WORDS.test(readFileSync(file, 'utf8')));
    expect(found.map(file => path.relative(root, file))).toEqual([]);
  });
});
