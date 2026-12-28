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
// "~20%", "(23–32)", not the "(D1)" of a name.
const ENDS_WITH_VALUE = /(?:%|\((?:[^()]*[^\p{L}\p{N}()])?\d[^()]*\))[*_\s]*$/u;
const FINDING =
  /[%≥≤<>~]|(?<![\p{L}\p{N}])(?:\d|mild|moderate|intermediate|severe|critical|significant|high|low|occlu|stenos|positive|negative|yes|no(?!\p{L})|oui|non(?!\p{L})|légère?|léger|modéré|intermédiaire|sévère|critique|significati|élevé|faible|sténos|positi|négati)/iu;

/** The words before `at` without the marks of a page, and those of the last item only. */
function wordsBefore(text: string, at: number, from: number): { all: string; item: string } {
  const all = text
    .slice(Math.max(from, at - REACH), at)
    .replace(/<[^<>]*>/g, ' ')
    .replace(/&(?:#x?)?[a-z0-9]{1,8};/gi, ' ')
    .normalize('NFC');
  return { all, item: all.split(/[;:\n]/).pop() as string };
}

/** Where the line of `at` starts, as far as the words before a flag are read. */
const lineStart = (text: string, at: number) => {
  const from = Math.max(0, at - REACH);
  return from + text.slice(from, at - 1).lastIndexOf('\n') + 1;
};

/** Whether `words` end inside a bracket. */
const isInBracket = (words: string) => words.lastIndexOf('(') > words.lastIndexOf(')');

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
 * A text without the flag of the model, in English and French. The flag goes with its bracket, or
 * with its separator when the bracket or the line says other things: "mild ~20% (calcified)".
 * Where it is all that is said of a segment that has no percentage, or what is counted, its first
 * word stays: "ramus flagged", "Left main (flagged)", "3 severe, 1 flagged".
 */
export function withoutModelFlag(text: string): string {
  const kept: string[] = [];
  // Everything before it is kept or cut.
  let done = 0;
  const cut = (from: number, to: number) => {
    kept.push(text.slice(done, Math.max(done, from)));
    done = to;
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
    } else if (LETTER.test(text[spacesAfter(text, last, ON_LINE)] ?? '')) {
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

    const notCounted = endOf(NOT_COUNTED, text, last);
    // Without another word on the lesion, that of the flag stays.
    const said =
      isOpened || isSeparated ? wordsBefore(text, before - 1, lineStart(text, before)) : null;
    const isAllSaid =
      !!said &&
      (isOpened
        ? !!said.item.trim() && !FINDING.test(said.item)
        : !isInBracket(said.all) && !ENDS_WITH_VALUE.test(said.all));
    if (isAllSaid && (isSeparated || next === ')')) {
      cut(wordEnd, suffixEnd ?? phraseEnd);
    } else if (isOpened && next === ')') {
      const [open, close] = withEmphasis(text, done, before - 1, after + 1);
      const gap = spacesBefore(text, open, done, ON_LINE);
      const isLineStart = gap === open && (gap === 0 || '\n>'.includes(text[gap - 1]));
      cut(gap, isLineStart ? spacesAfter(text, close, ON_LINE) : close);
    } else if (isOpened && (next === ';' || next === ',')) {
      cut(first, spacesAfter(text, after + 1));
    } else if (isSeparated) {
      cut(spacesBefore(text, before - 1, done), last);
    } else if (notCounted !== null) {
      cut(first, notCounted);
    } else {
      cut(wordEnd, suffixEnd ?? phraseEnd);
    }
  }
  return done ? kept.join('') + text.slice(done) : text;
}

// The sentence of the rule that counts the diseased vessels.
const NOT_COUNTED_LESIONS = new RegExp(
  `(?:Lesions?${SPACE}+flagged|L${E_ACUTE}sions?${SPACE}+signal${E_ACUTE}es?)${SPACE}[^.,;:()]{1,40},${SPACE}+${VERIFY},${SPACE}+(?:not${SPACE}+counted|non${SPACE}+compt${E_ACUTE}e)`,
  'gu'
);

/** Only the sentence of that rule, in a line that can hold words of the user. */
export const withoutRuleFlag = (text: string): string =>
  text.replace(NOT_COUNTED_LESIONS, sentence => withoutModelFlag(sentence));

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

const CARD = /(```cardio-card[ \t]*\n)([\s\S]*?)(\n```)/g;

/** An answer of the chat: its Markdown, and the texts of its cards, which are JSON. */
export function withoutModelFlagInAnswer(answer: string): string {
  const kept: string[] = [];
  let done = 0;
  for (const match of answer.matchAll(CARD)) {
    const [card, open, body, close] = match;
    const start = match.index as number;
    kept.push(withoutModelFlag(answer.slice(done, start)));
    // One that cannot be read is not shown.
    kept.push(open, withoutModelFlagInJSON(body, 0) ?? body, close);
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
