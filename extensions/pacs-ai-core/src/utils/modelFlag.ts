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
// goes, and only where it comes right after these words of DeepCORO-SYNTAX (SYNTAX_FLAGS); the
// spaces, the entities and the case of a text or a page are read, and nothing else is changed:
//   - 6.2.0, logic.py `_class_sentence`, in its diagnosis, its recommendation, its page and the
//     report line of study-service: "SYNTAX score 23 or more (F). Estimated score: 26.7 ...".
//   - Its category, CLASS_EN and CLASS_FR: "Intermediate (23–32), F", « Élevé (33 ou plus), F ».
//   - The report lines of study-service before 2026-12-29: "Estimated SYNTAX score: ~26.7 points;
//     screening: 23 or more, F", "Estimated SYNTAX score: at least 23 (model's estimate 18.9); F";
//     the facts of 6.2.0: "SYNTAX score under 23; from 16.18: 23 or more, F".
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
  `(${START}(?:${NAMED}(?: ${WORD})?|${WORD}) ${PERCENTAGE} \\(${TAGS})[ \\u00a0\\u202f]?; (?:${FLAG}|${FLAG_FR})\\)`,
  'gu'
);
// A flagged segment without a percentage: "ramus F", "OM1, ramus F", "ramus (F)".
const SEGMENTS = `${oneOf(SEGMENT_NAMES)}(?:, ${oneOf(SEGMENT_NAMES)}){0,5}`;
const FIRST_WORD = '(flagged|signal(?:ée?s?))';
const REST = '(?: by the model, to verify| par le modèle, à vérifier)';
const ALONE = new RegExp(`(${START}${SEGMENTS}) ${FIRST_WORD}${REST}(?=$|[\\s;,.)<])`, 'gu');
const ALONE_IN_BRACKETS = new RegExp(`(${START}${SEGMENTS}) \\(${FIRST_WORD}${REST}\\)`, 'gu');

// What a text or a page can write for one character; read as that character to find a flag.
const WRITTEN: readonly (readonly [RegExp, string])[] = [
  [/^(?:[\u00a0\u202f]|&nbsp;|&#160;|&#xa0;)/i, ' '],
  [/^(?:’|&#x27;|&#39;|&apos;|&rsquo;)/i, "'"],
  [/^(?:&ndash;|&#8211;|&#x2013;)/i, '–'],
  [/^(?:&ge;|&#8805;|&#x2265;)/i, '≥'],
  [/^&eacute;/, 'é'],
  [/^&Eacute;/, 'É'],
  [/^&egrave;/, 'è'],
  [/^&agrave;/, 'à'],
];
// The longest of them: "&eacute;".
const WRITTEN_LENGTH = 8;

/** The text with one character for each of these, and where each character starts in the text. */
function readable(text: string): { read: string; starts: number[] } {
  const read: string[] = [];
  const starts: number[] = [];
  for (let at = 0; at < text.length; ) {
    const here = text[at];
    let length = 1;
    let character = here;
    if (here === '&' || here === '’' || here === '\u00a0' || here === '\u202f') {
      const next = text.slice(at, at + WRITTEN_LENGTH);
      for (const [written, as] of WRITTEN) {
        const found = written.exec(next);
        if (found) {
          [length, character] = [found[0].length, as];
          break;
        }
      }
    }
    read.push(character);
    starts.push(at);
    at += length;
  }
  starts.push(text.length);
  return { read: read.join(''), starts };
}

const F = '(?:flagged by the model, ?to verify|signalée?s? par le modèle, ?à vérifier)';
const LIMIT = '(?:23|33)';
const OR_MORE = `${LIMIT} (?:or more|ou plus)`;
const NO_LETTER = '(?<![\\p{L}\\p{N}])';
const SCREENING = '(?:screening|dépistage) ?: ?';
const AT_LEAST = `(?:at least|au moins) 23 \\((?:model's (?:estimate|sum)|(?:estimation|somme) du modèle) [^()\\n]{1,40}\\)`;
/**
 * Where DeepCORO-SYNTAX and study-service wrote the flag: right after a SYNTAX score, its category
 * or its screening. Only the groups named `flag` and `second` go.
 */
const SYNTAX_FLAGS: readonly RegExp[] = [
  `${NO_LETTER}(?:syntax score|score syntax de) ${OR_MORE}(?<flag> ?\\(${F}\\))`,
  `${NO_LETTER}(?:intermediate \\(23[–-]32\\)|high \\(33 or more\\)|intermédiaire \\(23(?: à |[–-])32\\)|élevée? \\(33 ou plus\\))(?<flag>, ?${F})`,
  `${NO_LETTER}(?:estimated syntax score ?: ?~?[\\d.<]{1,6} points|score syntax estimé ?: ?~?[\\d,<]{1,6} points|(?:syntax band, severity head|catégorie syntax, tête de sévérité) ?: ?[^;\\n]{1,12}?) ?; ?${SCREENING}${OR_MORE}(?<flag>, ?${F})`,
  `${NO_LETTER}syntax score under 23; from \\d+\\.\\d+: 23 or more(?<flag>, ?${F})(?:; from \\d+\\.\\d+: 33 or more(?<second>, ?${F}))?`,
  `${NO_LETTER}(?:estimated syntax score|score syntax estimé) ?: ?${AT_LEAST}(?<flag> ?; ?${F})`,
  `${NO_LETTER}syntax (?:≥|>=) ?${LIMIT} \\((?<flag>${F} ?; ?)`,
].map(shape => new RegExp(shape, 'dgiu'));
/** The same in the value of a line whose label is the SYNTAX score. */
const SYNTAX_VALUE_FLAGS: readonly RegExp[] = [
  `^ ?(?:[^;\\n]{1,80}? ?; ?${SCREENING})?${OR_MORE}(?<flag>, ?${F})`,
  `^ ?${AT_LEAST}(?<flag> ?; ?${F})`,
].map(shape => new RegExp(shape, 'dgiu'));

const HAS_FLAG = /(?:by|par)(?:\s|&nbsp;|&#160;|&#xa0;)(?:the|le)(?:\s|&nbsp;|&#160;|&#xa0;)mod/i;

/**
 * A text without the flag right after a positive screen of DeepCORO-SYNTAX, wherever it is in the
 * text. `ofSyntax`: the text is the value of a line whose label is the SYNTAX score. Only the flag
 * is taken out: every other character is as written, and so is a flag that follows anything else.
 */
export function withoutSyntaxFlag(text: string, ofSyntax = false): string {
  if (!HAS_FLAG.test(text)) {
    return text;
  }
  const { read, starts } = readable(text);
  const spans: [number, number][] = [];
  for (const shape of ofSyntax ? [...SYNTAX_FLAGS, ...SYNTAX_VALUE_FLAGS] : SYNTAX_FLAGS) {
    for (const found of read.matchAll(shape)) {
      for (const name of ['flag', 'second']) {
        const span = found.indices?.groups?.[name];
        if (span) {
          spans.push([starts[span[0]], starts[span[1]]]);
        }
      }
    }
  }
  // From the end, so that the places before stay true; no two shapes share a flag.
  return spans
    .sort((a, b) => b[0] - a[0])
    .reduce(
      (shown, [from, to], index, all) =>
        index > 0 && to > all[index - 1][0] ? shown : shown.slice(0, from) + shown.slice(to),
      text
    );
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
