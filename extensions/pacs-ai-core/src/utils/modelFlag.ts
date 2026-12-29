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
//   - The same writers, for a lesion with another finding: "dist LCx mild ~10% (calcified; F)" reads
//     "(calcified)"; and for a flagged segment without a percentage, which keeps the first word
//     of the flag, as in the chat (cardio-agent, lesion_flag.py): "ramus F" reads "ramus flagged",
//     « ramus signalé », and "ramus (F)" reads "ramus (flagged)".
// Left as written: brackets with other words ("(mild to moderate; F)"), a flag after a comma or a
// name that is not a segment, "Mild (F)" and the legend of the page, the sentence of the rule that
// counts the vessels, "(moderate, flagged by the model)".
//
// DeepCORO-SYNTAX (the owner, 2026-12-29): the class of a positive screen stays as the result card
// says it, "SYNTAX score 23 or more" / « Score SYNTAX de 23 ou plus »; only the flag after it
// goes. Every shape names SYNTAX or its category (SYNTAX_SHAPES):
//   - 6.2.0, logic.py `_class_sentence`, in its diagnosis, its recommendation, its page and the
//     report line of study-service: "SYNTAX score 23 or more (F). Estimated score: 26.7 ...".
//   - Its category, CLASS_EN and CLASS_FR: "Intermediate (23–32), F", « Élevé (33 ou plus), F ».
//   - Its facts and the report lines of study-service before 2026-12-29, after a SYNTAX score in
//     the same line: "screening: 23 or more, F", "at least 23 (model's estimate 18.9); F".
//   - "SYNTAX ≥ 23 (F; model's estimate 22.9)".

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

// "(calcified; F)" after a percentage: the other finding stays (final_reading.py, TAGS).
const TAGS = '(?:calcified, thrombus|calcified|calcifiée?s?, thrombus|calcifiée?s?|thrombus)';
const WITH_FINDING = new RegExp(
  `(${START}(?:${NAMED}(?: ${WORD})?|${WORD}) ${PERCENTAGE} \\(${TAGS}) ?; (?:${FLAG}|${FLAG_FR})\\)`,
  'gu'
);
// A flagged segment without a percentage: "ramus F", "OM1, ramus F", "ramus (F)".
const SEGMENTS = `${oneOf(SEGMENT_NAMES)}(?:, ${oneOf(SEGMENT_NAMES)}){0,5}`;
const FIRST_WORD = '(flagged|signal(?:ée?s?))';
const REST = '(?: by the model, to verify| par le modèle, à vérifier)';
const ALONE = new RegExp(`(${START}${SEGMENTS}) ${FIRST_WORD}${REST}(?=$|[\\s;,.)<])`, 'gu');
const ALONE_IN_BRACKETS = new RegExp(`(${START}${SEGMENTS}) \\(${FIRST_WORD}${REST}\\)`, 'gu');

// A space as a text or a page writes it, and the letters that a page can write as entities.
const SP = '(?:[ \\u00a0\\u202f]|&nbsp;|&#160;)';
const E_ACUTE = '(?:é|&eacute;)';
const E_GRAVE = '(?:è|&egrave;)';
const A_GRAVE = '(?:à|&agrave;)';
const words = (text: string) => text.split(' ').join(SP);
const ANY_FLAG = `(?:${words('flagged by the model,')}${SP}?${words('to verify')}|signal${E_ACUTE}e?s?${SP}par${SP}le${SP}mod${E_GRAVE}le,${SP}?${A_GRAVE}${SP}v${E_ACUTE}rifier)`;
const LIMIT = '(?:23|33)';
const OR_MORE = `${LIMIT}${SP}(?:${words('or more')}|${words('ou plus')})`;
const DASH = '(?:[–-]|&ndash;|&#8211;|&#x2013;)';
// SYNTAX earlier in the same line.
const AFTER_SYNTAX = '(?<=SYNTAX[^\\n]{0,400})';
/** What was stored for a positive screen of DeepCORO-SYNTAX: `$1` is shown, the flag is not. */
const SYNTAX_SHAPES: readonly RegExp[] = [
  `((?<![\\p{L}\\p{N}])(?:${words('SYNTAX score')}|${words('score SYNTAX de')})${SP}${OR_MORE})${SP}?\\(${ANY_FLAG}\\)`,
  `((?<![\\p{L}\\p{N}])(?:Intermediate${SP}\\(23${DASH}32\\)|High${SP}\\(${words('33 or more')}\\)|Interm${E_ACUTE}diaire${SP}\\(23(?:${SP}${A_GRAVE}${SP}|${DASH})32\\)|(?:é|&eacute;)lev${E_ACUTE}e?${SP}\\(${words('33 ou plus')}\\))),${SP}?${ANY_FLAG}`,
  `(${SP}?:${SP}?${OR_MORE}),${SP}?${ANY_FLAG}${AFTER_SYNTAX}`,
  `((?:${words('at least')}|${words('au moins')})${SP}23${SP}\\((?:model's${SP}(?:estimate|sum)|(?:estimation|somme)${SP}du${SP}mod${E_GRAVE}le)[^()\\n]{1,80}\\))${SP}?;${SP}?${ANY_FLAG}${AFTER_SYNTAX}`,
  `(SYNTAX${SP}(?:≥|&ge;|>=)${SP}?${LIMIT}${SP}\\()${ANY_FLAG};${SP}?`,
].map(shape => new RegExp(shape, 'giu'));

const HAS_FLAG = /(?:by|par)(?:\s|&nbsp;|&#160;)(?:the|le)(?:\s|&nbsp;|&#160;)mod/i;
// Before a text whose label, or whose model, is the SYNTAX score: "23 or more, F" beside it.
const SYNTAX_LABEL = 'SYNTAX: ';

/**
 * A text without the flag after a positive screen of DeepCORO-SYNTAX, in the shapes listed above,
 * each of which names SYNTAX. `ofSyntax`: the text is the value of a SYNTAX label. Everything else
 * is the same text, also the words of a user.
 */
export function withoutSyntaxFlag(text: string, ofSyntax = false): string {
  if (!HAS_FLAG.test(text)) {
    return text;
  }
  const clean = (stored: string) =>
    SYNTAX_SHAPES.reduce((shown, shape) => shown.replace(shape, '$1'), stored);
  const shown = clean(text);
  if (!ofSyntax || shown !== text) {
    return shown;
  }
  const labelled = clean(SYNTAX_LABEL + text);
  return labelled.startsWith(SYNTAX_LABEL) ? labelled.slice(SYNTAX_LABEL.length) : text;
}

/**
 * A text without the flag of the model beside the percentage that the model gives, a flagged
 * segment, or a positive SYNTAX screen, in the shapes listed above. Everything else is the same
 * text.
 */
export const withoutModelFlag = (text: string, ofSyntax = false): string =>
  HAS_FLAG.test(text)
    ? withoutSyntaxFlag(
        text
          .replace(AFTER_PERCENTAGE, '$1')
          .replace(WITH_FINDING, '$1)')
          .replace(IN_CHAT, '$1')
          .replace(IN_CHAT_TABLE, '$1')
          .replace(ALONE_IN_BRACKETS, '$1 ($2)')
          .replace(ALONE, '$1 $2'),
        ofSyntax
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
