// The viewer does not say that a lesion is "flagged by the model, to verify" (clinical lead,
// 2026-12-28). Results stored by earlier versions of the models are cleaned when shown, by a strict
// list of the shapes that they wrote. Any other text comes back as it is, also with the words in it:
// old words that stay are better than a changed meaning.
//
// Shapes written, F being the flag (pacs-ai-backend 1f16ae64, cardio-agent origin/main):
//   A  DeepCORO-JEPA 2.2.11 to 2.2.13 (fr7, fr8) and DeepCoro_CLIP generic 1.2.3 (fr8),
//      final_reading.py `_item`, also in the diagnosis, the page and the report elements of
//      study-service: "mid LCx mild to moderate ~40% (F)", "OM1, OM2 légères ~20 % (F)", and
//      "mid mild to moderate ~40% (F)" beside the name of the vessel.
//   A  The chat, stenosis_scale.py `said_beside`: "Left main stenosis 27 % (mild, F)",
//      "stenosis (27 %, mild, F)", "stenosis, 35%, F", where F ends in "to check".
//   B  A segment alone: "ramus (F)" becomes "ramus: stenosis flagged".
// Left as written: brackets with more in them ("(calcified; F)", "(mild to moderate; F)"), a flag
// without brackets ("ramus F"), "Mild (F)" and the legend of the page, the sentences of
// DeepCORO-SYNTAX and of the rule that counts the vessels, "(moderate, flagged by the model)".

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
    .map(name => name.replace(/[()]/g, '\\$&'))
    .join('|')})`;
const SEGMENT = oneOf(SEGMENT_NAMES);
const LABEL = oneOf([...VESSELS, 'Left main', 'Tronc commun']);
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
  `((?<!\\p{L})(?:(?:${NAMED}|stenosis) ${PERCENTAGE} \\((?:${MILD})|stenosis \\(${PERCENTAGE}, (?:${MILD})|stenosis, ${PERCENTAGE})), ${CHAT_FLAG}(?=\\)|$|[\\n;.]| [|;])`,
  'gu'
);

const ALONE = new RegExp(`^(${SEGMENT}) \\((?:flagged|(signalée?)(s?)) [^()]*\\)$`, 'u');
const BARE = new RegExp(`^(?:${SEGMENT}|${LABEL})$`, 'u');
// The other items of a vessel line.
const ITEM = new RegExp(
  `^(?:${oneOf([...SEGMENT_NAMES, ...VESSELS])}(?: (?:${WORD}|normale?|occluded|occlus(?:es?)?))?(?: ${PERCENTAGE})?(?: \\([^()]*\\))?` +
    '|normale?|no significant disease|pas de maladie significative|mild disease elsewhere|atteinte légère ailleurs)$',
  'u'
);
const SENTENCE_START = new RegExp(`^(?:(?:[-*]|\\d{1,2}\\)) )?(?:${LABEL} ?: )?`, 'u');
const JOINT = /^ ?(?:then |puis )?/;

/** The items of a sentence, each with the separator after it; null when its brackets do not close. */
function itemsOf(sentence: string): { item: string; joint: string }[] | null {
  const items = [{ item: '', joint: '' }];
  for (const [token] of sentence.matchAll(/[^();,]+|\([^()]*\)|[;,()]/g)) {
    if (token === '(' || token === ')') {
      return null;
    }
    const last = items[items.length - 1];
    if (token === ';' || token === ',') {
      last.joint = token;
      items.push({ item: '', joint: '' });
    } else {
      last.item += token;
    }
  }
  return items;
}

/** Shape B in a sentence; null when the sentence is not a line of the models. */
function withStenosisFlagged(sentence: string): string | null {
  // "1. Left main": the number is a sentence.
  if (/^\d{0,2}$/.test(sentence)) {
    return sentence;
  }
  const start = (SENTENCE_START.exec(sentence) as RegExpExecArray)[0];
  const items = itemsOf(sentence.slice(start.length));
  if (!items) {
    return null;
  }
  let shown = start;
  let isAfterName = false;
  for (const { item, joint } of items) {
    const lead = (JOINT.exec(item) as RegExpExecArray)[0];
    // " ; " of French.
    const space = joint === ';' && item.endsWith(' ') ? ' ' : '';
    const words = item.slice(lead.length, item.length - space.length);
    const alone = ALONE.exec(words);
    if (alone && new RegExp(`${BRACKET}$`, 'u').test(words)) {
      const [, name, french, plural] = alone;
      // "D1, D2 (F)": only the plural says that it is of both.
      if (isAfterName !== !!plural) {
        return null;
      }
      shown += `${lead}${name}${french ? ` : sténose${plural} signalée${plural}` : ': stenosis flagged'}`;
      isAfterName = false;
    } else if (ITEM.test(words)) {
      shown += lead + words;
      isAfterName = BARE.test(words) && joint === ',';
    } else {
      return null;
    }
    shown += space + joint;
  }
  return shown;
}

/**
 * A text without the flag of the model, in the shapes listed above: the bracket goes after the
 * percentage that the model gives, and a segment alone reads "ramus: stenosis flagged", as the
 * models write it now. Everything else is the same text.
 */
export function withoutModelFlag(text: string): string {
  if (!/ (?:by the|par le) mod/.test(text)) {
    return text;
  }
  const shown = text.replace(AFTER_PERCENTAGE, '$1').replace(IN_CHAT, '$1');
  // B is read only in a text that has nothing but lines of the models: "Aneurysm: mid LAD (F)" is
  // not a stenosis.
  const sentences: string[] = [];
  for (const part of shown.split(/(\.(?:\s+|$)|\n+)/)) {
    const isSeparator = sentences.length % 2 === 1;
    const sentence = isSeparator ? part : withStenosisFlagged(part);
    if (sentence === null) {
      return shown;
    }
    sentences.push(sentence);
  }
  return sentences.join('');
}

// Deeper than any result that is shown.
const MAX_DEPTH = 64;
// A text of a JSON document; the name of a field has a colon after it.
const JSON_TEXT = /"[^"\\]*(?:\\.[^"\\]*)*"(\s*:)?/g;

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
  return text.replace(JSON_TEXT, (written: string, colon?: string) => {
    if (colon) {
      return written;
    }
    const value: string = JSON.parse(written);
    const cleaned = withoutModelFlagIn(value, depth + 1);
    return cleaned === value ? written : JSON.stringify(cleaned);
  });
}

const CARD = /(```cardio-card[ \t]*\r?\n)([\s\S]*?)(\r?\n```)/g;

/** An answer of the chat: its Markdown, and the texts of its cards, which are JSON. */
export function withoutModelFlagInAnswer(answer: string): string {
  const kept: string[] = [];
  let done = 0;
  for (const match of answer.matchAll(CARD)) {
    const [card, open, body, close] = match;
    const start = match.index as number;
    kept.push(withoutModelFlag(answer.slice(done, start)));
    kept.push(open, withoutModelFlagInJSON(body, 0) ?? withoutModelFlag(body), close);
    done = start + card.length;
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
