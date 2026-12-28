// The reading of a stored DeepCORO-JEPA or DeepCoro CLIP generic result, as the model's own report
// page gives it. Anything that is not a complete reading of known rules is "not assessed".
//
// The lines are written here, from the stored segments: a port of final_reading.py, the same file in
// both containers, and of `segments_of` in the report_html.py of DeepCoro CLIP generic, which stores
// only the name of its rules. DeepCORO-JEPA also stores its lines: as in its own report_input.py, a
// result whose lines are not exactly those of its segments is not read. The tests compare both with
// what the containers write: change this file with them. The one difference: up to fr8 the containers
// also note on a lesion that the model flagged it, which the viewer does not say. The stored
// lines are compared without that note.

export interface CoronaryWords {
  en: string;
  fr: string;
}

type Band = 'green' | 'grey' | 'yellow' | 'red';

export interface CoronaryLine {
  vessel: string;
  label: CoronaryWords;
  text: CoronaryWords;
  band: Band;
  // The highest shown % of the vessel; 101 when occluded.
  highest: number;
}

export interface CoronaryReading {
  // Left main, LAD, LCx, RCA.
  lines: CoronaryLine[];
  // The predicted LAD FFR/iFR, when it is abnormal and not already on the LAD line, or incomplete.
  physiology: { label: CoronaryWords; text: CoronaryWords } | null;
  // Lesion calls that no line says.
  calls: CoronaryWords | null;
  // What two runs are compared by: states, exact %, calls and physiology, not their words.
  findings: string;
}

export type CoronaryResult =
  | { kind: 'reading'; reading: CoronaryReading }
  // Stored before the model wrote a final reading, or with one that is not that of its segments.
  | { kind: 'see-report' }
  | { kind: 'not-assessed' };

const NOT_ASSESSED: CoronaryResult = { kind: 'not-assessed' };
const SEE_REPORT: CoronaryResult = { kind: 'see-report' };

type State = 'severe' | 'possible' | 'not_flagged';
type Call = 'thrombus' | 'cto' | 'calcif';

interface Segment {
  percent: number | null;
  state: State;
  occluded: boolean;
  occlusionTag: string;
  calls: Call[];
}
// null: not assessed. A segment that the model does not support is left out.
type Segments = Record<string, Segment | null>;

const NAMES: Record<string, CoronaryWords> = {
  left_main: { en: 'left main', fr: 'tronc commun' },
  prox_lad: { en: 'prox LAD', fr: 'IVA proximale' },
  mid_lad: { en: 'mid LAD', fr: 'IVA moyenne' },
  dist_lad: { en: 'dist LAD', fr: 'IVA distale' },
  D1: { en: 'D1', fr: 'D1' },
  D2: { en: 'D2', fr: 'D2' },
  prox_lcx: { en: 'prox LCx', fr: 'Cx proximale' },
  mid_lcx: { en: 'mid LCx', fr: 'Cx moyenne' },
  dist_lcx: { en: 'dist LCx', fr: 'Cx distale' },
  om1: { en: 'OM1', fr: 'OM1' },
  om2: { en: 'OM2', fr: 'OM2' },
  bx: { en: 'ramus', fr: 'ramus' },
  prox_rca: { en: 'prox RCA', fr: 'CD proximale' },
  mid_rca: { en: 'mid RCA', fr: 'CD moyenne' },
  dist_rca: { en: 'dist RCA', fr: 'CD distale' },
  pda: { en: 'PDA', fr: 'IVP' },
  posterolateral: { en: 'PL', fr: 'RVG' },
};

interface Vessel {
  key: string;
  label: CoronaryWords;
  main: string[];
  branches: string[];
}
const VESSELS: Vessel[] = [
  {
    key: 'left_main',
    label: { en: 'Left main', fr: 'Tronc commun' },
    main: ['left_main'],
    branches: [],
  },
  {
    key: 'lad',
    label: { en: 'LAD', fr: 'IVA' },
    main: ['prox_lad', 'mid_lad', 'dist_lad'],
    branches: ['D1', 'D2'],
  },
  {
    key: 'lcx',
    label: { en: 'LCx', fr: 'Cx' },
    main: ['prox_lcx', 'mid_lcx', 'dist_lcx'],
    branches: ['om1', 'om2', 'bx'],
  },
  {
    key: 'rca',
    label: { en: 'RCA', fr: 'CD' },
    main: ['prox_rca', 'mid_rca', 'dist_rca'],
    branches: ['pda', 'posterolateral'],
  },
];

// In the order the page lists them.
const CALLS: [Call, CoronaryWords][] = [
  ['thrombus', { en: 'thrombus flag', fr: 'thrombus signalé' }],
  ['cto', { en: 'CTO flag', fr: 'CTO signalée' }],
  ['calcif', { en: 'calcification flag', fr: 'calcification signalée' }],
];

// The English text of the lines that name nothing.
export const NOT_IMAGED = 'not imaged';
export const NO_STENOSIS_FLAGGED = 'no stenosis flagged';
export const NO_DISEASE = 'no significant disease';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** "thrombus flag: mid RCA, D1; CTO flag: mid RCA"; null when these segments have no call. */
function callsOf(segments: [string, Call[]][]): CoronaryWords | null {
  const parts = CALLS.flatMap(([call, words]) => {
    const names = segments.filter(([, calls]) => calls.includes(call)).map(([name]) => NAMES[name]);
    return names.length
      ? [
          {
            en: `${words.en}: ${names.map(({ en }) => en).join(', ')}`,
            fr: `${words.fr} : ${names.map(({ fr }) => fr).join(', ')}`,
          },
        ]
      : [];
  });
  return parts.length
    ? { en: parts.map(({ en }) => en).join('; '), fr: parts.map(({ fr }) => fr).join(' ; ') }
    : null;
}

const flagged = ({ state }: Segment) => state !== 'not_flagged';
/** The page names it in a line; it only sums up the others. */
const isListed = (segment: Segment) => flagged(segment) || (segment.percent ?? 0) >= 30;

function present(names: string[], segments: Segments): [string, Segment][] {
  return names.flatMap(name =>
    segments[name] ? [[name, segments[name]] as [string, Segment]] : []
  );
}

function bandOf(vessel: Segment[]): Band {
  if (vessel.some(({ state }) => state === 'severe')) {
    return 'red';
  }
  if (vessel.some(segment => flagged(segment) || (segment.percent ?? 0) > 0)) {
    return 'yellow';
  }
  return vessel.some(({ percent }) => percent === null) || !vessel.length ? 'grey' : 'green';
}

const highestOf = (vessel: Segment[]) =>
  Math.max(-1, ...vessel.map(({ percent, occluded }) => (occluded ? 101 : (percent ?? 0))));

/** A mild segment that is not flagged is compared without its %, which the page does not give. */
function findingsOf(segments: Segments, more: unknown[]): string {
  return JSON.stringify([
    Object.keys(NAMES).map(name => {
      const segment = segments[name];
      return segment
        ? [
            segment.state,
            isListed(segment) || !segment.percent ? segment.percent : 'mild',
            segment.occluded,
            segment.occlusionTag,
            segment.calls,
          ]
        : 'not assessed';
    }),
    ...more,
  ]);
}

// ---- The lines of final_reading.py ----

// fr4 to fr6 were never deployed.
const KNOWN_RULES = new Set(['fr1', 'fr2', 'fr3', 'fr7', 'fr8', 'fr9']);
// Rules with one scale of words, where the left main is severe from 45% and not 50%, and where the
// predicted FFR/iFR is a statement of its own instead of the opening of the LAD line.
const GRADED_RULES = new Set(['fr7', 'fr8', 'fr9']);
// Rules whose lines name a flagged branch apart from another that reads the same.
const FLAG_APART_RULES = new Set(['fr7', 'fr8']);
// Rules where "OM1, ramus" is a masculine plural in French, and not a feminine one.
const MIXED_GENDER_RULES = new Set(['fr9']);
const severeFrom = (name: string, rules: string) =>
  name !== 'left_main' ? 70 : GRADED_RULES.has(rules) ? 45 : 50;

// English, then French feminine singular, feminine plural, masculine singular and masculine plural.
type Word = [string, string, string, string, string];
const WORDS = {
  mild: ['mild', 'légère', 'légères', 'léger', 'légers'],
  mild_moderate: [
    'mild to moderate',
    'légère à modérée',
    'légères à modérées',
    'léger à modéré',
    'légers à modérés',
  ],
  moderate: ['moderate', 'modérée', 'modérées', 'modéré', 'modérés'],
  intermediate: [
    'intermediate',
    'intermédiaire',
    'intermédiaires',
    'intermédiaire',
    'intermédiaires',
  ],
  moderate_severe: [
    'moderate to severe',
    'modérée à sévère',
    'modérées à sévères',
    'modéré à sévère',
    'modérés à sévères',
  ],
  significant: ['significant', 'significative', 'significatives', 'significatif', 'significatifs'],
  severe: ['severe', 'sévère', 'sévères', 'sévère', 'sévères'],
  critical: ['critical', 'critique', 'critiques', 'critique', 'critiques'],
  occluded: ['occluded', 'occluse', 'occluses', 'occlus', 'occlus'],
} satisfies Record<string, Word>;
// What is said of flagged segments without a usable %, one and several: "ramus: stenosis flagged".
const FLAGGED = [
  [': stenosis flagged', ' : sténose signalée'],
  [': stenoses flagged', ' : sténoses signalées'],
];
const TAGS: [Call, Word][] = [
  ['calcif', ['calcified', 'calcifiée', 'calcifiées', 'calcifié', 'calcifiés']],
  ['thrombus', ['thrombus', 'thrombus', 'thrombus', 'thrombus', 'thrombus']],
];
const MASCULINE = new Set(['left_main', 'bx']);

/** fr7 on: the first % of each word. */
function scaleOf(name: string): [number, keyof typeof WORDS][] {
  return name === 'left_main'
    ? [
        [0, 'mild'],
        [30, 'mild_moderate'],
        [45, 'severe'],
        [90, 'critical'],
      ]
    : [
        [0, 'mild'],
        [30, 'mild_moderate'],
        [50, 'moderate'],
        [70, 'severe'],
        [90, 'critical'],
      ];
}

function wordOf(name: string, percent: number, state: State, rules: string): keyof typeof WORDS {
  if (GRADED_RULES.has(rules)) {
    return scaleOf(name)
      .filter(([first]) => first <= percent)
      .pop()![1];
  }
  if (state === 'severe') {
    return percent >= 90
      ? 'critical'
      : name === 'left_main' && percent < 70
        ? 'significant'
        : 'severe';
  }
  if (state === 'possible') {
    return percent >= 30 ? 'moderate_severe' : 'mild_moderate';
  }
  return percent < 50 ? 'moderate' : 'intermediate';
}

/** The nearest 10, at least 10; from fr7 it never reaches the first % of the next word: 69 is 65. */
function roundedPercent(name: string, percent: number, rules: string): number {
  const rounded = Math.max(Math.floor(percent / 10 + 0.5) * 10, 10);
  if (!GRADED_RULES.has(rules)) {
    return Math.min(rounded, 90);
  }
  const limit = scaleOf(name).find(([first]) => first > percent)?.[0] ?? 100;
  return rounded < limit ? rounded : limit - 5;
}

/**
 * "mid LAD moderate ~60% (calcified)", or several branches that read the same.
 * `tagged`: with its calcification and thrombus calls.
 */
function writeItem(
  names: string[],
  segment: Segment,
  rules: string,
  tagged: boolean
): CoronaryWords {
  const isPlural = names.length > 1;
  const isMasculine =
    names.some(name => MASCULINE.has(name)) && (!isPlural || MIXED_GENDER_RULES.has(rules));
  const form = (isMasculine ? 3 : 1) + (isPlural ? 1 : 0);
  const both = (word: Word) => [word[0], word[form]];
  const subject = [
    names.map(name => NAMES[name].en).join(', '),
    names.map(name => NAMES[name].fr).join(', '),
  ];
  const { percent, state, occluded, occlusionTag, calls } = segment;
  let said: string[];
  if (percent === null) {
    said = FLAGGED[isPlural ? 1 : 0];
  } else if (occluded) {
    said = both(WORDS.occluded).map(word => ` ${word}`);
  } else {
    const [en, fr] = both(WORDS[wordOf(names[0], percent, state, rules)]);
    const shown = roundedPercent(names[0], percent, rules);
    said = [` ${en} ~${shown}%`, ` ${fr} ~${shown} %`];
  }
  const tags = [
    ...(occluded && occlusionTag === 'CTO' ? [['CTO', 'CTO']] : []),
    ...(tagged ? TAGS.filter(([call]) => calls.includes(call)).map(([, word]) => both(word)) : []),
  ];
  const [en, fr] = [0, 1].map(language => {
    const bracket = tags.length ? ` (${tags.map(tag => tag[language]).join(', ')})` : '';
    return `${subject[language]}${said[language]}${bracket}`;
  });
  return { en, fr };
}

/** The line of a vessel. `tagged`: calls beside the segments (JEPA), or at the end of the line. */
function writeLine(
  { key, label, main, branches }: Vessel,
  segments: Segments,
  rules: string,
  tagged: boolean
): CoronaryLine {
  const all = present([...main, ...branches], segments);
  const vessel = all.map(([, segment]) => segment);
  const line = (en: string[], fr: string[]): CoronaryLine => ({
    vessel: key,
    label,
    text: { en: en.join('; '), fr: fr.join(' ; ') },
    band: bandOf(vessel),
    highest: highestOf(vessel),
  });
  if (!all.length) {
    const agreement = key === 'left_main' ? '' : 'e';
    return [...main, ...branches].some(name => segments[name] === null)
      ? line([NOT_IMAGED], [`non imagé${agreement}`])
      : line(['not shown'], [`non affiché${agreement}`]);
  }
  const isNamed = ([, segment]: [string, Segment]) => isListed(segment);
  const mains = present(main, segments)
    .filter(isNamed)
    .map(([name, segment]) => writeItem([name], segment, rules, tagged));
  // Branches that read the same are named together, as the containers do.
  const groups: { names: string[]; segment: Segment; same: string }[] = [];
  for (const [name, segment] of present(branches, segments).filter(isNamed)) {
    const isApart = FLAG_APART_RULES.has(rules) && segment.state === 'possible';
    const same = `${isApart} ${writeItem([], segment, rules, tagged).en}`;
    const group = groups.find(item => item.same === same);
    if (group) {
      group.names.push(name);
    } else {
      groups.push({ names: [name], segment, same });
    }
  }
  const side = groups.map(({ names, segment }) => writeItem(names, segment, rules, tagged));
  const isMild = all.some(([, segment]) => !isListed(segment) && (segment.percent ?? 0) > 0);
  const en: string[] = [];
  const fr: string[] = [];
  if (mains.length) {
    en.push(mains.map(item => item.en).join(', then '));
    fr.push(mains.map(item => item.fr).join(', puis '));
  }
  if (side.length) {
    en.push(side.map(item => item.en).join(', '));
    fr.push(side.map(item => item.fr).join(', '));
  }
  if (en.length) {
    if (isMild) {
      en.push('mild disease elsewhere');
      fr.push('atteinte légère ailleurs');
    }
  } else if (vessel.some(({ percent }) => percent === null)) {
    // Without a usable % only what the model says: never "no disease".
    en.push(`${NO_STENOSIS_FLAGGED}${isMild ? ', mild disease by the estimated %' : ''}`);
    fr.push(`aucune sténose signalée${isMild ? ', atteinte légère selon le % estimé' : ''}`);
  } else {
    en.push(isMild ? 'mild disease, no significant stenosis' : NO_DISEASE);
    fr.push(
      isMild ? 'atteinte légère, sans sténose significative' : 'pas de maladie significative'
    );
  }
  const calls = tagged ? null : callsOf(all.map(([name, segment]) => [name, segment.calls]));
  if (calls) {
    en.push(calls.en);
    fr.push(calls.fr);
  }
  return line(en, fr);
}

// ---- DeepCORO-JEPA ----

const CALL_NAMES = CALLS.map(([call]) => call);

function categoryOf(percent: number): string {
  return percent === 0
    ? 'normal'
    : percent < 30
      ? 'mild'
      : percent < 50
        ? 'moderate'
        : percent < 70
          ? 'intermediate'
          : 'severe';
}

/** fr7 on: the stored word of the shown %, `display_severity`. */
function severityOf(name: string, { percent, state, occluded }: Segment): string {
  if (occluded) {
    return 'occluded';
  }
  if (percent === 0 && state !== 'possible') {
    return 'normal';
  }
  const word = wordOf(name, percent ?? 0, state, 'fr8');
  return word === 'mild_moderate' ? 'mild_to_moderate' : word;
}

/** Null when a segment is missing, damaged, or contradicts itself (as report_input.py checks it). */
function jepaSegments(predictions: Record<string, unknown>, rules: string): Segments | null {
  const stored = predictions.segments;
  if (!isRecord(stored)) {
    return null;
  }
  const unsupported = Array.isArray(predictions.unsupported_segments)
    ? predictions.unsupported_segments
    : [];
  const segments: Segments = {};
  for (const name of Object.keys(NAMES)) {
    if (unsupported.includes(name)) {
      continue;
    }
    const data = stored[name];
    if (!isRecord(data)) {
      return null;
    }
    const { display_pct: percent, display_state: state, significant, occluded: isOccluded } = data;
    const tag = data.occlusion_tag ?? '';
    if (data.assessed !== undefined && typeof data.assessed !== 'boolean') {
      return null;
    }
    if (data.assessed === false) {
      // The container clears every call and removes what it would show.
      if (
        [...CALL_NAMES, 'significant', 'occluded'].some(
          field => (data[field] ?? false) !== false
        ) ||
        ['display_pct', 'display_state', 'display_category'].some(field => field in data) ||
        tag !== ''
      ) {
        return null;
      }
      segments[name] = null;
      continue;
    }
    if (
      typeof percent !== 'number' ||
      !Number.isInteger(percent) ||
      percent < 0 ||
      percent > 100 ||
      typeof significant !== 'boolean' ||
      CALL_NAMES.some(call => typeof data[call] !== 'boolean')
    ) {
      return null;
    }
    const occluded = data.display_category === 'occluded';
    // From 2.2.11 (fr7) the container stores a left main of 45% or more as severe.
    const expected =
      occluded || percent >= severeFrom(name, rules)
        ? 'severe'
        : significant
          ? 'possible'
          : 'not_flagged';
    if (
      state !== expected ||
      (occluded ? percent !== 100 : data.display_category !== categoryOf(percent)) ||
      (isOccluded !== undefined && isOccluded !== occluded) ||
      !(occluded ? ['', data.cto ? 'CTO' : 'acute/other'] : ['']).includes(tag as string)
    ) {
      return null;
    }
    const segment: Segment = {
      percent,
      state: expected,
      occluded,
      occlusionTag: tag as string,
      calls: CALL_NAMES.filter(call => data[call] === true),
    };
    if (
      data.display_severity !== undefined &&
      data.display_severity !== severityOf(name, segment)
    ) {
      return null;
    }
    segments[name] = segment;
  }
  return segments;
}

interface PhysiologyIndex {
  name: string;
  value: number;
  abnormal: boolean;
  probability: number | null;
}
interface Physiology {
  // The indices with a value and a call, FFR first; empty when the left arteries were not imaged.
  indices: PhysiologyIndex[];
  // An index lacks its value or its call: nothing can be said of it.
  incomplete: boolean;
  region: CoronaryWords | null;
}

const PHYSIOLOGY_LABEL = { en: 'Predicted physiology (LAD)', fr: 'Physiologie prédite (IVA)' };

/** Null when it is damaged, or abnormal without a value or on arteries that were not imaged. */
function jepaPhysiology(stored: unknown): Physiology | null {
  const none: Physiology = { indices: [], incomplete: false, region: null };
  if (stored === undefined || stored === null) {
    return none;
  }
  if (
    !isRecord(stored) ||
    (stored.assessed !== undefined && typeof stored.assessed !== 'boolean')
  ) {
    return null;
  }
  const indices: PhysiologyIndex[] = [];
  let incomplete = false;
  for (const [key, name] of [
    ['ffr', 'FFR'],
    ['ifr', 'iFR'],
  ]) {
    const [value, probability] = [stored[key] ?? null, stored[`${key}_abnormal_prob`] ?? null];
    const abnormal = stored[`${key}_abnormal`] ?? null;
    if (
      [value, probability].some(
        x => x !== null && !(typeof x === 'number' && Number.isFinite(x))
      ) ||
      (abnormal !== null && typeof abnormal !== 'boolean') ||
      (abnormal === true && (value === null || stored.assessed === false))
    ) {
      return null;
    }
    if (value === null || abnormal === null) {
      incomplete = true;
    } else {
      indices.push({
        name,
        value: value as number,
        abnormal: abnormal as boolean,
        probability: probability as number | null,
      });
    }
  }
  if (stored.assessed === false) {
    return none;
  }
  const { region } = stored;
  const isLad = Array.isArray(region) && region.join() === 'prox_lad,mid_lad';
  return {
    indices,
    incomplete,
    region: isLad ? { en: 'prox and mid LAD', fr: 'IVA proximale et moyenne' } : null,
  };
}

/** Two decimals as Python writes them: a half goes to the even digit (0.625 is 0.62). */
function twoDecimals(value: number): string {
  const hundredths = Math.abs(value) * 100;
  const isHalf = hundredths % 1 === 0.5 && Number.isInteger(value * 8);
  return isHalf && Math.floor(hundredths) % 2 === 0
    ? (Math.sign(value) * (Math.floor(hundredths) / 100)).toFixed(2)
    : value.toFixed(2);
}
const comma = (text: string) => text.replace('.', ',');
const nearestTenth = (probability: number) => Math.floor(probability * 10 + 0.5) * 10;

function bracket(parts: (string | null)[], separator: string): string {
  const given = parts.filter(Boolean);
  return given.length ? ` (${given.join(separator)})` : '';
}

/** fr2 and fr3: what opens the LAD line when an index is abnormal; fr3 gives the values. */
function physiologyPhrase({ indices, region }: Physiology, rules: string): CoronaryWords | null {
  const hit = indices.filter(({ abnormal }) => abnormal);
  if (!hit.length) {
    return null;
  }
  const article = (name: string) => (name === 'FFR' ? 'la FFR' : "l'iFR");
  if (rules === 'fr2') {
    const plural = hit.length > 1 ? 's' : '';
    return {
      en: `severe by predicted ${hit.map(({ name }) => name).join(' and ')}${bracket([region?.en ?? null], '; ')}`,
      fr: `sévère selon ${hit.map(({ name }) => article(name)).join(' et ')} prédite${plural}${bracket([region?.fr ?? null], ' ; ')}`,
    };
  }
  const probabilities = hit.map(({ probability }) => probability);
  const tens = probabilities.some(probability => probability === null)
    ? null
    : (probabilities as number[]).map(nearestTenth);
  const values = hit.map(({ name, value }) => [name, twoDecimals(value)]);
  return {
    en: `severe by predicted ${values.map(([name, value]) => `${name} ${value}`).join(' and ')}${bracket(
      [region?.en ?? null, tens && `probability abnormal ${tens.map(p => `~${p}%`).join(' and ')}`],
      '; '
    )}`,
    fr: `sévère selon ${values.map(([name, value]) => `${article(name)} prédite ${comma(value)}`).join(' et ')}${bracket(
      [region?.fr ?? null, tens && `probabilité anormale ${tens.map(p => `~${p} %`).join(' et ')}`],
      ' ; '
    )}`,
  };
}

/** fr7 on: the statement after the lines, also given when nothing is abnormal. */
function physiologyStatement({ indices, region }: Physiology): CoronaryWords | null {
  if (!indices.length) {
    return null;
  }
  const names = indices.map(({ name, value }) => ({
    en: `${name} ${twoDecimals(value)}`,
    fr: `${name} prédite ${comma(twoDecimals(value))}`,
  }));
  const isAgreed = indices.every(({ abnormal }) => abnormal === indices[0].abnormal);
  const plural = indices.length > 1 ? 's' : '';
  const en = isAgreed
    ? `${names.map(name => name.en).join(' and ')} ${indices[0].abnormal ? '' : 'not '}abnormal`
    : names.map((name, i) => `${name.en} ${indices[i].abnormal ? '' : 'not '}abnormal`).join(', ');
  const fr = isAgreed
    ? `${names.map(name => name.fr).join(' et ')} ${indices[0].abnormal ? '' : 'non '}anormale${plural}`
    : names.map((name, i) => `${name.fr} ${indices[i].abnormal ? '' : 'non '}anormale`).join(', ');
  const probabilities = indices.map(({ probability }) => probability);
  const tens = probabilities.some(probability => probability === null)
    ? null
    : (probabilities as number[]).map(nearestTenth);
  return {
    en: `predicted ${en}${bracket(
      [
        region?.en ?? null,
        tens && `probability abnormal ${tens.map(p => (p ? `~${p}%` : '<5%')).join(' and ')}`,
      ],
      '; '
    )}`,
    fr: `${fr}${bracket(
      [
        region?.fr ?? null,
        tens && `probabilité anormale ${tens.map(p => (p ? `~${p} %` : '<5 %')).join(' et ')}`,
      ],
      ' ; '
    )}`,
  };
}

const STORED_FLAG =
  /(?: \(|( ?; ))(?:flagged by the model, to verify|signalée?s? par le modèle, à vérifier)\)/g;
const STORED_FLAG_ALONE =
  / (?:flagged by the model, to verify|signalée?(s?) par le modèle, à vérifier)/g;

/**
 * Whether the stored line of fr7 or fr8 is this one, written from the fields, but for the flag. The
 * stored line itself is not shown.
 */
const reads = (stored: unknown, text: string) =>
  typeof stored === 'string' &&
  stored
    .replace(STORED_FLAG, (_flag, tags?: string) => (tags ? ')' : ''))
    .replace(STORED_FLAG_ALONE, (flag, s) =>
      s === undefined ? ': stenosis flagged' : ` : sténose${s} signalée${s}`
    ) === text.replace(/: stenoses flagged/g, ': stenosis flagged');

/** Whether the stored lines are exactly those of the segments, one for each vessel. */
function hasLines(stored: unknown, lines: CoronaryLine[]): boolean {
  const vessels = Array.isArray(stored)
    ? stored.filter(line => !isRecord(line) || line.vessel !== 'dominance')
    : [];
  return (
    vessels.length === lines.length &&
    lines.every(({ vessel, label, text, band }) =>
      vessels.some(
        line =>
          isRecord(line) &&
          line.vessel === vessel &&
          line.label_en === label.en &&
          line.label_fr === label.fr &&
          reads(line.en, text.en) &&
          reads(line.fr, text.fr) &&
          line.band === band
      )
    )
  );
}

function hasStatement(stored: unknown, text: CoronaryWords | null, isAbnormal: boolean): boolean {
  if (stored === undefined || stored === null || !text) {
    return (stored ?? null) === null && !text;
  }
  return (
    isRecord(stored) &&
    stored.label_en === PHYSIOLOGY_LABEL.en &&
    stored.label_fr === PHYSIOLOGY_LABEL.fr &&
    stored.call === (isAbnormal ? 'abnormal' : 'not_abnormal') &&
    isRecord(stored.text) &&
    stored.text.en === text.en &&
    stored.text.fr === text.fr
  );
}

export function readJepa(result: unknown): CoronaryResult {
  const predictions = isRecord(result) ? result.predictions : null;
  if (!isRecord(predictions) || !isRecord(predictions.segments)) {
    return NOT_ASSESSED;
  }
  if (!('final_reading' in predictions)) {
    return SEE_REPORT;
  }
  const stored = predictions.final_reading;
  const rules = isRecord(stored) ? stored.rules : null;
  if (!isRecord(stored) || typeof rules !== 'string' || !KNOWN_RULES.has(rules)) {
    return NOT_ASSESSED;
  }
  const segments = jepaSegments(predictions, rules);
  const physiology = jepaPhysiology(predictions.lad_physiology);
  const dominance = predictions.coronary_dominance ?? null;
  const side = isRecord(dominance) ? dominance.call : null;
  if (
    !segments ||
    !physiology ||
    !Object.values(segments).some(Boolean) ||
    (dominance !== null && side !== 'left' && side !== 'right')
  ) {
    return NOT_ASSESSED;
  }

  const isAbnormal = physiology.indices.some(({ abnormal }) => abnormal);
  const isGraded = GRADED_RULES.has(rules);
  const opening = isGraded || rules === 'fr1' ? null : physiologyPhrase(physiology, rules);
  const dominantBranches = VESSELS[3].branches;
  const lines = VESSELS.map(vessel => {
    const { key, branches } = vessel;
    const drained =
      side !== 'left'
        ? branches
        : key === 'rca'
          ? []
          : key === 'lcx'
            ? [...branches, ...dominantBranches]
            : branches;
    const line = writeLine({ ...vessel, branches: drained }, segments, rules, true);
    return opening && key === 'lad'
      ? {
          ...line,
          text: { en: `${opening.en}; ${line.text.en}`, fr: `${opening.fr} ; ${line.text.fr}` },
          band: 'red' as const,
        }
      : line;
  });
  const statement = isGraded ? physiologyStatement(physiology) : null;
  if (!hasLines(stored.lines, lines) || !hasStatement(stored.physiology, statement, isAbnormal)) {
    return SEE_REPORT;
  }

  // Only what is abnormal and not on the LAD line, or cannot be told.
  const said =
    isAbnormal && !opening
      ? (statement ?? { en: 'abnormal', fr: 'anormale' })
      : physiology.incomplete && !isAbnormal
        ? { en: 'not assessed', fr: 'non évaluée' }
        : null;
  // A line has the calcification and thrombus calls of the segments it names, and the CTO call of an
  // occluded one; the page tags the others in its table only.
  const unsaid = present(Object.keys(NAMES), segments).map(
    ([name, segment]) =>
      [
        name,
        segment.calls.filter(call =>
          call === 'cto' ? segment.occlusionTag !== 'CTO' : !isListed(segment)
        ),
      ] as [string, Call[]]
  );
  return {
    kind: 'reading',
    reading: {
      lines,
      physiology: said && { label: PHYSIOLOGY_LABEL, text: said },
      calls: callsOf(unsaid),
      findings: findingsOf(segments, [
        // The value of an index that is not abnormal is not shown.
        physiology.indices.map(({ name, value, abnormal }) => [
          name,
          abnormal && twoDecimals(value),
        ]),
        physiology.incomplete,
        // The PDA and the posterolateral go with the LCx.
        side === 'left',
      ]),
    },
  };
}

// ---- DeepCoro CLIP generic ----

// 1.2.2 and 1.2.3, then 1.2.4. Their segments are the same.
const CLIP_RULES = new Set(['fr8', 'fr9']);
// Segment -> its name in the stored result (class_mapping.json).
const CLIP_SEGMENTS: Record<string, string> = {
  left_main: 'Left Main Branch',
  prox_lad: 'Proximal LAD',
  mid_lad: 'Mid LAD',
  dist_lad: 'Distal LAD',
  D1: 'D1 Branch',
  D2: 'D2 Branch',
  prox_lcx: 'Proximal LCX',
  mid_lcx: 'Mid LCX',
  dist_lcx: 'Distal LCX',
  om1: 'OM1 (Obtuse Marginal 1)',
  om2: 'OM2 (Obtuse Marginal 2)',
  bx: 'Branch Vessel',
  prox_rca: 'Proximal RCA',
  mid_rca: 'Mid RCA',
  dist_rca: 'Distal RCA',
  pda: 'Posterior Descending Artery',
  posterolateral: 'Posterolateral Branch',
  lvp: 'LVp',
};
const CLIP_CALLS: [string, string][] = [
  ['stenosis', 'blocked'],
  ['calcif', 'calcified'],
  ['thrombus', 'thrombus'],
  ['cto', 'cto'],
];
// The only segments whose estimate is usable as a %.
const CLIP_PERCENT_SEGMENTS = new Set(['prox_rca', 'mid_rca', 'prox_lad', 'mid_lad', 'prox_lcx']);
const CLIP_MIN_SHOWN_PERCENT = 5;

function clipSegment(name: string, data: unknown, rules: string): Segment | null {
  if (!isRecord(data)) {
    return null;
  }
  const { regression } = data;
  if (typeof regression !== 'number' || !(regression >= 0 && regression <= 100)) {
    return null;
  }
  if (
    CLIP_CALLS.some(
      ([call, word]) => ![word, 'normal'].includes(data[`diagnosis_${call}`] as string)
    )
  ) {
    return null;
  }
  const isFlagged = data.diagnosis_stenosis === 'blocked';
  // The word follows the estimate as the page prints it, with one decimal: 69.96 is 70.
  const printed = Number(regression.toFixed(1));
  let percent =
    CLIP_PERCENT_SEGMENTS.has(name) && printed >= CLIP_MIN_SHOWN_PERCENT
      ? Math.trunc(printed)
      : null;
  if (percent !== null && !isFlagged) {
    percent = Math.min(percent, severeFrom(name, rules) - 1);
  }
  const severe = isFlagged && percent !== null && percent >= severeFrom(name, rules);
  return {
    percent,
    state: severe ? 'severe' : isFlagged ? 'possible' : 'not_flagged',
    occluded: severe && percent === 100,
    occlusionTag: '',
    calls: CALL_NAMES.filter(call => data[`diagnosis_${call}`] !== 'normal'),
  };
}

/** What the page notes on the posterior LV branch, which has no line. */
function posteriorLvCalls({ state, calls }: Segment): CoronaryWords | null {
  const found = [
    { hit: state !== 'not_flagged', en: 'stenosis', fr: 'sténose' },
    { hit: calls.includes('calcif'), en: 'calcification', fr: 'calcification' },
    { hit: calls.includes('thrombus'), en: 'thrombus', fr: 'thrombus' },
    { hit: calls.includes('cto'), en: 'CTO', fr: 'CTO' },
  ].filter(({ hit }) => hit);
  return found.length
    ? {
        en: `flagged on the posterior LV branch: ${found.map(({ en }) => en).join(', ')}`,
        fr: `signalé sur la branche ventriculaire gauche postérieure : ${found.map(({ fr }) => fr).join(', ')}`,
      }
    : null;
}

export function readClipGeneric(result: unknown): CoronaryResult {
  const predictions = isRecord(result) ? result.predictions : null;
  if (!isRecord(result) || !isRecord(predictions) || !Object.keys(predictions).length) {
    return NOT_ASSESSED;
  }
  if (!('final_reading' in result)) {
    return SEE_REPORT;
  }
  const rules = isRecord(result.final_reading) ? result.final_reading.rules : null;
  if (typeof rules !== 'string' || !CLIP_RULES.has(rules)) {
    return NOT_ASSESSED;
  }
  const segments: Record<string, Segment> = {};
  for (const [name, stored] of Object.entries(CLIP_SEGMENTS)) {
    const segment = clipSegment(name, predictions[stored], rules);
    if (!segment) {
      return NOT_ASSESSED;
    }
    segments[name] = segment;
  }
  const { state, calls } = segments.lvp;
  return {
    kind: 'reading',
    reading: {
      lines: VESSELS.map(vessel => writeLine(vessel, segments, rules, false)),
      physiology: null,
      calls: posteriorLvCalls(segments.lvp),
      findings: findingsOf(segments, [state, calls]),
    },
  };
}
