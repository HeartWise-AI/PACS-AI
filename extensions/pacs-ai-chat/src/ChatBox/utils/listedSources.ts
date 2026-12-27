import type { ChatCitation } from '../types';
import {
  citationAuthors,
  citationLinks,
  citationName,
  citationYear,
  formatCitationDate,
  pageKey,
  safeExternalURL,
} from './citations';
import { LINK_DEFINITION, SOURCES_TITLE } from './structuredAnswer';

/** An answer whose own list of sources is merged into the references shown under it. */
export interface MergedSources {
  text: string;
  // What a line of that list said and its reference does not, by the number of the citation.
  notes: Map<number, string>;
  // What that list said of no source in particular.
  remark: string;
  // The link definitions of the answer, which the notes may need.
  definitions: string;
}

// "**Sources**" or "## Sources".
const HEADING = /^(?:\*\*([^*\n]+)\*\*|#{1,6} ([^\n]+))$/;
// "1. …", "1) …" or "[1] …".
const NUMBERED = /^(?:(\d{1,3})[.)]|\[(\d{1,3})\]) (.*)$/;

const plain = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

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
    (!address || links.some(({ href }) => pageKey(href) === pageKey(address)));
  let rest = link ? link.rest : line;
  if (!link && name && line.toLowerCase().startsWith(name.toLowerCase())) {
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
 * Takes the "Sources" list out of an answer that has one, since its citations are listed under
 * it. Its lines that are no citation of the answer stay, under a heading that says so
 * (`otherSources`).
 */
export function mergeSources(
  text: string,
  citations: ChatCitation[],
  otherSources: string
): MergedSources {
  const notes = new Map<number, string>();
  const byIndex = new Map(citations.map(citation => [citation.index, citation]));
  const definitions = text.match(LINK_DEFINITION) ?? [];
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

  const kept: string[] = [];
  const remarks: string[] = [];
  let isFound = false;
  const blocks = text.split(/\n{2,}/);
  for (let i = 0; i < blocks.length; i += 1) {
    const [first, ...rows] = blocks[i].trim().split('\n');
    const match = HEADING.exec(first.trim());
    const heading = (match?.[1] ?? match?.[2] ?? '').trim();
    if (!SOURCES_TITLE.test(heading)) {
      kept.push(blocks[i]);
      continue;
    }
    // The list may be after an empty line, or have one between its sources.
    while (i + 1 < blocks.length && NUMBERED.test(blocks[i + 1].trim().split('\n')[0])) {
      i += 1;
      rows.push(...blocks[i].trim().split('\n'));
    }

    const sources: { number: number; lines: string[] }[] = [];
    const others: string[] = [];
    const ownDefinitions: string[] = [];
    let canContinue = false;
    for (const row of rows.map(line => line.trim())) {
      const numbered = NUMBERED.exec(row);
      if (definitions.some(definition => definition.trim() === row)) {
        ownDefinitions.push(row);
      } else if (numbered) {
        sources.push({ number: Number(numbered[1] ?? numbered[2]), lines: [row] });
        canContinue = true;
      } else if (canContinue && isOpenLink(sources[sources.length - 1].lines.join(' '))) {
        // "5. [Guideline](" then "https://…)" is one link.
        sources[sources.length - 1].lines.push(row);
      } else if (row) {
        others.push(row);
      }
    }
    if (!sources.some(({ number }) => byIndex.has(number))) {
      // Not a list of the citations.
      kept.push([first, ...rows].join('\n'));
      continue;
    }

    isFound = true;
    const uncited: string[] = [];
    for (const { number, lines } of sources) {
      const citation = byIndex.get(number);
      if (!citation) {
        uncited.push(lines.join('\n'));
        continue;
      }
      const said = NUMBERED.exec(lines.join(' '))?.[3].trim() ?? '';
      const note = unlisted(said, citation, addresses);
      if (note) {
        notes.set(number, [notes.get(number), note].filter(Boolean).join(' — '));
      }
    }
    const afterTitle = heading
      .replace(SOURCES_TITLE, '')
      .replace(/\[\d+\]/g, '')
      .replace(/^[\s—–:-]+/, '')
      .trim();
    if (afterTitle) {
      others.unshift(afterTitle);
    }
    if (uncited.length) {
      kept.push([`**Sources — ${otherSources}**`, ...uncited].join('\n'));
    }
    remarks.push(...others);
    if (ownDefinitions.length) {
      kept.push(ownDefinitions.join('\n'));
    }
  }
  return {
    text: isFound ? kept.join('\n\n') : text,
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
