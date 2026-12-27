import type { ChatCitation } from '../types';
import {
  citationAuthors,
  citationLinks,
  citationName,
  citationYear,
  formatCitationDate,
  pageKey,
  safeExternalURL,
  safeLink,
} from './citations';
import { LINK_DEFINITION } from './structuredAnswer';

/** An answer whose own list of sources is merged into the references shown under it. */
export interface MergedSources {
  text: string;
  // The sources of that list that are no citation, with the number each one has in the answer.
  others: { number: number; text: string }[];
  // What a line of that list said and its reference does not, by the number of the citation.
  notes: Map<number, string>;
  // What that list said of no source in particular.
  remark: string;
  // The link definitions of the answer, which the notes may need.
  definitions: string;
}

// "**Sources**" or "## Sources".
const HEADING = /^(?:\*\*([^*\n]+)\*\*|#{1,6} ([^\n]+))$/;
// "Sources", alone or before a remark ("Sources (PubMed)", "Sources — …"); not "Sources of embolism".
const SOURCES_HEADING = /^sources(?: ?[—–:([-]|$)/i;
// The start of a block of code, such as a card of the answer.
const FENCE = /^(?:```|~~~)/;
// A bullet or a row of a table.
const LIST_ITEM = /^(?:[-*+] |\|)/;
// "[title](address)", "[title][label]" or a bare address.
const LINK = /\]\(|\]\[|https?:\/\//i;
// "1. …", "1) …" or "[1] …".
const NUMBERED = /^(?:(\d{1,3})[.)]|\[(\d{1,3})\]) (.*)$/;

const plain = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

// A heading that only says that sources follow, in either language.
const BARE_SOURCES = new Set(['sources', 'références', 'references']);
// A line that is all bold, with or without a colon after it.
const BOLD_LINE = /^(?:\*\*[^*]+\*\*|__[^_]+__) ?:?$/;
const CARD_FENCE = /^```cardio-card/;
const RULE = /^(?:-{3,}|\*{3,}|_{3,})$/;

/** 1 to 6 for "#" to "######", 7 for a bold line, 0 for a row that is no heading. */
function headingLevel(row: string): number {
  const hashes = /^#{1,6}(?=\s)/.exec(row)?.[0].length;
  return hashes ?? (BOLD_LINE.test(row) ? 7 : 0);
}

const isBareSources = (row: string) =>
  headingLevel(row) > 0 && BARE_SOURCES.has(plain(row.normalize('NFC')));

/** `rows` without the headings of sources that have nothing under them. */
function withoutEmptySources(rows: string[], definitionRows: Set<string>): string[] {
  let fence = '';
  const isCode = rows.map(line => {
    const mark = FENCE.exec(line.trim())?.[0] ?? '';
    const inside = !!fence;
    if (mark && (!fence || fence === mark)) {
      fence = fence ? '' : mark;
    }
    return inside;
  });
  const result = [...rows];
  // From the end: a heading may be left empty by the one under it. `next`: the row that follows.
  let next = '';
  for (let i = rows.length - 1; i >= 0; i -= 1) {
    const row = rows[i].trim();
    if (!isCode[i] && isBareSources(row)) {
      const level = headingLevel(next);
      if (!next || CARD_FENCE.test(next) || (level > 0 && level <= headingLevel(row))) {
        result[i] = '';
        continue;
      }
    }
    // Neither a link definition nor a line across the answer is a content.
    if (row && (isCode[i] || !(definitionRows.has(row) || RULE.test(row)))) {
      // Code is a content, whatever it looks like.
      next = isCode[i] ? 'code' : row;
    }
  }
  return result;
}

/** The end of the parenthesis that opens at `start`, those of the address included, or -1. */
function closingParenthesis(text: string, start: number): number {
  let depth = 0;
  for (let i = start; i < text.length; i += 1) {
    if (text[i] === '(') depth += 1;
    else if (text[i] === ')') depth -= 1;
    if (depth === 0) return i;
  }
  return -1;
}

/** The Markdown link a line begins with: "[title](address)" or "[title][label]". */
function leadingLink(text: string, addresses: Map<string, string>) {
  const end = text.startsWith('[') ? text.indexOf(']') : -1;
  if (end < 0) {
    return null;
  }
  const close =
    text[end + 1] === '('
      ? closingParenthesis(text, end + 1)
      : text[end + 1] === '['
        ? text.indexOf(']', end + 1)
        : -1;
  if (close < 0) {
    return null;
  }
  const target = text.slice(end + 2, close).trim();
  const address =
    text[end + 1] === '(' ? target.split(/\s/)[0] : addresses.get(target.toLowerCase());
  return {
    title: text.slice(1, end),
    address: (address ?? '').replace(/^</, '').replace(/>$/, ''),
    markdown: text.slice(0, close + 1),
    rest: text.slice(close + 1),
  };
}

/** What a line says of a citation that its reference does not show. */
function unlisted(line: string, citation: ChatCitation, addresses: Map<string, string>): string {
  const name = citationName(citation);
  const links = citation.kind === 'web_source' ? citationLinks(citation) : [];
  const shown = [
    name,
    ...(citation.kind === 'web_source'
      ? [
          citationAuthors(citation),
          citation.publisher || citation.siteName,
          citationYear(citation),
          ...links.map(({ label }) => label),
        ]
      : [citation.modelName, formatCitationDate(citation.completedAt)]),
  ].map(text => ` ${plain(text ?? '')} `);
  const isShown = (text: string) => {
    const words = plain(text);
    return !words || shown.some(known => known.includes(` ${words} `));
  };

  const link = leadingLink(line, addresses);
  const address = safeExternalURL(link?.address);
  const isKnownLink =
    !!link &&
    isShown(link.title) &&
    (address
      ? links.some(({ href }) => pageKey(href) === pageKey(address))
      : // An address that is not opened is no loss; a page of the viewer is one.
        !safeLink(link.address));
  let rest = link ? link.rest : line;
  if (
    !link &&
    name &&
    line.toLowerCase().startsWith(name.toLowerCase()) &&
    !/^[\p{L}\p{N}]/u.test(line.slice(name.length))
  ) {
    rest = line.slice(name.length);
  }
  // " — Eur Heart J, 2024".
  rest = rest.replace(/^[\s—–:,.;-]+/, '');
  return [
    link && !isKnownLink ? link.markdown : '',
    rest.split(/[,;·—–()]/).every(isShown) ? '' : rest,
  ]
    .filter(Boolean)
    .join(' — ');
}

/**
 * The rows of a "Sources" list among `rows`. It ends where the numbers start again, at a numbered
 * row after an empty line that is not visibly a source, and at another heading, a bullet, a table or
 * a block of code. What follows is not of the sources, and stays where it is.
 */
function endOfSources(rows: string[], byIndex: Map<number, ChatCitation>): number {
  let last = 0;
  let isAfterGap = false;
  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i].trim();
    if (!row) {
      isAfterGap = last > 0;
      continue;
    }
    const numbered = NUMBERED.exec(row);
    if (numbered) {
      const number = Number(numbered[1] ?? numbered[2]);
      const citation = byIndex.get(number);
      // A step may well name a model.
      const title = citation?.kind === 'web_source' ? plain(citationName(citation)) : '';
      const isSource =
        LINK.test(row) || (!!title && ` ${plain(numbered[3])} `.startsWith(` ${title} `));
      if (number <= last || (isAfterGap && !isSource)) {
        return i;
      }
      last = number;
    } else if (
      isAfterGap ||
      FENCE.test(row) ||
      HEADING.test(row) ||
      (LIST_ITEM.test(rows[i]) && !LINK.test(row))
    ) {
      return i;
    }
    isAfterGap = false;
  }
  return rows.length;
}

/**
 * Takes the "Sources" list out of an answer that has one, since its citations are listed under
 * it. Nothing it says is lost: see MergedSources.
 */
export function mergeSources(text: string, citations: ChatCitation[]): MergedSources {
  const byIndex = new Map(citations.map(citation => [citation.index, citation]));
  const definitions = text.match(LINK_DEFINITION) ?? [];
  const definitionRows = new Set(definitions.map(definition => definition.trim()));
  const addresses = new Map<string, string>();
  for (const definition of definitions) {
    const end = definition.indexOf(']:');
    const label = definition.slice(definition.indexOf('[') + 1, end).toLowerCase();
    addresses.set(
      label,
      definition
        .slice(end + 2)
        .trim()
        .split(/\s/)[0]
    );
  }

  const notes = new Map<number, string>();
  const others: MergedSources['others'] = [];
  const remarks: string[] = [];
  const kept: string[] = [];
  let rows = text.split('\n');
  while (rows.length) {
    const [row, ...rest] = rows;
    rows = rest;
    const match = HEADING.exec(row.trim());
    const heading = (match?.[1] ?? match?.[2] ?? '').trim();
    if (!SOURCES_HEADING.test(heading)) {
      kept.push(row);
      continue;
    }

    const list = rest.slice(0, endOfSources(rest, byIndex));
    const sources: { number: number; text: string }[] = [];
    const remarksOfList: string[] = [];
    const definitionsOfList: string[] = [];
    for (const line of list) {
      const said = line.trim();
      const numbered = NUMBERED.exec(said);
      const source = sources[sources.length - 1];
      if (definitionRows.has(said)) {
        definitionsOfList.push(said);
      } else if (numbered) {
        sources.push({ number: Number(numbered[1] ?? numbered[2]), text: numbered[3].trim() });
      } else if (said && source && (/^\s/.test(line) || isOpenLink(source.text))) {
        // "5. [Guideline](" then "https://…)" is one link; an indented row is of its source.
        source.text += ` ${said}`;
      } else if (said) {
        remarksOfList.push(said);
      }
    }
    if (!sources.some(source => byIndex.has(source.number) || LINK.test(source.text))) {
      kept.push(row);
      continue;
    }

    rows = rest.slice(list.length);
    // The list was all that a heading just above it had.
    let above = kept.length - 1;
    while (above >= 0 && !kept[above].trim()) above -= 1;
    if (above >= 0 && isBareSources(kept[above].trim())) {
      kept[above] = '';
    }
    // An empty line where the list was: what follows is a paragraph of its own.
    kept.push('', ...definitionsOfList, '');
    for (const source of sources) {
      const citation = byIndex.get(source.number);
      if (!citation) {
        others.push(source);
        continue;
      }
      const note = unlisted(source.text, citation, addresses);
      if (note) {
        notes.set(source.number, [notes.get(source.number), note].filter(Boolean).join(' — '));
      }
    }
    const afterTitle = heading
      .slice('sources'.length)
      .replace(/\[\d+\]/g, '')
      .replace(/^[\s—–:-]+/, '')
      .trim();
    remarks.push(...(afterTitle ? [afterTitle] : []), ...remarksOfList);
  }
  return {
    text: withoutEmptySources(kept, definitionRows).join('\n'),
    others,
    notes,
    remark: remarks.join('\n'),
    definitions: definitions.join('\n'),
  };
}

/** Whether the link a line begins with goes on in the next one. */
function isOpenLink(line: string): boolean {
  const start = line.indexOf('](');
  return start >= 0 && closingParenthesis(line, start + 1) < 0;
}
