import { chatBoxLocales, setTestLocale, translate } from '../testUtils/chatBoxTranslation';
import {
  citationAuthors,
  citationDomain,
  citationLabel,
  citationLinks,
  citationName,
  citationExcerpt,
  citationShortName,
  citationTypeKey,
  citationYear,
  formatCitationDate,
  formatStudyDate,
  listLines,
  safeExternalURL,
  toCitations,
} from './citations';

const MODEL = {
  index: 1,
  kind: 'model_result',
  modelName: 'DeepCORO-JEPA',
  modelVersion: '2.1.0',
  completedAt: '2026-11-13 09:00:00',
  studyInstanceUID: '2.25.9',
  studyServiceJobId: 'job-1',
  title: 'DeepCORO-JEPA',
  summary: 'Coronary reading: 2 significant stenosis segment(s)',
  outputMode: null,
  outputId: 'mo_0123456789ab',
};
const SOURCE = {
  index: 4,
  kind: 'web_source',
  title: '2024 ESC Guidelines',
  url: 'https://www.escardio.org/Guidelines/ccs',
};

const PAPER = {
  index: 5,
  kind: 'web_source',
  title: 'An invented trial',
  authors: ['Berg AB'],
  publisher: 'Invented Heart Journal',
  year: 2024,
  doi: '10.1000/invented.5',
  pmid: '12345678',
  docType: 'rct',
  excerpt: 'Invented text.',
  verification: 'read',
} as const;
const paper = (more: object) =>
  ({ ...PAPER, ...more }) as unknown as import('../types').ChatWebSourceCitation;

describe('toCitations', () => {
  it('keeps the citations of the contract', () => {
    expect(toCitations([MODEL, SOURCE])).toEqual([MODEL, { ...SOURCE }]);
  });

  it('gives the summary of a result without the flag of the model', () => {
    const summary = 'D1 ~20% (flagged by the model, to verify)';
    expect(toCitations([{ ...MODEL, summary }])).toEqual([{ ...MODEL, summary: 'D1 ~20%' }]);
  });

  it('returns nothing for a response without citations', () => {
    expect(toCitations(undefined)).toBeUndefined();
    expect(toCitations(null)).toBeUndefined();
    expect(toCitations([])).toBeUndefined();
    expect(toCitations({ index: 1 })).toBeUndefined();
  });

  it('drops what it cannot use and tolerates missing and unknown fields', () => {
    expect(
      toCitations([
        null,
        'text',
        { index: 0, kind: 'web_source', title: 'zero' },
        { index: 1.5, kind: 'web_source', title: 'fraction' },
        { index: '2', kind: 'web_source', title: 'string index' },
        { index: 3, kind: 'a_future_kind', title: 'unknown kind' },
        { index: 4, kind: 'model_result' },
        { index: 6, kind: 'model_result', modelName: 'EchoPrime', a_future_field: true },
        { index: 6, kind: 'web_source', title: 'same index again' },
        { index: 7, kind: 'web_source', url: 'https://example.org/a' },
      ])
    ).toEqual([
      {
        index: 6,
        kind: 'model_result',
        modelName: 'EchoPrime',
        modelVersion: null,
        completedAt: null,
        studyInstanceUID: null,
        studyServiceJobId: null,
        title: null,
        summary: null,
        outputMode: null,
        outputId: null,
      },
      { index: 7, kind: 'web_source', title: null, url: 'https://example.org/a' },
    ]);
    // A source without any detail still has its number.
    expect(toCitations([{ index: 5, kind: 'web_source' }])).toEqual([
      { index: 5, kind: 'web_source', title: null, url: null },
    ]);
  });

  it('keeps the fields of a paper, and only those that are usable', () => {
    expect(
      toCitations([
        { ...PAPER, authors: ['Berg AB', null, ' ', 7, 'Doe C'], pmid: 12345678, excerpt: null },
      ])
    ).toEqual([
      { ...PAPER, url: null, authors: ['Berg AB', 'Doe C'], pmid: undefined, excerpt: undefined },
    ]);
    expect(toCitations([{ ...MODEL, studyDate: '2026-11-12' }])![0]).toHaveProperty(
      'studyDate',
      '2026-11-12'
    );
  });
});

describe('citation texts', () => {
  afterEach(() => setTestLocale('en-US'));

  it('names a model result by its title and version and a source by its title', () => {
    const [model, source] = toCitations([MODEL, SOURCE])!;
    expect(citationName(model)).toBe('DeepCORO-JEPA 2.1.0');
    expect(citationName(source)).toBe('2024 ESC Guidelines');
    expect(citationName(toCitations([{ ...SOURCE, title: undefined }])![0])).toBe('escardio.org');
    expect(citationLabel(model, translate)).toBe('Source 1: DeepCORO-JEPA 2.1.0');
    expect(citationLabel(source, translate)).toBe('Source 4: 2024 ESC Guidelines');
  });

  it('labels a chip in French', () => {
    setTestLocale('fr');
    const [model] = toCitations([MODEL])!;
    expect(citationLabel(model, translate)).toBe('Source 1 : DeepCORO-JEPA 2.1.0');
  });

  it('has the citation strings in French', () => {
    expect(chatBoxLocales.fr).toMatchObject({
      CitationOpenResult: 'Ouvrir le résultat',
      CitationRawResult: 'Résultat brut',
      CitationResultUnavailable: "Ce résultat n'est pas disponible dans la visionneuse",
      CitationWebSource: 'Source publiée',
      CitationCompletedAt: 'Terminé le {{date}}',
    });
  });

  it('shows the domain of a web link and refuses anything else', () => {
    expect(citationDomain('https://www.escardio.org/Guidelines/ccs')).toBe('escardio.org');
    expect(citationDomain('http://pubmed.ncbi.nlm.nih.gov/1')).toBe('pubmed.ncbi.nlm.nih.gov');
    expect(safeExternalURL('https://example.org/guideline')).toBe('https://example.org/guideline');
    expect(safeExternalURL('javascript:alert(1)')).toBeNull();
    expect(safeExternalURL('data:text/html,x')).toBeNull();
    expect(safeExternalURL('not a url')).toBeNull();
    expect(citationDomain('javascript:alert(1)')).toBeNull();
    expect(citationDomain(null)).toBeNull();
  });

  it('formats a completion time without guessing a missing time zone', () => {
    expect(formatCitationDate('2026-11-13 09:00:00')).toBe('2026-11-13 09:00');
    expect(formatCitationDate('2026-11-13T09:00:00.123')).toBe('2026-11-13 09:00');
    expect(formatCitationDate('2026-11-13T09:00:00-05:00')).toBe(
      new Date('2026-11-13T14:00:00Z').toLocaleString(undefined, {
        dateStyle: 'medium',
        timeStyle: 'short',
      })
    );
    expect(formatCitationDate('2026-11-13T14:00:00Z')).toBe(
      formatCitationDate('2026-11-13T09:00:00-05:00')
    );
    // The language of the viewer, not that of the browser.
    const at = '2026-12-25T14:31:24-05:00';
    for (const locale of ['fr', 'de', 'es', 'ar', 'en-US']) {
      expect(formatCitationDate(at, locale)).toBe(
        new Date(at).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' })
      );
    }
    expect(formatCitationDate(at, 'fr')).toContain('25 déc. 2026');
    expect(formatCitationDate(at, 'not a locale')).toBe(formatCitationDate(at));
    expect(formatCitationDate('yesterday')).toBe('yesterday');
    expect(formatCitationDate(null)).toBe('');
  });
});

describe('a published source', () => {
  const links = (more: object) => citationLinks(paper(more)).map(({ kind, href }) => [kind, href]);
  const PUBMED = ['pubmed', 'https://pubmed.ncbi.nlm.nih.gov/12345678/'];
  const DOI = ['doi', 'https://doi.org/10.1000/invented.5'];

  it('links to PubMed, to its DOI, then to its address when it is another page', () => {
    expect(links({ url: 'https://example.org/trial' })).toEqual([
      PUBMED,
      DOI,
      ['page', 'https://example.org/trial'],
    ]);
    expect(links({ url: null })).toEqual([PUBMED, DOI]);
  });

  it.each([
    'https://pubmed.ncbi.nlm.nih.gov/12345678',
    'http://www.pubmed.ncbi.nlm.nih.gov/12345678/',
    'https://dx.doi.org/10.1000/INVENTED.5',
    'https://doi.org/10.1000%2Finvented.5',
  ])('does not repeat the page %s', url => {
    expect(links({ url })).toEqual([PUBMED, DOI]);
  });

  it.each([
    '12a',
    '12/../3',
    ' ',
    '-1',
    '12?x=1',
    '0',
    '012',
    '00000000000000000000',
    '12345678901',
    null,
  ])('does not link the pmid %j', pmid => {
    expect(links({ pmid })).toEqual([DOI]);
  });

  it.each([
    '11.1000/x',
    'https://doi.org/10.1000/x',
    'javascript:10.',
    '10.',
    '10.notdigits/foo bar',
    '10.1000/',
    '10.1000/a b',
    '10.1000/a\nb',
    '10.1000/\u0000',
    '10.1000/\u202ecod',
    '10.1000/\ud800',
    '10.1000/../../evil',
    '10.1000/./x',
    '10.1000/x/..',
    '10..\\evil',
    '10.1000/x\\..\\evil',
    null,
  ])('does not link the DOI %j', doi => {
    expect(links({ doi })).toEqual([PUBMED]);
  });

  it('keeps every character of a DOI in its address', () => {
    expect(links({ pmid: null, doi: '10.1000/a<1>b?c#d%e' })).toEqual([
      ['doi', 'https://doi.org/10.1000/a%3C1%3Eb%3Fc%23d%25e'],
    ]);
  });

  it.each([
    'javascript:alert(1)',
    'data:text/html,x',
    'ftp://example.org/x',
    'https://user@example.org/',
    'https://user:secret@example.org/',
    'https://:secret@example.org/',
    '/relative',
  ])('does not link the address %s', url => {
    expect(links({ url, pmid: null, doi: null })).toEqual([]);
    expect(citationName(paper({ url, title: null }))).toBe('');
  });

  it.each([
    [{ year: 2024 }, '2024'],
    [{ year: '2019' }, '2019'],
    [{ year: null, publishedDate: '02/23/2013' }, '2013'],
    [{ year: null, publishedDate: '2024-03-01' }, '2024'],
    [{ year: null, publishedDate: 'Spring 2008' }, '2008'],
    [{ year: null, publishedDate: 'no 12345 here' }, ''],
    [{ year: null }, ''],
  ])('has the year of %j', (more, year) => {
    expect(citationYear(paper(more))).toBe(year);
  });

  it('shortens its authors past three', () => {
    const authors = ['First AB', 'Second CD', 'Third E', 'Fourth F'];
    expect(citationAuthors(paper({ authors }))).toBe('First AB, Second CD, et al.');
    expect(citationAuthors(paper({ authors: authors.slice(0, 3) }))).toBe(
      'First AB, Second CD, Third E'
    );
    expect(citationAuthors(paper({ authors: null }))).toBe('');
  });

  it.each([
    [{}, 'Berg 2024'],
    [{ authors: ['van der Berg AB'] }, 'van der Berg 2024'],
    [{ authors: ['van der Berg, Anna'], year: null }, 'van der Berg'],
    [{ authors: null }, 'Invented Heart Journal 2024'],
    [{ authors: null, publisher: null }, 'An invented trial'],
    [
      { authors: null, publisher: null, title: null, url: 'https://www.example.org/' },
      'example.org',
    ],
    [{ authors: null, publisher: null, title: null }, ''],
    [{ authors: ['Carlos M Sr'] }, 'Carlos 2024'],
    [{ authors: ['Carlos MJ Jr.'] }, 'Carlos 2024'],
    [{ authors: ['Carlos M III'] }, 'Carlos 2024'],
    [{ authors: ['Carlos IV'] }, 'Carlos 2024'],
    [{ authors: ['Carlos Jr, Mario'] }, 'Carlos 2024'],
    [{ authors: ['Carlos M, Jr.'] }, 'Carlos 2024'],
    [{ authors: ['Writing Committee Members', 'Lawton JS', 'Berg AB'] }, 'Lawton 2024'],
    [{ authors: ['Invented Trial Investigators'], title: 'A short title' }, 'A short title'],
    [
      {
        authors: ['Writing Committee Members'],
        title: '2021 Guideline for the Invented Revascularization of Arteries',
      },
      '2021 Guideline',
    ],
    [
      { authors: null, publisher: null, title: 'Outcomes of invented sten…' },
      'Outcomes of invented',
    ],
    [{ authors: ['Invented-Longname of the Faraway Mountains AB'] }, 'Invented-Longname 2024'],
    // A family name that is also a group word is a person.
    [{ authors: ['Force T', 'Krause DS'] }, 'Force 2024'],
    [{ authors: ['Council ML', 'Berg AB'] }, 'Council 2024'],
    [{ authors: ['Invented Task Force', 'Berg AB'] }, 'Berg 2024'],
    [{ authors: ['Invented Resuscitation Council', 'Berg AB'] }, 'Berg 2024'],
    // Never a bare particle or article.
    [{ authors: ['van der Heijden-Klooster AB'] }, 'van der Heijden-Klooster 2024'],
    [{ authors: ['de la Fuente-Castellanos JM'] }, 'de la Fuente-Castellanos 2024'],
    [
      { authors: null, publisher: null, title: 'The Electrocardiographic-Angiographic Study' },
      'The Electrocardiographic-Angiographic',
    ],
  ])('has a short name (%j)', (more, name) => {
    expect(citationShortName(paper(more))).toBe(name);
  });

  it.each([
    ['An  INVENTED trial', ''],
    ['An invented trial.', ''],
    ['An invented tr…', ''],
    ['An invented', ''],
    [null, ''],
    ['An invented trial of stents was done', 'An invented trial of stents was done…'],
    ['Stents were compared. ', 'Stents were compared.'],
    ['It said “yes.”', 'It said “yes.”'],
    ['Stents were comp…', 'Stents were comp…'],
    ['Stents were comp...', 'Stents were comp...'],
  ])('shows of the excerpt %j: %j', (excerpt, shown) => {
    expect(citationExcerpt(paper({ title: 'An invented trial', excerpt }))).toBe(shown);
  });

  it('knows its type written either way, and no other', () => {
    expect(citationTypeKey(paper({ docType: 'meta-analysis' }))).toBe('CitationType_meta_analysis');
    expect(citationTypeKey(paper({ docType: 'Guideline_Summary' }))).toBe(
      'CitationType_guideline_summary'
    );
    expect(citationTypeKey(paper({ docType: 'constructor' }))).toBeNull();
    expect(citationTypeKey(paper({ docType: null }))).toBeNull();
  });

  it('writes the date of an exam', () => {
    expect(formatStudyDate('20261112')).toBe('2026-11-12');
    expect(formatStudyDate('2026-11-12')).toBe('2026-11-12');
    expect(formatStudyDate(null)).toBe('');
  });
});

describe('listLines', () => {
  it('gives the text of each list line, without its bullet', () => {
    expect(
      listLines(
        'Text\n- One: 1.0  \r\n  * Two\n> + Three\n4. Four\n5)\tFive\r- a\u2028b\n-\n- \n-no\n\n- Six'
      )
    ).toEqual(['One: 1.0', 'Two', 'Three', 'Four', 'Five', 'a\u2028b', 'Six']);
  });

  it.each([
    ['a bullet and tabs', `-${'\t'.repeat(50_000)}`],
    ['a bullet, tabs and a line separator', `-${'\t'.repeat(50_000)}\u2028x`],
    ['tabs only', '\t'.repeat(50_000)],
    ['empty lines', '\n'.repeat(50_000)],
    ['digits', '1'.repeat(50_000)],
  ])('reads a hostile text at once: %s', (_name, text) => {
    const start = performance.now();
    listLines(text);
    expect(performance.now() - start).toBeLessThan(50);
  });
});
