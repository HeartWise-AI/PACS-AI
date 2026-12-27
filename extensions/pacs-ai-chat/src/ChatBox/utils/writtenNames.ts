// "DeepCORO-JEPA 2.2.6, run 1 of 7 [1]": finds the name of a model as an answer writes it right
// before the number of its reference, so that the name itself is the mark.
import type { ChatModelResultCitation } from '../types';

export interface InlineNode {
  type: string;
  value?: string;
  children?: InlineNode[];
  data?: Record<string, unknown>;
}

const LETTER = /[\p{L}\p{N}_-]/u;
// The end of a sentence, a clause or a line. The number of a run stays with the name before it.
const BREAK = /[.;:!?](?:\s|$)|,\s(?!(?:run|exécution)\s\d)|\s[–—]\s|\n/iu;
const CLAUSE_START = /[.;:!?,()\n–—]/;
const REPORT_BEFORE = /(?:rapport|report)\s$/i;
// "Lecture combinée (PanEcho + EchoAlign)": more words than this are the sentence, not the name.
const MAX_WORDS_BEFORE = 3;

/** The names an answer can give the model of a citation: also "A + B" for "Echo ensemble (A + B)". */
function namesOf({ modelName, title }: ChatModelResultCitation): string[] {
  const names = [modelName, title ?? ''].map(name => name.trim()).filter(Boolean);
  const combined = names.flatMap(name => {
    const inner = name.slice(name.indexOf('(') + 1, name.lastIndexOf(')'));
    return name.endsWith(')') && inner.includes(' + ') ? [inner] : [];
  });
  return [...new Set([...names, ...combined])];
}

/** Where `name` is written last in `text` as whole words, whatever its case. */
function lastWritten(text: string, name: string): { start: number; end: number } | null {
  const pattern = new RegExp(name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'giu');
  let found: { start: number; end: number } | null = null;
  for (const match of text.matchAll(pattern)) {
    const start = match.index ?? 0;
    const end = start + match[0].length;
    if (!LETTER.test(text[start - 1] ?? ' ') && !LETTER.test(text[end] ?? ' ')) {
      found = { start, end };
    }
  }
  return found;
}

/** Whether `text` names the model of `citation`. */
export const isNamedIn = (text: string, citation: ChatModelResultCitation): boolean =>
  namesOf(citation).some(name => lastWritten(text, name) !== null);

/** Where the name begins when `text` closes a parenthesis opened before it, or null. */
function beforeParenthesis(text: string, start: number, isCombined: boolean): number | null {
  const open = text.lastIndexOf('(', start - 1);
  if (open < 0 || start === 0 || /[)\n]/.test(text.slice(open, start))) {
    return null;
  }
  if (!isCombined) {
    return open;
  }
  let from = open;
  while (from > 0 && !CLAUSE_START.test(text[from - 1])) from -= 1;
  const words = text.slice(from, open);
  const count = words.split(/\s/).filter(Boolean).length;
  return count && count <= MAX_WORDS_BEFORE ? from + words.length - words.trimStart().length : open;
}

/**
 * Where the name of the model of `citation` begins in `text`, the text right before its number, or
 * null when the end of `text` does not name it. `models`: the models the answer cites.
 */
export function writtenNameStart(
  text: string,
  citation: ChatModelResultCitation,
  models: readonly ChatModelResultCitation[]
): number | null {
  for (const name of namesOf(citation)) {
    const written = lastWritten(text, name);
    if (!written) {
      continue;
    }
    const after = text.slice(written.end);
    const namesAnother =
      after.includes('+') ||
      models.some(model => model.modelName !== citation.modelName && isNamedIn(after, model));
    if (BREAK.test(after) || namesAnother) {
      continue;
    }
    let depth = 0;
    let lowest = 0;
    for (const character of after) {
      if (character === '(') depth += 1;
      if (character === ')') depth -= 1;
      lowest = Math.min(lowest, depth);
    }
    // The number is in a parenthesis that the name is not in, or outside of more than one.
    if (depth > lowest || lowest < -1) {
      continue;
    }
    if (lowest === -1) {
      const start = beforeParenthesis(text, written.start, name.includes(' + '));
      if (start === null) {
        continue;
      }
      return start;
    }
    const report = REPORT_BEFORE.exec(text.slice(0, written.start));
    return report && !LETTER.test(text[report.index - 1] ?? ' ') ? report.index : written.start;
  }
  return null;
}

const INLINE_PARENTS = new Set(['strong', 'emphasis', 'delete']);

/** Whether a node is only text, maybe in bold: no link, line break, image or other mark. */
const isProse = (node: InlineNode): boolean =>
  node.type === 'text' ||
  node.type === 'inlineCode' ||
  (INLINE_PARENTS.has(node.type) && (node.children ?? []).every(isProse));

export const textOf = (node: InlineNode): string =>
  node.value ?? (node.children ?? []).map(textOf).join('');

/** `nodes` cut at a position of their text; a bold text that is cut is bold on both sides. */
function cutAt(nodes: InlineNode[], position: number): [InlineNode[], InlineNode[]] {
  const before: InlineNode[] = [];
  const after: InlineNode[] = [];
  let left = position;
  for (const node of nodes) {
    const { length } = textOf(node);
    if (left >= length) {
      before.push(node);
    } else if (left <= 0) {
      after.push(node);
    } else if (node.children) {
      const [first, second] = cutAt(node.children, left);
      before.push({ ...node, children: first });
      after.push({ ...node, children: second });
    } else {
      before.push({ ...node, value: node.value?.slice(0, left) });
      after.push({ ...node, value: node.value?.slice(left) });
    }
    left -= length;
  }
  return [before, after];
}

/** Takes the written name of the model of `citation` off the end of `nodes`, or null. */
export function takeWrittenName(
  nodes: InlineNode[],
  citation: ChatModelResultCitation,
  models: readonly ChatModelResultCitation[]
): InlineNode[] | null {
  let first = nodes.length;
  while (first > 0 && isProse(nodes[first - 1])) first -= 1;
  const prose = nodes.slice(first);
  const start = writtenNameStart(prose.map(textOf).join(''), citation, models);
  if (start === null) {
    return null;
  }
  const [before, name] = cutAt(prose, start);
  nodes.splice(first, prose.length, ...before);
  return name;
}
