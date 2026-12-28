// The viewer does not say that a lesion or a score is "flagged by the model, to verify" (clinical
// lead, 2026-12-28): it reads with its own word and percentage. Results stored by earlier versions
// of the models, and the texts of servers that still write these words, are cleaned when shown.

const SPACE = '(?:\\s|&nbsp;|&#160;|&#xa0;)';
// A letter, the same as two characters, or as an entity of a report page.
const E_ACUTE = '(?:é|e\\u0301|&eacute;|&#233;|&#xe9;)';
const E_GRAVE = '(?:è|e\\u0300|&egrave;|&#232;|&#xe8;)';
const A_GRAVE = '(?:à|a\\u0300|&agrave;|&#224;|&#xe0;)';
const PHRASE = new RegExp(
  `(flagged|signal${E_ACUTE}e?s?)${SPACE}+(?:by${SPACE}+the${SPACE}+model|par${SPACE}+le${SPACE}+mod${E_GRAVE}le)(?!\\p{L})`,
  'giu'
);
const VERIFY = `(?:to${SPACE}+(?:verify|check)|${A_GRAVE}${SPACE}+v${E_ACUTE}rifier)`;
// ", to verify" or " (to verify)".
const SUFFIX = new RegExp(`${SPACE}*(?:,${SPACE}*${VERIFY}(?!\\p{L})|\\(${VERIFY}\\))`, 'iuy');
const NOT_COUNTED = new RegExp(
  `${SPACE}*,${SPACE}*(?=(?:not${SPACE}+counted|non${SPACE}+compt${E_ACUTE}e?s?)(?!\\p{L}))`,
  'iuy'
);
// What the method of a report says of the words in quotes, up to the opening quote and its bracket,
// then the closing quote of the same kind.
const QUOTED = [
  ['(?:“|&ldquo;)', '(?:”|&rdquo;)'],
  ['(?:"|&quot;)', '(?:"|&quot;)'],
  ['(?:«|&laquo;)', '(?:»|&raquo;)'],
].map(([open, close]) => ({
  before: new RegExp(
    `(?:,${SPACE}+followed${SPACE}+by|${SPACE}+and${SPACE}+reads|,${SPACE}+suivie?s?${SPACE}+de|${SPACE}+avec${SPACE}+la${SPACE}+mention)${SPACE}+${open}${SPACE}*(\\(?)${SPACE}*$`,
    'iu'
  ),
  after: new RegExp(`${SPACE}*${close}`, 'iuy'),
  afterBracket: new RegExp(`${SPACE}*\\)${SPACE}*${close}`, 'iuy'),
}));
const ENTITY_END = /&#?[a-z0-9]{1,8};$/i;
const LETTER = /[\p{L}\p{N}]/u;

// All of six characters.
const SPACE_ENTITIES = ['&nbsp;', '&#160;', '&#xa0;'];
const isSpaceEntity = (text: string) => SPACE_ENTITIES.includes(text.toLowerCase());

// How far back the words before a flag are read.
const REACH = 120;
const isWord = (words: string) => `(?<![\\p{L}\\p{N}])(?:${words})(?![\\p{L}\\p{N}])`;
// Where an item ends: "OM1 severe ~80%, ramus", "LAD severe and left main". Not in a number.
const BOUNDARY = new RegExp(
  `[;:\\n·&+/]|[.,](?!\\d)|\\s[–—-]\\s|${isWord('and|then|but|with|et|puis|mais|avec')}`,
  'iu'
);
const VESSEL = isWord(
  'left main|LM|LMCA|LAD|LCX?|CX|RCA|PDA|PLV?B?|D ?\\d|OM ?\\d?|DIAG ?\\d?|MARG ?\\d?|ramus|diagonals?|marginals?|septals?|circumflex|anterior descending|right coronary|posterolateral' +
    '|tronc commun|TC|TCG|IVA|CD|IVP|RVG|diagonales?|marginales?|septales?|circonflexe|interventriculaire|coronaire droite|bissectrice|postérolatérale' +
    '|prox|mid|dist|proximal|distal|proximale|moyenne|distale'
);
const VESSELS = new RegExp(VESSEL, 'giu');
const ONLY_VESSELS = new RegExp(`^(?:[\\s*_]*${VESSEL})+[\\s*_]*$`, 'iu');
const ENDS_WITH_VESSEL = new RegExp(`${VESSEL}[\\s*_]*(?:\\([^()]*\\)[\\s*_]*)*$`, 'iu');
const AFTER_VESSEL = new RegExp(`${VESSEL}[\\s*_]*:[\\s*_]*$`, 'iu');
// How severe a lesion or a score is. A number alone is that of a list, a segment or a count.
const VALUE = new RegExp(
  `[1-9]\\d*(?:[.,]\\d+)?\\s*%|[≥≤<>]\\s*\\d|\\d+\\s*(?:or more|ou plus)|^[\\s*_]*(?:yes|no|oui|non)[\\s*_]*$|${isWord(
    'mild|moderate|intermediate|severe|critical|significant|occluded|high|low|positive|negative' +
      '|légère?s?|modérée?s?|intermédiaires?|sévères?|critiques?|significatifs?|significatives?|occlus|occluses?|élevée?s?|faibles?|positifs?|positives?|négatifs?|négatives?'
  )}`,
  'iu'
);
// "not severe", "pas de sténose sévère".
const NEGATED = new RegExp(
  `${isWord('not|no|without|never|pas|sans|aucune?')}(?:\\s+\\p{L}+){1,3}`,
  'giu'
);
const GOES_ON = new RegExp(`^${isWord('and|then|but|et|puis|mais')}`, 'iu');
// What is flagged is not a stenosis.
const OTHER_FINDING = /thromb|calcif|CTO|chroni|occlusion|stent|syntax|score|dissection/iu;

/** A text without the marks of a page. */
const wordsOf = (text: string): string =>
  text
    .normalize('NFC')
    .replace(/<\/?(?:td|th|tr|li|p|dd|dt|div|h\d|br)(?![a-z])[^<>]*>/gi, '\n')
    .replace(/<\/?[a-z][^<>]*>/gi, ' ')
    .replace(/&(?:#x?)?[a-z0-9]{1,8};/gi, ' ');
const itemsOf = (words: string): string[] => words.split(BOUNDARY);
const lastItem = (words: string): string => itemsOf(words).pop() as string;

/** Whether an item says how severe its last vessel is. */
function saysValue(item: string): boolean {
  const last = [...item.matchAll(VESSELS)].pop();
  const said = last ? item.slice((last.index as number) + last[0].length) : item;
  return VALUE.test(said.replace(NEGATED, ' '));
}

/** Where the bracket that is open at `at` starts, not before `from`; -1 when none is. */
function openBracket(text: string, at: number, from: number): number {
  let closed = 0;
  for (let i = at - 1; i >= from; i--) {
    if (text[i] === ')') {
      closed += 1;
    } else if (text[i] === '(' && closed-- === 0) {
      return i;
    }
  }
  return -1;
}

/** Where the spaces before `at` start, not before `from`. */
function spacesBefore(text: string, at: number, from: number, pattern = /\s/): number {
  let start = at;
  while (start > from) {
    if (pattern.test(text[start - 1])) {
      start -= 1;
    } else if (isSpaceEntity(text.slice(Math.max(from, start - 6), start))) {
      start -= 6;
    } else {
      break;
    }
  }
  return start;
}

/** Where the spaces after `at` end. */
function spacesAfter(text: string, at: number, pattern = /\s/): number {
  let end = at;
  while (end < text.length) {
    if (pattern.test(text[end])) {
      end += 1;
    } else if (isSpaceEntity(text.slice(end, end + 6))) {
      end += 6;
    } else {
      break;
    }
  }
  return end;
}

/** Where `pattern` (sticky) ends when it is found at `at`, or null. */
function endOf(pattern: RegExp, text: string, at: number): number | null {
  pattern.lastIndex = at;
  return pattern.test(text) ? pattern.lastIndex : null;
}

/** With the same Markdown emphasis on both sides. */
function withEmphasis(text: string, from: number, start: number, end: number): [number, number] {
  let [first, last] = [start, end];
  while (first > from && '*_'.includes(text[first - 1]) && text[last] === text[first - 1]) {
    first -= 1;
    last += 1;
  }
  return [first, last];
}

const ON_LINE = /[^\S\r\n]/;

/**
 * What the flag becomes after `words`, in the words of the models: "ramus: stenosis flagged". Of
 * another finding, or of what has no name here, only that it is flagged.
 */
function shortForm(words: string, flag: string): string {
  const item = lastItem(words).replace(/\([^()]*\)/g, ' ');
  const isFrench = /^signal/i.test(flag);
  if (!item.match(VESSELS) || OTHER_FINDING.test(item)) {
    return `${isFrench ? ' :' : ':'} ${flag.toLowerCase()}`;
  }
  // "D1, D2".
  const names = itemsOf(words.split(/[;:\n]|\.(?!\d)/).pop() as string);
  const isPlural = isFrench
    ? /s$/i.test(flag)
    : names.length > 1 && names.slice(-2).every(name => ONLY_VESSELS.test(name));
  return isFrench
    ? ` : ${isPlural ? 'sténoses signalées' : 'sténose signalée'}`
    : `: ${isPlural ? 'stenoses' : 'stenosis'} flagged`;
}

/**
 * A text without the flag of the model, in English and French. The flag is only deleted, with its
 * bracket or its separator, where the same item says how severe the lesion is: "mild ~20%
 * (calcified)". Everywhere else it is all that is said of the lesion, and it is written as the
 * models write it now: "ramus: stenosis flagged". A name never stays alone.
 */
export function withoutModelFlag(text: string): string {
  const kept: string[] = [];
  // Everything before it is kept or cut.
  let done = 0;
  const cut = (from: number, to: number, instead = '') => {
    kept.push(text.slice(done, Math.max(done, from)), instead);
    done = Math.max(done, to);
  };

  for (const match of text.matchAll(PHRASE)) {
    const start = match.index as number;
    const phraseEnd = start + match[0].length;
    const wordEnd = start + match[1].length;
    if (start < done || (start > 0 && LETTER.test(text[start - 1]))) {
      continue;
    }
    const suffixEnd = endOf(SUFFIX, text, phraseEnd);
    const [first, last] = withEmphasis(text, done, start, suffixEnd ?? phraseEnd);
    const before = spacesBefore(text, first, done);
    const after = spacesAfter(text, last);
    const previous = before > done ? text[before - 1] : '';
    const next = text[after] ?? '';
    const isOpened = previous === '(';
    const isSeparated =
      previous === ',' ||
      (previous === ';' && !ENTITY_END.test(text.slice(Math.max(done, before - 11), before)));

    if (suffixEnd === null) {
      // Without "to verify" only as a note of its own: other sentences are left as they are.
      if (!(isOpened || isSeparated) || (next !== ')' && next !== ';')) {
        continue;
      }
    } else if (
      LETTER.test(text[spacesAfter(text, last, ON_LINE)] ?? '') &&
      !GOES_ON.test(text.slice(spacesAfter(text, last, ON_LINE), after + 8))
    ) {
      // "..., to verify on the images": the sentence goes on.
      cut(wordEnd, phraseEnd);
      continue;
    }

    const from = Math.max(done, first - REACH);
    const isQuoted = QUOTED.some(({ before: opening, after: closing, afterBracket }) => {
      const quoted = opening.exec(text.slice(from, first));
      const end = quoted && endOf(quoted[1] ? afterBracket : closing, text, last);
      if (!quoted || end === null) {
        return false;
      }
      cut(from + quoted.index, end);
      return true;
    });
    if (isQuoted) {
      continue;
    }

    const flagWord = match[1];
    const end = suffixEnd ?? phraseEnd;
    const reach = Math.max(0, first - REACH);
    const lineFrom = reach + text.slice(reach, before).lastIndexOf('\n') + 1;
    // The words before the flag, its bracket or its separator.
    const wordsEnd = isOpened || isSeparated ? before - 1 : first;
    const bracket = isOpened ? before - 1 : openBracket(text, wordsEnd, lineFrom);
    const inner = wordsOf(text.slice(bracket < 0 ? lineFrom : bracket + 1, wordsEnd));
    const owner = bracket < 0 ? inner : wordsOf(text.slice(lineFrom, bracket));
    const isOfInner = bracket < 0 || !!lastItem(inner).match(VESSELS);
    const words = isOfInner ? inner : owner;
    const item = lastItem(words);

    if (!isOpened && !isSeparated) {
      const notCounted = endOf(NOT_COUNTED, text, last);
      if (notCounted !== null && /(?:^|\s)l[eé]sions?\s*$/i.test(item)) {
        cut(first, notCounted);
      } else if (
        ENDS_WITH_VESSEL.test(item) &&
        !OTHER_FINDING.test(item.replace(/\([^()]*\)/g, ' '))
      ) {
        cut(before, last, shortForm(words, flagWord));
      } else if (!item.trim() && AFTER_VESSEL.test(words)) {
        // "Left main: flagged by the model, to verify".
        const name = words.replace(/[\s*_]*:[\s*_]*$/, '');
        cut(start, end, shortForm(name, flagWord).replace(/^ ?: /, ''));
      } else {
        cut(wordEnd, end);
      }
      continue;
    }

    const isSaid = item.trim()
      ? saysValue(item) || (!isOfInner && itemsOf(inner).some(saysValue))
      : // "(flagged by the model, to verify) mild".
        isOpened &&
        next === ')' &&
        saysValue(itemsOf(wordsOf(text.slice(after + 1, after + REACH)))[0]);
    // Before the bracket: "D1: stenosis flagged (calcified)".
    const at = isOfInner
      ? spacesBefore(text, wordsEnd, done)
      : spacesBefore(text, withEmphasis(text, done, bracket, after + 1)[0], done, ON_LINE);
    if (!isSaid) {
      if (!item.trim() || (!isOfInner && bracket < done)) {
        // No name to say it of.
        cut(wordEnd, end);
        continue;
      }
      cut(at, at, shortForm(words, flagWord));
    }
    if (isOpened && next === ')') {
      const [open, close] = withEmphasis(text, done, before - 1, after + 1);
      const gap = spacesBefore(text, open, done, ON_LINE);
      const isLineStart = gap === open && (gap === 0 || '\n>'.includes(text[gap - 1]));
      cut(gap, isLineStart ? spacesAfter(text, close, ON_LINE) : close);
    } else if (isOpened) {
      cut(first, next === ';' || next === ',' ? spacesAfter(text, after + 1) : last);
    } else {
      cut(spacesBefore(text, wordsEnd, done), last);
    }
  }
  return done ? kept.join('') + text.slice(done) : text;
}

// What the rule that counts the diseased vessels and DeepCORO-SYNTAX 6.2.0 write in a line that has
// no label.
const NOT_COUNTED_LESIONS = new RegExp(
  `(?:Lesions?${SPACE}+flagged|L${E_ACUTE}sions?${SPACE}+signal${E_ACUTE}es?)${SPACE}[^.,;:()]{1,40},${SPACE}+${VERIFY},${SPACE}+(?:not${SPACE}+counted|non${SPACE}+compt${E_ACUTE}e)`,
  'giu'
);
const SYNTAX_SCORE = new RegExp(
  `(?:SYNTAX${SPACE}+score|score${SPACE}+SYNTAX${SPACE}+de)${SPACE}+\\d+${SPACE}+(?:or${SPACE}+more|ou${SPACE}+plus)${SPACE}+\\([^()]{1,80}\\)`,
  'giu'
);

/** Only these sentences, in a line that can hold words of the user. */
export const withoutRuleFlag = (text: string): string =>
  [NOT_COUNTED_LESIONS, SYNTAX_SCORE].reduce(
    (shown, pattern) => shown.replace(pattern, sentence => withoutModelFlag(sentence)),
    text
  );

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
