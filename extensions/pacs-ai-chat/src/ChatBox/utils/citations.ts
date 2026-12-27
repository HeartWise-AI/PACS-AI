import type { ChatCitation, ChatModelResultCitation, ChatWebSourceCitation } from '../types';
import { takeWrittenName, textOf, type InlineNode as MarkdownNode } from './writtenNames';

type Translate = (key: string, options?: Record<string, unknown>) => string;

const optionalText = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() ? value.trim() : null;

const SOURCE_TEXTS = [
  'publisher',
  'siteName',
  'publishedDate',
  'doi',
  'pmid',
  'docType',
  'excerpt',
  'verification',
] as const;

/** The fields of `raw` among `names` that have a text. */
function presentTexts<Name extends string>(
  raw: Record<string, unknown>,
  names: readonly Name[]
): Partial<Record<Name, string>> {
  const texts: Partial<Record<Name, string>> = {};
  for (const name of names) {
    const text = optionalText(raw[name]);
    if (text) {
      texts[name] = text;
    }
  }
  return texts;
}

/**
 * The usable citations of a chat response, or undefined when it has none
 * (older backend, answer without markers) or sent something else.
 */
export function toCitations(value: unknown): ChatCitation[] | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }
  const seen = new Set<number>();
  const citations: ChatCitation[] = [];
  for (const item of value) {
    if (!item || typeof item !== 'object') {
      continue;
    }
    const raw = item as Record<string, unknown>;
    const index = raw.index;
    if (typeof index !== 'number' || !Number.isInteger(index) || index < 1 || seen.has(index)) {
      continue;
    }
    if (raw.kind === 'model_result') {
      const modelName = optionalText(raw.modelName) ?? optionalText(raw.title);
      if (!modelName) {
        continue;
      }
      const citation: ChatModelResultCitation = {
        index,
        kind: 'model_result',
        modelName,
        modelVersion: optionalText(raw.modelVersion),
        ...(typeof raw.runNumber === 'number' ? { runNumber: raw.runNumber } : {}),
        completedAt: optionalText(raw.completedAt),
        studyInstanceUID: optionalText(raw.studyInstanceUID),
        studyServiceJobId: optionalText(raw.studyServiceJobId),
        title: optionalText(raw.title),
        summary: optionalText(raw.summary),
        outputMode: optionalText(raw.outputMode),
        outputId: optionalText(raw.outputId),
        ...presentTexts(raw, ['studyDate']),
      };
      citations.push(citation);
    } else if (raw.kind === 'web_source') {
      const authors = Array.isArray(raw.authors)
        ? raw.authors.map(optionalText).filter((author): author is string => !!author)
        : [];
      const year = typeof raw.year === 'number' ? raw.year : optionalText(raw.year);
      const citation: ChatWebSourceCitation = {
        index,
        kind: 'web_source',
        title: optionalText(raw.title),
        url: optionalText(raw.url),
        ...(authors.length ? { authors } : {}),
        ...(year ? { year } : {}),
        ...presentTexts(raw, SOURCE_TEXTS),
      };
      citations.push(citation);
    } else {
      continue;
    }
    seen.add(index);
  }
  return citations.length ? citations : undefined;
}

/** `address` as a web address without a user or a password, else null. */
function webAddress(address: string | null | undefined, base?: string): URL | null {
  if (!address?.trim()) {
    return null;
  }
  try {
    const url = new URL(address, base);
    const isWeb = url.protocol === 'https:' || url.protocol === 'http:';
    return isWeb && !url.username && !url.password ? url : null;
  } catch (_notAnAddress) {
    return null;
  }
}

/** The URL when it is a web link the chat may open, without a user or a password, else null. */
export function safeExternalURL(url: string | null | undefined): string | null {
  return webAddress(url)?.href ?? null;
}

/** The address of a link in an answer when it is a web page or a page of the viewer, else null. */
export function safeLink(href: string | null | undefined): string | null {
  return href && webAddress(href, window.location.origin) ? href : null;
}

/** "escardio.org" for "https://www.escardio.org/Guidelines/…". */
export function citationDomain(url: string | null | undefined): string | null {
  const safe = safeExternalURL(url);
  return safe ? new URL(safe).hostname.replace(/^www\./i, '') : null;
}

/** What a citation points to, in a few words: "DeepCORO-JEPA 2.1.0" or the source's title. */
export function citationName(citation: ChatCitation): string {
  if (citation.kind === 'model_result') {
    return [citation.title || citation.modelName, citation.modelVersion].filter(Boolean).join(' ');
  }
  return citation.title || citation.siteName || citationDomain(citation.url) || '';
}

const YEAR = /(?:^|\D)((?:1[89]|20)\d\d)(?!\d)/;

/** The four digits of the publication year, from `year` or else from `publishedDate`. */
export function citationYear({ year, publishedDate }: ChatWebSourceCitation): string {
  return YEAR.exec(String(year ?? ''))?.[1] ?? YEAR.exec(publishedDate ?? '')?.[1] ?? '';
}

/** "First AB, Second CD, et al."; up to three authors are all named. */
export function citationAuthors({ authors }: ChatWebSourceCitation): string {
  const names = authors ?? [];
  return names.length > 3 ? `${names[0]}, ${names[1]}, et al.` : names.join(', ');
}

const NAME_SUFFIX = /^(?:jr|sr|ii|iii|iv|2nd|3rd|4th)\.?$/i;

/** `words` without the suffixes of a name at their end ("Jr", "III"). */
function withoutSuffix(words: string[]): string[] {
  let end = words.length;
  while (end > 1 && NAME_SUFFIX.test(words[end - 1])) end -= 1;
  return words.slice(0, end);
}

/** "van der Berg" for "van der Berg AB", for "van der Berg AB Jr" and for "van der Berg, Anna". */
function familyName(author: string): string {
  const [name, ...given] = author.split(',').map(part => part.trim());
  const words = withoutSuffix(name.split(' ').filter(Boolean));
  // "Berg AB, Jr" has no given name after its comma.
  if (given.some(part => part && !NAME_SUFFIX.test(part))) {
    return words.join(' ');
  }
  const last = words[words.length - 1] ?? '';
  const isInitials = last.length <= 3 && last === last.toUpperCase();
  return (words.length > 1 && isInitials ? words.slice(0, -1) : words).join(' ');
}

// Words of the name of a group, which no person has.
const GROUP_WORDS = new Set(
  (
    'committee members group investigators collaborators collaboration consortium society ' +
    'association college organization organisation federation foundation network ' +
    'comité groupe membres investigateurs société collège fondation réseau'
  ).split(' ')
);
// Group words that are also family names ("Force T", "Council ML"): they
// make a group only when the author is not a family name with initials.
const AMBIGUOUS_GROUP_WORDS = new Set(['council', 'force']);
const isFamilyNameWithInitials = (author: string) => {
  const words = author.trim().split(' ').filter(Boolean);
  const initials = words[words.length - 1] || '';
  return words.length === 2 && initials.length <= 3 && /^\p{Lu}+$/u.test(initials);
};

const isGroup = (author: string) => {
  const words = author.toLowerCase().split(/[^\p{L}]+/u);
  return (
    words.some(word => GROUP_WORDS.has(word)) ||
    (!isFamilyNameWithInitials(author) && words.some(word => AMBIGUOUS_GROUP_WORDS.has(word)))
  );
};

// What fits in a mark (its width is set in CitationChip).
const SHORT_NAME_LENGTH = 28;
// A shortened name does not end with one of these.
const LINKING_WORDS = new Set(
  'a an and by for from in of on or the to with de des du en et la le les pour van der von'.split(
    ' '
  )
);

/** The first whole words of `name` that fit in `length`: at least one, and none that is cut. */
function shortened(name: string, length: number): string {
  const isCut = /(?:…|\.\.\.)$/.test(name);
  if (!isCut && name.length <= length) {
    return name;
  }
  const words = name.split(' ').filter(Boolean);
  let end = words.length;
  if (isCut && end > 1) end -= 1;
  while (end > 1 && words.slice(0, end).join(' ').length > length) end -= 1;
  while (end > 1 && LINKING_WORDS.has(words[end - 1].toLowerCase())) end -= 1;
  // "van der Heijden-Klooster" must not become "van", nor a title "The":
  // keep up to the first word that says something; the mark clips the rest.
  const isLinking = (word: string) => LINKING_WORDS.has(word.toLowerCase());
  if (words.slice(0, end).every(isLinking)) {
    const first = words.findIndex(word => !isLinking(word));
    end = first === -1 ? words.length : first + 1;
  }
  return words
    .slice(0, end)
    .join(' ')
    .replace(/[,;:–—-]$/, '')
    .trim();
}

/** What a mark in the text shows beside its number: "DeepCORO-JEPA", "Berg 2024". */
export function citationShortName(citation: ChatCitation): string {
  if (citation.kind === 'model_result') {
    return shortened(citation.title || citation.modelName, SHORT_NAME_LENGTH);
  }
  const authors = citation.authors ?? [];
  const person = authors.find(author => !isGroup(author));
  // The title says more than "Writing Committee Members".
  const isOnlyGroups = authors.length > 0 && !person;
  const origin =
    (person && familyName(person)) || (isOnlyGroups && citation.title ? '' : citation.publisher);
  if (!origin) {
    return shortened(citationName(citation), SHORT_NAME_LENGTH);
  }
  const year = citationYear(citation);
  return [shortened(origin, SHORT_NAME_LENGTH - (year ? year.length + 1 : 0)), year]
    .filter(Boolean)
    .join(' ');
}

/** The excerpt of a source for its card, or '' when it says no more than the title. */
export function citationExcerpt({ excerpt, title }: ChatWebSourceCitation): string {
  const text = excerpt?.trim() ?? '';
  const said = (value: string) =>
    value
      .replace(/(?:…|\.{1,3})$/, '')
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase();
  if (!text || (title && said(title.trim()).startsWith(said(text)))) {
    return '';
  }
  // A closing quote or parenthesis may follow the end of the sentence.
  return /[.!?…]["'”’»)\]\s]{0,4}$/.test(text) ? text : `${text}…`;
}

/** How a source to check is marked: 'not_retrieved', 'unknown', or null when nothing is to be said. */
export function sourceToCheck({
  verification,
}: ChatWebSourceCitation): 'not_retrieved' | 'unknown' | null {
  const state = (verification ?? '').trim().toLowerCase().replace(/[- ]/g, '_');
  if (state === 'not_retrieved') {
    return state;
  }
  return !state || state === 'read' || state === 'listed' ? null : 'unknown';
}

/** The types of source that have a name in the locale files (CitationType_…). */
const CITATION_TYPES = new Set([
  'rct',
  'meta_analysis',
  'guideline',
  'guideline_summary',
  'systematic_review',
  'clinical_trial',
  'review',
  'commentary',
  'preprint',
  'article',
]);

/** The locale key of the type of a source, or null when it is missing or not known. */
export function citationTypeKey({ docType }: ChatWebSourceCitation): string | null {
  const type = (docType ?? '').toLowerCase().replace(/[- ]/g, '_');
  return CITATION_TYPES.has(type) ? `CitationType_${type}` : null;
}

export interface CitationLink {
  kind: 'pubmed' | 'doi' | 'page';
  href: string;
  label: string;
}

/** An address without what does not tell two pages apart. */
export function pageKey(href: string): string {
  const { hostname, pathname, search } = new URL(href);
  let path = pathname;
  try {
    path = decodeURIComponent(pathname);
  } catch (_notEncoded) {
    // Compared as written.
  }
  const host = hostname.replace(/^(?:www|dx)\./, '');
  return `${host}${path.endsWith('/') ? path.slice(0, -1) : path}${search}`.toLowerCase();
}

const PMID = /^[1-9]\d{0,9}$/;
const DOI = /^10\.\d{4,9}\/./;
// Spaces, control and invisible characters, halves of a character, and backslashes.
const NOT_IN_DOI = /[\s\p{C}\\]/u;

/** Whether `doi` can be the path of a doi.org address, which it then does not leave. */
function isDOI(doi: string): boolean {
  return (
    DOI.test(doi) &&
    !NOT_IN_DOI.test(doi) &&
    !doi.split('/').some(part => part === '.' || part === '..')
  );
}

/** The links of a source: PubMed, its DOI, then its address when that is another page. */
export function citationLinks({ pmid, doi, url }: ChatWebSourceCitation): CitationLink[] {
  const links: CitationLink[] = [];
  if (pmid && PMID.test(pmid)) {
    links.push({
      kind: 'pubmed',
      href: `https://pubmed.ncbi.nlm.nih.gov/${pmid}/`,
      label: 'PubMed',
    });
  }
  if (doi && isDOI(doi)) {
    // As a path, so that the "#", "?" and "%" of some DOIs stay part of it.
    const address = new URL('https://doi.org/');
    address.pathname = doi.replace(/%/g, '%25');
    links.push({ kind: 'doi', href: address.href, label: `DOI ${doi}` });
  }
  const page = safeExternalURL(url);
  if (page && !links.some(link => pageKey(link.href) === pageKey(page))) {
    links.push({ kind: 'page', href: page, label: citationDomain(page) ?? page });
  }
  return links;
}

/** "2026-11-13" for a date written "20261113"; any other is shown as formatCitationDate does. */
export function formatStudyDate(value: string | null | undefined, locale?: string): string {
  const compact = /^(\d{4})(\d{2})(\d{2})$/.exec(value?.trim() ?? '');
  return compact ? compact.slice(1).join('-') : formatCitationDate(value, locale);
}

/** Accessible name of a citation chip: "Source 1: DeepCORO-JEPA 2.1.0". */
export function citationLabel(citation: ChatCitation, t: Translate): string {
  const name = citationName(citation);
  return name
    ? t('CitationSource', {
        index: citation.index,
        name,
        defaultValue: `Source ${citation.index}: ${name}`,
      })
    : t('CitationSourcePlain', {
        index: citation.index,
        defaultValue: `Source ${citation.index}`,
      });
}

const ZONED_TIMESTAMP =
  /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?\s*(Z|[+-]\d{2}:?\d{2})$/i;
const NAIVE_TIMESTAMP = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})(:\d{2}(\.\d+)?)?$/;

/**
 * Completion time for display. A timestamp with a time zone is shown in `locale`,
 * the language of the viewer; one without is shown as written, since its zone is unknown.
 */
export function formatCitationDate(value: string | null | undefined, locale?: string): string {
  const text = value?.trim();
  if (!text) {
    return '';
  }
  if (ZONED_TIMESTAMP.test(text)) {
    const time = Date.parse(text.replace(' ', 'T').replace(/\s+/g, ''));
    if (Number.isFinite(time)) {
      const style = { dateStyle: 'medium', timeStyle: 'short' } as const;
      try {
        return new Date(time).toLocaleString(locale, style);
      } catch (error: unknown) {
        return new Date(time).toLocaleString(undefined, style); // not a language
      }
    }
  }
  const naive = NAIVE_TIMESTAMP.exec(text);
  return naive ? `${naive[1]} ${naive[2]}` : text;
}

// A "[n]" marker; the digits are captured.
const MARKER = /\[(\d{1,4})\]/g;
// A group of markers: "[5, 3]", a range "[3-5]", or markers side by side
// ("[5][3]", "[3] [5]"), which cite together.
const BRACKET = String.raw`\[\d{1,4}(?:\s*[,\-–]\s*\d{1,4})*\]`;
const GROUP = new RegExp(`${BRACKET}(?: ?${BRACKET})*`, 'g');
// A range longer than this is not a citation group.
const MAX_RANGE = 20;

export const CITATION_INDEX_ATTRIBUTE = 'data-citation-index';
// On the marker of a run: its completion time is shown before the chip.
export const CITATION_RUN_ATTRIBUTE = 'data-citation-run';

// On the marker of a model whose name is written before it: that name, which the marker holds, or
// '' when the name is that of the marker beside it.
export const CITATION_WRITTEN_NAME_ATTRIBUTE = 'data-citation-written-name';

// Text in these is left alone: a chip is a button and cannot sit in a link.
const SKIPPED_PARENTS = new Set(['link', 'linkReference', 'definition']);

function markerNode(index: number): MarkdownNode {
  return {
    type: 'citationMarker',
    children: [{ type: 'text', value: `[${index}]` }],
    data: { hName: 'sup', hProperties: { [CITATION_INDEX_ATTRIBUTE]: String(index) } },
  };
}

/**
 * The citations a group of markers names, ascending and each once, or null
 * when one of its members is not a citation of the answer ("[01]" is not
 * the marker of citation 1).
 */
function groupIndexes(group: string, indexes: ReadonlySet<number>): number[] | null {
  const members = new Set<number>();
  for (const body of group.match(/[^[\]]+(?=\])/g) ?? []) {
    for (const part of body.split(',')) {
      const bounds = part.trim().split(/\s*[-–]\s*/);
      // "[1-2-4]" is not a range: keep the group as text.
      if (bounds.length > 2 || bounds.some(bound => String(Number(bound)) !== bound)) {
        return null;
      }
      const [start, end] = bounds.map(Number);
      const last = end ?? start;
      if (last < start || last - start > MAX_RANGE) {
        return null;
      }
      for (let index = start; index <= last; index += 1) {
        if (!indexes.has(index)) {
          return null;
        }
        members.add(index);
      }
    }
  }
  return [...members].sort((a, b) => a - b);
}

/** Each "[n]" of `text` whose n is a citation, as a marker node; the rest stays text. */
function singleMarkers(text: string, indexes: ReadonlySet<number>): MarkdownNode[] {
  const nodes: MarkdownNode[] = [];
  let last = 0;
  MARKER.lastIndex = 0;
  for (let match = MARKER.exec(text); match; match = MARKER.exec(text)) {
    const index = Number(match[1]);
    // "[01]" is not the marker of citation 1, and "[7]" without a citation 7
    // stays text.
    if (String(index) !== match[1] || !indexes.has(index)) {
      continue;
    }
    if (match.index > last) {
      nodes.push({ type: 'text', value: text.slice(last, match.index) });
    }
    nodes.push(markerNode(index));
    last = match.index + match[0].length;
  }
  if (last < text.length) {
    nodes.push({ type: 'text', value: text.slice(last) });
  }
  return nodes;
}

function splitMarkers(text: string, indexes: ReadonlySet<number>): MarkdownNode[] | null {
  const nodes: MarkdownNode[] = [];
  let last = 0;
  GROUP.lastIndex = 0;
  for (let match = GROUP.exec(text); match; match = GROUP.exec(text)) {
    const group = groupIndexes(match[0], indexes);
    // A group with a member that is not a citation keeps its single markers
    // that are, as written; the rest stays text.
    const marked = group ? group.map(markerNode) : singleMarkers(match[0], indexes);
    if (!marked.some(node => node.type === 'citationMarker')) {
      continue;
    }
    if (match.index > last) {
      nodes.push({ type: 'text', value: text.slice(last, match.index) });
    }
    nodes.push(...marked);
    last = match.index + match[0].length;
  }
  if (!nodes.length) {
    return null;
  }
  if (last < text.length) {
    nodes.push({ type: 'text', value: text.slice(last) });
  }
  return nodes;
}

/**
 * Makes the name of a model that is written right before its marker part of the marker, so that it
 * is not said twice: "DeepCORO-JEPA 2.2.6 [1]".
 */
function markWrittenNames(
  children: MarkdownNode[],
  models: ReadonlyMap<number, ChatModelResultCitation>
): MarkdownNode[] {
  const nodes: MarkdownNode[] = [];
  let named: { marker: MarkdownNode; modelName: string } | null = null;
  for (const child of children) {
    const properties = child.data?.hProperties as Record<string, string> | undefined;
    const model =
      child.type === 'citationMarker' && !properties?.[CITATION_RUN_ATTRIBUTE]
        ? models.get(Number(properties?.[CITATION_INDEX_ATTRIBUTE]))
        : undefined;
    if (model && properties) {
      const name = takeWrittenName(nodes, model, [...models.values()]);
      if (name) {
        child.children = name;
        properties[CITATION_WRITTEN_NAME_ATTRIBUTE] = name.map(textOf).join('').trim();
        named = { marker: child, modelName: model.modelName };
      } else if (
        named?.marker === nodes[nodes.length - 1] &&
        named?.modelName === model.modelName
      ) {
        // "DeepCORO-JEPA [1][2]": two reads of the model that is named.
        properties[CITATION_WRITTEN_NAME_ATTRIBUTE] = '';
        named.marker = child;
      }
    }
    nodes.push(child);
  }
  return nodes;
}

function markChildren(
  node: MarkdownNode,
  indexes: ReadonlySet<number>,
  models: ReadonlyMap<number, ChatModelResultCitation>
): void {
  if (!Array.isArray(node.children) || SKIPPED_PARENTS.has(node.type)) {
    return;
  }
  const children: MarkdownNode[] = [];
  for (const child of node.children) {
    // Code keeps its text in `value` of a `code` / `inlineCode` node, so only
    // prose is looked at.
    const marked =
      child.type === 'text' && typeof child.value === 'string'
        ? splitMarkers(child.value, indexes)
        : null;
    if (marked) {
      children.push(...marked);
    } else {
      markChildren(child, indexes, models);
      children.push(child);
    }
  }
  node.children = markWrittenNames(children, models);
}

const runName = (run: ChatModelResultCitation) => `${run.modelName} ${run.modelVersion}`;

/** What follows `name` in a line that begins with it (": …", ", run 1 of 3: …"), else null. */
function afterName(line: string, name: string): string | null {
  const rest = line.startsWith(name) ? line.slice(name.length) : '';
  return /^\s*[:,]/.test(rest) ? rest : null;
}

// The stored read a citation points to; an older backend does not give its id.
const readOf = ({
  outputId,
  studyInstanceUID,
  studyServiceJobId,
  completedAt,
}: ChatModelResultCitation) =>
  outputId || JSON.stringify([studyInstanceUID, studyServiceJobId, completedAt]);

// ", run 1 of 3" / ", exécution 1 sur 3" after the name: a run that is not the default one.
const RUN_NUMBER = /^\s*,\s*(?:run|exécution)\s+(\d+)\s/;

/** Whether a line can be that of a run: it names its model and version, and no other run of it. */
function canName(line: string, run: ChatModelResultCitation): boolean {
  const rest = afterName(line, runName(run));
  return rest !== null && (!run.runNumber || Number(RUN_NUMBER.exec(rest)?.[1]) === run.runNumber);
}

/** The text of each list line of an answer, without its bullet; an empty item names no run. */
export const listLines = (markdown: string): string[] =>
  markdown.split(/\r\n|\r|\n/).flatMap(line => {
    const bullet = /^[ \t>]*(?:[-*+]|\d+[.)])[ \t]+/.exec(line)?.[0];
    const text = bullet ? line.slice(bullet.length).trimEnd() : '';
    return text ? [text] : [];
  });

/**
 * The one run a line of an answer names: "DeepCORO-SYNTAX 6.2.0: …". A line has no id of its read
 * and a read that measured nothing may have no source, so null when the line can be that of several
 * runs, or the run that of several lines: the time of another run or study is never shown.
 */
function runNamed(line: string, lines: string[], runs: ChatModelResultCitation[]) {
  const named = runs.filter(run => canName(line, run));
  if (new Set(named.map(readOf)).size !== 1 || !named[0].completedAt) {
    return null;
  }
  const name = runName(named[0]);
  // ", run 1 of 3" beside the line of the default run: the one source is that of the default run.
  const isDefault = (text: string) => !!afterName(text, name)?.trimStart().startsWith(':');
  const same = lines.filter(text => canName(text, named[0]));
  const defaults = named[0].runNumber ? [] : same.filter(isDefault);
  const candidates = defaults.length ? defaults : same;
  return candidates.length === 1 && candidates[0] === line ? { citation: named[0], name } : null;
}

/**
 * remark plugin: the chat backend writes a stored result as a list line that begins with the
 * model and its version, without a "[n]" marker. Such a line gets the source of the answer it
 * names, with the time the run was completed. `lines`: the list lines of the whole answer
 * (listLines), of which the document may be only a part.
 */
export function remarkRunSources(
  options?: { citations?: ChatCitation[]; lines?: string[] } | null
) {
  const citations = options?.citations ?? [];
  const indexes = new Set(citations.map(({ index }) => index));
  const lines = options?.lines ?? [];
  // A marker of the line, alone or in a group ("[1, 2]"), already gives the source.
  const isCited = (text: string, index: number) =>
    (text.match(GROUP) ?? []).some(
      group => group.includes(`[${index}]`) || groupIndexes(group, indexes)?.includes(index)
    );
  const runs = citations.filter(
    (citation): citation is ChatModelResultCitation =>
      citation.kind === 'model_result' && !!citation.modelVersion
  );
  return (tree: unknown) => {
    const found: { line: MarkdownNode; text: string }[] = [];
    const visit = (node: MarkdownNode) => {
      const line = node.type === 'listItem' ? node.children?.[0] : undefined;
      const first = line?.children?.[0];
      if (line && first?.type === 'text' && first.value) {
        found.push({ line, text: first.value });
      }
      node.children?.forEach(visit);
    };
    if (runs.length) {
      visit(tree as MarkdownNode);
    }
    for (const { line, text } of found) {
      const run = runNamed(text, lines, runs);
      if (run && !isCited(textOf(line), run.citation.index)) {
        const marker = markerNode(run.citation.index);
        Object.assign(marker.data?.hProperties as object, { [CITATION_RUN_ATTRIBUTE]: 'true' });
        line.children?.splice(0, 1, { type: 'text', value: run.name }, marker, {
          type: 'text',
          value: text.slice(run.name.length),
        });
      }
    }
  };
}

/**
 * remark plugin: turns each "[n]" of the prose whose n is one of `indexes`
 * into a `<sup data-citation-index="n">[n]</sup>` element, which the message
 * renders as a citation chip. A group ("[5, 3]", "[3-5]", "[5][3]") whose
 * members are all citations becomes adjacent chips in ascending order, each
 * once. Every other "[n]" stays text. The marker of one of `citations` that is
 * a model result takes the name of the model when it is written right before it.
 */
export function remarkCitationMarkers(
  options?: { indexes?: Iterable<number>; citations?: ChatCitation[] } | null
) {
  const indexes = new Set(options?.indexes ?? []);
  const models = new Map(
    (options?.citations ?? []).flatMap(citation =>
      citation.kind === 'model_result' ? [[citation.index, citation] as const] : []
    )
  );
  return (tree: unknown) => {
    if (indexes.size) {
      markChildren(tree as MarkdownNode, indexes, models);
    }
  };
}
