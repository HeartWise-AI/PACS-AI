// The viewer does not say that a lesion or a score is "flagged by the model, to verify" (clinical
// lead, 2026-12-28): it reads with its own word and percentage. Results stored by earlier versions
// of the models, and the texts of servers that still write these words, are cleaned when shown.

const SPACE = '(?:\\s|&nbsp;|&#160;)';
const PHRASE = new RegExp(
  `(flagged|signal(?:é|e\\u0301)e?s?)${SPACE}+(?:by${SPACE}+the${SPACE}+model|par${SPACE}+le${SPACE}+mod(?:è|e\\u0300)le)(?!\\p{L})`,
  'giu'
);
const VERIFY = `(?:to${SPACE}+(?:verify|check)|à${SPACE}+vérifier)`;
// ", to verify" or " (to verify)".
const SUFFIX = new RegExp(`${SPACE}*(?:,${SPACE}*${VERIFY}(?!\\p{L})|\\(${VERIFY}\\))`, 'iuy');
const NOT_COUNTED = new RegExp(
  `${SPACE}*,${SPACE}*(?=(?:not counted|non comptée?s?)(?!\\p{L}))`,
  'iuy'
);
// What the method of a report says before the words in quotes.
const QUOTED_BEFORE =
  /(?:,\s+followed\s+by|\s+and\s+reads|,\s+suivi\s+de|\s+avec\s+la\s+mention)\s+[“"«]\s*$/;
const QUOTED_AFTER = /\s*[”"»]/y;
const ENTITY_END = /&#?[a-z0-9]{1,8};$/i;
const LETTER = /[\p{L}\p{N}]/u;

const SPACE_ENTITIES = ['&nbsp;', '&#160;'];

/** Where the spaces before `at` start, not before `from`. */
function spacesBefore(text: string, at: number, from: number, pattern = /\s/): number {
  let start = at;
  while (start > from) {
    if (pattern.test(text[start - 1])) {
      start -= 1;
    } else if (SPACE_ENTITIES.includes(text.slice(Math.max(from, start - 6), start))) {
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
    } else if (SPACE_ENTITIES.includes(text.slice(end, end + 6))) {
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
 * word stays: "ramus flagged", "3 severe, 1 flagged".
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

    const notCounted = endOf(NOT_COUNTED, text, last);
    if (isOpened && next === ')') {
      const [open, close] = withEmphasis(text, done, before - 1, after + 1);
      const from = spacesBefore(text, open, done, ON_LINE);
      const isLineStart = from === open && (from === 0 || '\n>'.includes(text[from - 1]));
      cut(from, isLineStart ? spacesAfter(text, close, ON_LINE) : close);
    } else if (isOpened && (next === ';' || next === ',')) {
      cut(first, spacesAfter(text, after + 1));
    } else if (isSeparated) {
      cut(spacesBefore(text, before - 1, done), last);
    } else if (notCounted !== null) {
      cut(first, notCounted);
    } else {
      const from = Math.max(done, first - 60);
      const quoted = QUOTED_BEFORE.exec(text.slice(from, first));
      const quoteEnd = endOf(QUOTED_AFTER, text, last);
      if (quoted && quoteEnd !== null) {
        cut(from + quoted.index, quoteEnd);
      } else {
        cut(wordEnd, suffixEnd ?? phraseEnd);
      }
    }
  }
  return done ? kept.join('') + text.slice(done) : text;
}

// Deeper than any result that is shown.
const MAX_DEPTH = 64;

/** The same for every text of a stored result; the same object when none has the flag. */
export function withoutModelFlagIn<T>(value: T, depth = 0): T {
  if (typeof value === 'string') {
    return withoutModelFlag(value) as T;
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
