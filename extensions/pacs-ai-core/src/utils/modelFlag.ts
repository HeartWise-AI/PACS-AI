// The viewer does not say that a lesion is "flagged by the model, to verify" (clinical lead,
// 2026-12-28). Results stored by earlier versions of the models are cleaned when shown, by a strict
// list of the shapes that they wrote. Any other text comes back as it is, also with the words in it:
// old words that stay are better than a changed meaning.
//
// Shapes written, F being the flag (pacs-ai-backend 1f16ae64, cardio-agent origin/main):
//   - DeepCORO-JEPA 2.2.11 to 2.2.13 (fr7, fr8) and DeepCoro_CLIP generic 1.2.3 (fr8),
//     final_reading.py `_item`, also in the diagnosis, the page and the report elements of
//     study-service: "mid LCx mild to moderate ~40% (F)", "OM1, OM2 légères ~20 % (F)", and
//     "mid mild to moderate ~40% (F)" beside the name of the vessel.
//   - The chat, stenosis_scale.py `said_beside`: "Left main stenosis 27 % (mild, F)",
//     "stenosis (27 %, mild, F)", "stenosis, 35%, F", where F ends in "to check".
// Left as written: a segment without a percentage ("ramus (F)"), whose finding may not be a
// stenosis, brackets with more in them ("(calcified; F)", "(mild to moderate; F)"), a flag
// without brackets ("ramus F"), "Mild (F)" and the legend of the page, the sentence of the rule
// that counts the vessels, "(moderate, flagged by the model)".
//
// A positive screen of DeepCORO-SYNTAX reads "Flagged for SYNTAX ≥ 23, to verify" (the owner,
// 2026-12-24 and 2026-12-29), also in what was stored with "flagged by the model" (SYNTAX_SHAPES):
//   - DeepCORO-SYNTAX 6.2.0, logic.py `_class_sentence`, in its diagnosis, its recommendation and
//     its page: "SYNTAX score 23 or more (F). Estimated score: 26.7 (left 19.5 + right 7.2)."; the
//     same sentence in a report filled by study-service before 2026-12-29.
//   - Its category: "Intermediate (23–32), F", "High (33 or more), F", read without "by the
//     model"; its facts: "from 16.18: 23 or more, F".
//   - study-service before 2026-12-29: "screening: 23 or more, F" beside a score, and
//     "at least 23 (model's estimate 18.9); F".

import { escapeRegExp } from './escapeRegExp';

const FLAG = 'flagged by the model, to verify';
const FLAG_FR = 'signal(?:ée?s?) par le modèle, à vérifier';
const BRACKET = `\\((?:${FLAG}|${FLAG_FR})\\)`;

/** The names of the segments in final_reading.py (NAME_*) and coronary_report.py (SEGMENT_NAMES*, SHORT*). */
export const SEGMENT_NAMES: readonly string[] = [
  ...[
    'left main',
    'prox LAD',
    'mid LAD',
    'dist LAD',
    'D1',
    'D2',
    'prox LCx',
    'mid LCx',
    'dist LCx',
  ],
  ...['OM1', 'OM2', 'ramus', 'prox RCA', 'mid RCA', 'dist RCA', 'PDA', 'PL'],
  ...['tronc commun', 'IVA proximale', 'IVA moyenne', 'IVA distale', 'Cx proximale', 'Cx moyenne'],
  ...['Cx distale', 'CD proximale', 'CD moyenne', 'CD distale', 'IVP', 'RVG'],
  ...['Proximal RCA', 'Mid RCA', 'Distal RCA', 'Posterolateral', 'Left main', 'Proximal LAD'],
  ...['Mid LAD', 'Distal LAD', 'First diagonal', 'Second diagonal', 'Proximal LCx', 'Mid LCx'],
  ...['Distal LCx', 'First obtuse marginal', 'Second obtuse marginal', 'Ramus (bisector)'],
  ...['Posterior left ventricular', 'RVG (postérolatérale)', 'Tronc commun', 'Première diagonale'],
  ...['Deuxième diagonale', 'Première marginale', 'Deuxième marginale', 'Ramus (bissectrice)'],
  ...['Ventriculaire gauche postérieure', 'Prox RCA', 'Dist RCA', 'Prox LAD', 'Dist LAD'],
  ...[
    'Prox LCx',
    'Dist LCx',
    'Ramus',
    'PLV',
    'CD prox',
    'CD moy',
    'CD dist',
    'IVA prox',
    'IVA moy',
  ],
  ...['IVA dist', 'Cx prox', 'Cx moy', 'Cx dist', 'VGP'],
];
const VESSELS = ['LAD', 'LCx', 'RCA', 'IVA', 'Cx', 'CD'];
// Beside the name of the vessel.
const POSITIONS = ['prox', 'mid', 'dist', 'proximale', 'moyenne', 'distale'];

// The words of a percentage in final_reading.py (WORDS); the chat gives its flag to the first two.
const MILD = 'mild to moderate|mild|légères? à modérées?|légères?|légers? à modérés?|légers?';
const WORD = `(?:${MILD}|moderate to severe|moderate|intermediate|severe|critical|significant|modérée?s?(?: à sévères?)?|intermédiaires?|sévères?|critiques?|significati(?:fs?|ves?))`;

const oneOf = (names: readonly string[]) =>
  `(?:${[...names]
    .sort((a, b) => b.length - a.length)
    .map(escapeRegExp)
    .join('|')})`;
const NAMED = oneOf([...SEGMENT_NAMES, ...VESSELS, ...POSITIONS]);

// "~40%", "40 %": an integer from 1 to 100.
const PERCENTAGE = '~?(?:100|[1-9]\\d?)[ \\u00a0]?%';
// Where an item starts: "not severe ~80%", "under 45%" and "probability 65%" are not items.
const START = '(?:^|[\\n(>"“]|[:;,.*|–-] |(?<!\\p{L})(?:then|puis) )';
const AFTER_PERCENTAGE = new RegExp(
  `(${START}(?:${NAMED}(?: ${WORD})?|${WORD}) ${PERCENTAGE}) ${BRACKET}`,
  'gu'
);
const CHAT_FLAG = '(?:flagged by the model, to check|signalée? par le modèle, à vérifier)';
const IN_CHAT = new RegExp(
  `((?<!\\p{L})(?:${NAMED}|stenosis) ${PERCENTAGE} \\((?:${MILD})|(?<!\\p{L})stenosis \\(${PERCENTAGE}, (?:${MILD})), ${CHAT_FLAG}(?=\\))`,
  'gu'
);
const IN_CHAT_TABLE = new RegExp(
  `((?<!\\p{L})stenosis, ${PERCENTAGE}), ${CHAT_FLAG}(?=$|[\\r\\n;.]| [|;])`,
  'gu'
);

// What was stored for a positive screen of DeepCORO-SYNTAX, and how it reads.
const SYNTAX_SHAPES: readonly (readonly [RegExp, string])[] = [
  [
    /SYNTAX score (23|33) or more \(flagged by the model, to verify\)/g,
    'Flagged for SYNTAX ≥ $1, to verify',
  ],
  [
    /Score SYNTAX de (23|33) ou plus \(signalé par le modèle, à vérifier\)/g,
    'Signalé pour SYNTAX ≥ $1, à vérifier',
  ],
  [/(: )(23|33) or more, flagged by the model, to verify/g, '$1flagged for SYNTAX ≥ $2, to verify'],
  [
    /( : )(23|33) ou plus, signalé par le modèle, à vérifier/g,
    '$1signalé pour SYNTAX ≥ $2, à vérifier',
  ],
  [
    /(at least 23 \([^()\n]{1,80}\)); flagged by the model, to verify/g,
    '$1; flagged for SYNTAX ≥ 23, to verify',
  ],
  [
    /(au moins 23 \([^()\n]{1,80}\)) ; signalé par le modèle, à vérifier/g,
    '$1 ; signalé pour SYNTAX ≥ 23, à vérifier',
  ],
  // The category already says which limit was reached.
  [/(Intermediate \(23[–-]32\)|High \(33 or more\)), flagged by the model(?=, to verify)/g, '$1'],
  [
    /(Intermédiaire \(23 à 32\)|Élevé \(33 ou plus\)), signalé par le modèle(?=, à vérifier)/g,
    '$1',
  ],
];

/**
 * A text without the flag of the model beside the percentage that the model gives, and with a
 * positive screen of DeepCORO-SYNTAX in the words of the owner, in the shapes listed above.
 * Everything else is the same text.
 */
export const withoutModelFlag = (text: string): string =>
  / (?:by the|par le) mod/.test(text)
    ? SYNTAX_SHAPES.reduce(
        (shown, [stored, words]) => shown.replace(stored, words),
        text.replace(AFTER_PERCENTAGE, '$1').replace(IN_CHAT, '$1').replace(IN_CHAT_TABLE, '$1')
      )
    : text;

// Deeper than any result that is shown.
const MAX_DEPTH = 64;

/** Where the text of a JSON document that opens at `start` ends, after its closing quote. */
function endOfJSONText(json: string, start: number): number {
  let at = start + 1;
  while (at < json.length && json[at] !== '"') {
    at += json[at] === '\\' ? 2 : 1;
  }
  return at + 1;
}

/** A text that is a JSON document: each of its texts is read and cleaned, the rest stays as written. */
function withoutModelFlagInJSON(text: string, depth: number): string | null {
  if (!/^\s*[{[]/.test(text)) {
    return null;
  }
  try {
    JSON.parse(text);
  } catch {
    return null;
  }
  const kept: string[] = [];
  let done = 0;
  // The document is valid: a quote outside of a text opens one.
  for (let start = text.indexOf('"'); start >= 0; start = text.indexOf('"', done)) {
    const end = endOfJSONText(text, start);
    const written = text.slice(start, end);
    kept.push(text.slice(done, start));
    done = end;
    let next = end;
    while (' \t\r\n'.includes(text[next] ?? '-')) {
      next += 1;
    }
    // The name of a field has a colon after it.
    if (text[next] === ':') {
      kept.push(written);
      continue;
    }
    const value: string = JSON.parse(written);
    const cleaned = withoutModelFlagIn(value, depth + 1);
    kept.push(cleaned === value ? written : JSON.stringify(cleaned));
  }
  return kept.join('') + text.slice(done);
}

const FENCE = '```';
const CARD_FENCE = `${FENCE}cardio-card`;

/** Where the next card and its body are, without the line breaks of the body; null when none is left. */
function nextCard(
  answer: string,
  from: number
): { fence: number; start: number; end: number } | null {
  let fence = answer.indexOf(CARD_FENCE, from);
  while (fence >= 0) {
    let start = fence + CARD_FENCE.length;
    while (answer[start] === ' ' || answer[start] === '\t') {
      start += 1;
    }
    start += answer[start] === '\r' ? 1 : 0;
    if (answer[start] === '\n') {
      start += 1;
      const end = answer.indexOf(`\n${FENCE}`, start);
      // Without a closing fence here, no later card has one.
      return end < 0
        ? null
        : { fence, start, end: end > start && answer[end - 1] === '\r' ? end - 1 : end };
    }
    fence = answer.indexOf(CARD_FENCE, start);
  }
  return null;
}

/** An answer of the chat: its Markdown, and the texts of its cards, which are JSON. */
export function withoutModelFlagInAnswer(answer: string): string {
  const kept: string[] = [];
  let done = 0;
  for (let card = nextCard(answer, 0); card; card = nextCard(answer, done)) {
    const { fence, start, end } = card;
    const body = answer.slice(start, end);
    kept.push(withoutModelFlag(answer.slice(done, fence)), answer.slice(fence, start));
    kept.push(withoutModelFlagInJSON(body, 0) ?? withoutModelFlag(body));
    done = answer.indexOf(FENCE, end) + FENCE.length;
    kept.push(answer.slice(end, done));
  }
  return kept.join('') + withoutModelFlag(answer.slice(done));
}

/**
 * The same for every text of a stored result, also in a JSON document that is stored as a text; the
 * same object when none has the flag.
 */
export function withoutModelFlagIn<T>(value: T, depth = 0): T {
  if (typeof value === 'string') {
    const json = depth > MAX_DEPTH ? null : withoutModelFlagInJSON(value, depth);
    return (json ?? withoutModelFlag(value)) as T;
  }
  if (typeof value !== 'object' || value === null || depth > MAX_DEPTH) {
    return value;
  }
  const entries = Object.entries(value);
  const cleaned = entries.map(([key, item]) => [key, withoutModelFlagIn(item, depth + 1)] as const);
  if (cleaned.every(([, item], index) => Object.is(item, entries[index][1]))) {
    return value;
  }
  return (
    Array.isArray(value) ? cleaned.map(([, item]) => item) : Object.fromEntries(cleaned)
  ) as T;
}
