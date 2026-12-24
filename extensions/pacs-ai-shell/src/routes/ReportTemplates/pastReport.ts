/**
 * The headings of a pasted report. Nothing else of the report is kept: its text may
 * describe a patient. Simple rules, no model.
 */
export interface Heading {
  title: string;
  /** A usual heading of a report; the others are for the user to tick. */
  usual: boolean;
}

const plain = (value: string) =>
  value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

const USUAL =
  /^(indications?|raison|motif|reason|technique|procedures?|protocole?|renseignements cliniques|clinical (information|history)|histoire|antecedents|history|comparaison|comparison|acces|voie d'abord|access|resultats?|results?|observations?|constatations?|findings|description|coronarographie|coronaires?|coronary.*|ventricul.*|hemodynami.*|valves?|aorte?|echocardiogra.*|complications?|conclusions?|impression|opinion|diagnosti[cq].*|interpretation|recommand.*|recommend.*|plan|traitement|treatment|conduite|suivi|follow-?up|medications?|medicaments?)\b/;

// Lines that name the patient, the staff or the file, never offered.
const IDENTIFIES =
  /^(noms?|prenoms?|names?|patiente?|dossier|mrn|file|id|ramq|nam|ddn|dob|date|ne[e]? le|naissance|birth|age|sexe|sex|adresse|address|telephone|phone|tel|medecins?|docteure?|dre?|physicians?|operateurs?|operators?|cardiologues?|cardiologists?|signe|signed|signature|dicte|dictated|transcri|m|mme|mr|mrs|ms|cc)\b/;

const MAX_HEADING_CHARS = 60;

export function findHeadings(report: string): Heading[] {
  const found = new Map<string, Heading>();
  report.split(/\r?\n/).forEach(raw => {
    // "1. ", "- ", "## ", "**Title**"
    const line = raw
      .replace(/^[\s#>*•\-–]*(\d{1,2}[.)]\s+)?/, '')
      .replace(/\*+/g, '')
      .trim();
    const colon = line.match(/^([^:]+?)\s*:(.*)$/);
    const title = (colon ? colon[1] : line).trim();
    const key = plain(title);
    if (
      title.length < 3 ||
      title.length > MAX_HEADING_CHARS ||
      /\d/.test(title) ||
      /[.;!?]$/.test(title) ||
      IDENTIFIES.test(key)
    ) {
      return;
    }
    const usual = USUAL.test(key) && title.split(/\s+/).length <= 5;
    const capitals = title === title.toUpperCase() && /[A-ZÀ-Ý]{3}/.test(title);
    const alone = !!colon && !colon[2].trim();
    if ((usual && (colon || capitals || title.split(/\s+/).length <= 3)) || capitals || alone) {
      if (!found.has(key)) {
        const sentenceCase = capitals
          ? title.charAt(0) + title.slice(1).toLocaleLowerCase()
          : title;
        found.set(key, { title: sentenceCase, usual });
      }
    }
  });
  return [...found.values()].slice(0, 30);
}
