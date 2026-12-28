import { readdirSync, readFileSync } from 'fs';
import path from 'path';
import { inLanguage, labelled, modelWords, plainReport } from '../reportTemplates/reportText';
import library from '../reportTemplates/testUtils/library.json';
import type { ElementWords, FilledReport } from '../reportTemplates/types';
import { withoutModelFlag, withoutModelFlagIn, withoutModelFlagInAnswer } from './modelFlag';

const EN = 'flagged by the model, to verify';
const FR = 'signalée par le modèle, à vérifier';
const FLAG_WORDS =
  /flagged\s+by\s+the\s+model(?!s)|signal(?:é|\\u00e9)e?s?\s+par\s+le\s+mod(?:è|\\u00e8)le/i;

describe('text stored with the flag of the model', () => {
  it.each([
    // The flag is the only content of its bracket.
    [`dist LAD mild ~20% (${EN})`, 'dist LAD mild ~20%'],
    [`distale légère ~20 % (${FR})`, 'distale légère ~20 %'],
    ['tronc commun léger ~20 % (signalé par le modèle, à vérifier)', 'tronc commun léger ~20 %'],
    ['OM1, OM2 légères ~20 % (signalées par le modèle, à vérifier).', 'OM1, OM2 légères ~20 %.'],
    ['ramus, D1 (signalés par le modèle, à vérifier)', 'ramus, D1 : sténoses signalées'],
    // The bracket holds other things.
    [`mid RCA mild ~40% (calcified; ${EN}), then dist`, 'mid RCA mild ~40% (calcified), then dist'],
    [`légère ~10 % (calcifiée ; ${FR}) ; OM2`, 'légère ~10 % (calcifiée) ; OM2'],
    [`x (calcified, thrombus; ${EN})`, 'x: flagged (calcified, thrombus)'],
    [`SYNTAX ≥ 23 (${EN}; model's estimate 22.9)`, "SYNTAX ≥ 23 (model's estimate 22.9)"],
    [
      'SYNTAX ≥ 23 (signalé par le modèle, à vérifier ; estimation du modèle 22,9)',
      'SYNTAX ≥ 23 (estimation du modèle 22,9)',
    ],
    [`~40 % (calcifiée ; ${FR} ; thrombus)`, '~40 % (calcifiée ; thrombus)'],
    // Several on a line.
    [
      `mid LAD mild ~25% (${EN}), then dist LAD mild ~10% (${EN}); D2 moderate ~65% (${EN})`,
      'mid LAD mild ~25%, then dist LAD mild ~10%; D2 moderate ~65%',
    ],
    [
      `IVA légère ~10 % (${FR}) ; D1 légère ~20 % (${FR}), D2 occluse`,
      'IVA légère ~10 % ; D1 légère ~20 %, D2 occluse',
    ],
    // At the end of a line, and at its start.
    [`D1 mild ~20% (${EN})\nRCA: normal`, 'D1 mild ~20%\nRCA: normal'],
    [`LCx\n(${EN}) mild`, 'LCx\nmild'],
    // Without brackets.
    [`Intermediate (23–32), ${EN}`, 'Intermediate (23–32)'],
    ['Élevé (33 ou plus), signalé par le modèle, à vérifier', 'Élevé (33 ou plus)'],
    [`D1 ~20%; ${EN}`, 'D1 ~20%'],
    [`D1 ~20 % ; ${FR} ; D2`, 'D1 ~20 % ; D2'],
    // A lesion that is listed apart from the count.
    [
      `Two-vessel disease (LAD, RCA). Lesion ${EN}, not counted: LCx.`,
      'Two-vessel disease (LAD, RCA). Lesion not counted: LCx.',
    ],
    [
      'Lésions signalées par le modèle, à vérifier, non comptées : IVA, Cx.',
      'Lésions non comptées : IVA, Cx.',
    ],
    // Without a percentage the flag is all that is said of the segment: it stays in the words of the models.
    [`Left main: left main ${EN}`, 'Left main: left main: stenosis flagged'],
    ['Cx : ramus signalé par le modèle, à vérifier', 'Cx : ramus : sténose signalée'],
    ['OM1, OM2 signalées par le modèle, à vérifier ; D1', 'OM1, OM2 : sténoses signalées ; D1'],
    [
      '17 segments: 3 severe, 1 flagged by the model (to verify); sum 3.6',
      '17 segments: 3 severe, 1 flagged; sum 3.6',
    ],
    // The words of the chat.
    ['LCx 42 % (mild to moderate, flagged by the model, to check)', 'LCx 42 % (mild to moderate)'],
    ['LCx 55 % (moderate, flagged by the model); other', 'LCx 55 % (moderate); other'],
    ['Cx 55 % (modérée, signalée par le modèle)', 'Cx 55 % (modérée)'],
    [`**LCx 42 %** *(${EN})*, D1`, '**LCx 42 %**, D1'],
    // The report page of the model.
    [`<dd>dist LAD mild ~20%&nbsp;(${EN}).</dd>`, '<dd>dist LAD mild ~20%.</dd>'],
    [`<b>~20 %</b> (${FR}) ; D1`, '<b>~20 %</b> ; D1'],
    [
      `<span>Flagged by the model, to verify: shown below 70% · Signalée par le modèle, à vérifier</span>`,
      '<span>Flagged: shown below 70% · Signalée</span>',
    ],
    [`&lt;30&gt; ${EN}`, '&lt;30&gt; flagged'],
    [
      'keeps its word, followed by “flagged by the\nmodel, to verify”. Next',
      'keeps its word. Next',
    ],
    [`garde le mot de son % avec la mention « ${FR} ». Sa`, 'garde le mot de son %. Sa'],
    ['D1 ~20% (Flagged by the model,\u00a0to verify)', 'D1 ~20%'],
    // Nothing else is said of the lesion: it does not read as a bare name.
    ['D1 (Flagged by the model,\u00a0to verify)', 'D1: stenosis flagged'],
    [`Left main, ${EN}; LAD normal`, 'Left main: stenosis flagged; LAD normal'],
    [`OM1, ${FR} ; Cx normale`, 'OM1 : sténose signalée ; Cx normale'],
    [`Diagonale (D1), ${FR}`, 'Diagonale (D1) : sténose signalée'],
    [`17 segments: 3 severe, ${EN}`, '17 segments: 3 severe'],
    [`LCx ~40%; left main, ${EN}`, 'LCx ~40%; left main: stenosis flagged'],
    // The value is that of another lesion.
    [
      `Mid LAD severe ~80%. Left main (${EN}).`,
      'Mid LAD severe ~80%. Left main: stenosis flagged.',
    ],
    [`IVA moyenne sévère ~80 %. OM1 (${FR}).`, 'IVA moyenne sévère ~80 %. OM1 : sténose signalée.'],
    [`OM1 severe ~80%, ramus (${EN})`, 'OM1 severe ~80%, ramus: stenosis flagged'],
    [`Cx moyenne sévère ~80 %, OM1 (${FR})`, 'Cx moyenne sévère ~80 %, OM1 : sténose signalée'],
    [`LAD severe ~80% and left main (${EN})`, 'LAD severe ~80% and left main: stenosis flagged'],
    [`IVA sévère ~80 % et Cx (${FR})`, 'IVA sévère ~80 % et Cx : sténose signalée'],
    [`LAD severe ~80% left main (${EN})`, 'LAD severe ~80% left main: stenosis flagged'],
    [`prox severe ~80%, then mid (${EN})`, 'prox severe ~80%, then mid: stenosis flagged'],
    // A number that is not a value.
    [`1. Left main (${EN})`, '1. Left main: stenosis flagged'],
    ['2) Tronc commun (signalé par le modèle, à vérifier)', '2) Tronc commun : sténose signalée'],
    [`Left main (segment 5), ${EN}`, 'Left main (segment 5): stenosis flagged'],
    [`Cx (segment 11), ${FR}`, 'Cx (segment 11) : sténose signalée'],
    [`Obtuse marginal (OM 1), ${EN}`, 'Obtuse marginal (OM 1): stenosis flagged'],
    [`Marginale (OM 1), ${FR}`, 'Marginale (OM 1) : sténose signalée'],
    // The bracket says something else.
    [`D1 (${EN}; calcified)`, 'D1: stenosis flagged (calcified)'],
    [`D1 (${FR} ; calcifiée)`, 'D1 : sténose signalée (calcifiée)'],
    [`D1 (calcified, ${EN})`, 'D1: stenosis flagged (calcified)'],
    [`LCx 40% (left main, ${EN})`, 'LCx 40% (left main: stenosis flagged)'],
    [`**LCx**: ${EN}`, '**LCx**: stenosis flagged'],
    [`Tronc commun : ${FR}`, 'Tronc commun : sténose signalée'],
    [`D1, D2 (${EN})`, 'D1, D2: stenoses flagged'],
    [`**Left main** *(${EN})*`, '**Left main**: stenosis flagged'],
    [`Left main ${EN}, not counted`, 'Left main: stenosis flagged, not counted'],
    [`Left main not severe (${EN})`, 'Left main not severe: stenosis flagged'],
    // Another finding is not a stenosis.
    [`LAD thrombus (${EN})`, 'LAD thrombus: flagged'],
    [
      `SYNTAX score 23 or more (${EN}). Estimated: 23.0`,
      'SYNTAX score 23 or more. Estimated: 23.0',
    ],
    // Accents as two characters, and as entities.
    [`IVA légère ~20 % (${FR.normalize('NFD')})`, 'IVA légère ~20 %'],
    ['IVA ~20 % (signal&eacute;e par le mod&egrave;le, &agrave; v&eacute;rifier)', 'IVA ~20 %'],
    [`Lésion ${FR}, non\u00a0comptée : Cx.`, 'Lésion non\u00a0comptée : Cx.'],
    [`D1 ~20%&NBSP;(${EN})`, 'D1 ~20%'],
    [`D1 ~20%&#xa0;(${EN})`, 'D1 ~20%'],
    // What the method says of the words, with other quotes.
    [`garde son mot avec la mention «&nbsp;${FR}&nbsp;». Sa`, 'garde son mot. Sa'],
    [`garde son mot, suivie de &laquo;&nbsp;${FR}&nbsp;&raquo;.`, 'garde son mot.'],
    [`keeps its word, followed by “(${EN})”.`, 'keeps its word.'],
    [`keeps its word and reads &quot;${EN}&quot;.`, 'keeps its word.'],
    // A quote of another kind does not close it.
    [`avec la mention « ${FR}" x`, 'avec la mention « signalée" x'],
  ])('%s', (stored, shown) => {
    expect(withoutModelFlag(stored)).toBe(shown);
    expect(withoutModelFlag(shown)).toBe(shown);
  });

  it.each([
    '',
    'Possible stent flagged by the model: mid LAD, to verify (half are false).',
    'Stent possible : à vérifier',
    'Occlusion chronique (CTO) signalée, à confirmer sur les images',
    'Wall-motion abnormality flagged by the models, not measured.',
    'thrombus signalé : IVA moyenne ; CTO signalée : CD distale',
    'no stenosis flagged',
    'Double  spaces ; and ( brackets ) of others stay',
  ])('leaves other sentences: %s', text => expect(withoutModelFlag(text)).toBe(text));

  // Every order of three findings, in every form that a flag takes.
  const vessels = {
    en: ['Left main', 'mid LAD', 'OM1', 'Obtuse marginal (OM 1)', 'Left main (segment 5)', 'ramus'],
    fr: ['Tronc commun', 'IVA moyenne', 'OM1', 'Marginale (OM 1)', 'Cx (segment 11)', 'ramus'],
  };
  const values = {
    en: ['', ' severe ~80%', ' mild ~20%', ' 42.5%', ' (calcified)'],
    fr: ['', ' sévère ~80 %', ' légère ~20 %', ' 42,5 %', ' (calcifiée)'],
  };
  const flags = [' (F)', ', F', ' F', ' (F; x)', ' (x; F)', ' (x, F)', ' *(F)*', '; F', ''];
  const joints = {
    en: ['; ', ', ', '. ', ' and ', ', then ', '\n', '\n2. ', ' - ', ' / '],
    fr: [' ; ', ', ', '. ', ' et ', ', puis ', '\n', '\n2. ', ' - ', ' / '],
  };

  it.each(['en', 'fr'] as const)('loses no lesion and no percentage of a finding: %s', language => {
    const flag = { en: EN, fr: FR }[language];
    const findings = vessels[language].flatMap(vessel =>
      values[language].flatMap(value =>
        flags.map(form => ({
          vessel,
          isFlagged: form !== '',
          isValued: /%/.test(value),
          text: `${vessel}${value}${form.replace('F', flag)}`,
        }))
      )
    );
    const percentages = (text: string) => text.match(/\d+(?:[.,]\d+)? ?%/g) ?? [];
    const lost: string[] = [];
    findings.forEach((finding, index) => {
      for (const start of ['', '1. ', '- ']) {
        for (const joint of joints[language]) {
          for (const step of [1, 7, 38]) {
            const others = [index + step, index + 2 * step].map(i => findings[i % findings.length]);
            const all = [others[0], finding, others[1]];
            const shown = withoutModelFlag(start + all.map(({ text }) => text).join(joint));
            const said = shown.match(/(?:stenos[ie]s flagged|sténoses? signalées?)/g) ?? [];
            const isLost =
              FLAG_WORDS.test(shown) ||
              withoutModelFlag(shown) !== shown ||
              said.length < all.filter(item => item.isFlagged && !item.isValued).length ||
              String(percentages(shown)) !== String(all.flatMap(({ text }) => percentages(text)));
            if (isLost) {
              lost.push(`${all.map(({ text }) => text).join(joint)} -> ${shown}`);
            }
          }
        }
      }
      const alone = withoutModelFlag(finding.text);
      if (finding.isFlagged && vessels[language].includes(alone.trim())) {
        lost.push(finding.text);
      }
    });
    expect(lost.slice(0, 5)).toEqual([]);
  });

  it('takes the time of the length of the text', () => {
    const started = Date.now();
    withoutModelFlag(`${' '.repeat(200_000)}flagged${' '.repeat(200_000)}`);
    expect(withoutModelFlag(`D1 1% (${EN}); `.repeat(20_000))).toBe('D1 1%; '.repeat(20_000));
    expect(Date.now() - started).toBeLessThan(2000);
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
    const stored = `{"a": 1.0, "Cx": "l\\u00e9g\\u00e8re ~20 % ${escaped}", "b": ["x\\"y"], "c": "mention « ${FR}"}`;
    const cleaned = withoutModelFlagIn({ diagnosis: stored }).diagnosis;
    expect(cleaned).toBe(
      '{"a": 1.0, "Cx": "légère ~20 %", "b": ["x\\"y"], "c": "mention « signalée"}'
    );
    expect(withoutModelFlagIn(cleaned)).toBe(cleaned);
    expect(withoutModelFlagIn(`{not JSON ~20% (${EN})`)).toBe('{not JSON ~20%');
  });

  it('is cleaned in a card with other line breaks, and in one that cannot be read', () => {
    const fence = (body: string) => `\`\`\`cardio-card\r\n${body}\r\n\`\`\``;
    expect(
      withoutModelFlagInAnswer(
        fence('{"a":"~20 % (signal\\u00e9e par le mod\\u00e8le, \\u00e0 v\\u00e9rifier)"}')
      )
    ).toBe(fence('{"a":"~20 %"}'));
    expect(withoutModelFlagInAnswer(fence(`{"a":"~20% (${EN})`))).toBe(fence('{"a":"~20%'));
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

  it('shows no sample of the registry with it', () => {
    expect(JSON.stringify(words)).toMatch(FLAG_WORDS);
    for (const language of ['en', 'fr'] as const) {
      const shown = words.map(item => labelled(item, language).text);
      expect(shown.join('\n')).not.toMatch(FLAG_WORDS);
      expect(shown.join('\n')).not.toMatch(/\(\s*\)|\(\s*;|;\s*\)| {2}/);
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

  it('cleans the sentence of DeepCORO-SYNTAX 6.2.0, which has no label', () => {
    const model = {
      label: { en: '', fr: '' },
      source: { kind: 'model' },
      sources: [{ kind: 'model' }],
    };
    const en = `SYNTAX score 23 or more (${EN}). Estimated score: 23.0 (left 16.8 + right 6.2).`;
    const fr =
      'Score SYNTAX de 23 ou plus (signalé par le modèle, à vérifier). Score estimé : 23,0.';
    expect(shownAs({ ...model, text: { en } })).toBe(en.replace(` (${EN})`, ''));
    expect(shownAs({ ...model, text: { en: fr } })).toBe(
      'Score SYNTAX de 23 ou plus. Score estimé : 23,0.'
    );
  });

  it('keeps the names that a user gave', () => {
    expect(inLanguage({ en: typed }, 'en')).toBe(typed);
  });

  it('cleans the sentence of the rule that counts the vessels, which has no label', () => {
    const rule = { source: { kind: 'rule' }, sources: [{ kind: 'rule' }] };
    const text = {
      en: `Two-vessel disease (LAD, RCA). Lesion ${EN}, not counted: LCx.`,
      fr: 'Atteinte. Lésions signalées par le modèle, à vérifier, non comptées : IVA, Cx.',
    };
    expect(shownAs({ ...rule, text })).toBe(
      'Two-vessel disease (LAD, RCA). Lesion not counted: LCx.'
    );
    expect(shownAs({ ...rule, text: { en: text.fr } })).toBe(
      'Atteinte. Lésions non comptées : IVA, Cx.'
    );
  });
});

describe('the words of the viewer', () => {
  const root = path.resolve(__dirname, '../../../..');
  // What older versions of the models stored, given to tests.
  const isInput = (file: string) =>
    /\.test\.|[\\/](?:testUtils|__fixtures__|__mocks__)[\\/]|Fixtures\.|Samples\.json$|Cases\.json$/.test(
      file
    ) ||
    // Knows the words to remove them.
    file.endsWith(path.join('utils', 'modelFlag.ts'));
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
