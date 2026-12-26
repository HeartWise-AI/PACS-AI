// The reading of a stored DeepCORO-JEPA or DeepCoro CLIP generic result, as the model's own report
// page gives it. Anything that is not a complete reading of known rules is "not assessed".
//
// DeepCORO-JEPA stores the lines of its page (`final_reading`): they are shown word for word, after a
// check that they agree with the stored segments. DeepCoro CLIP generic stores only the name of its
// rules, so its lines are written here: a port of `segments_of` in its report_html.py and of
// `vessel_line` in final_reading.py, for fr8, the only rules it has stored. The tests compare both
// with what the containers write: change this file with them.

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
  // The predicted LAD FFR/iFR, when it is abnormal and not already said on the LAD line.
  physiology: { label: CoronaryWords; text: CoronaryWords } | null;
  // Lesion calls that no line says.
  calls: CoronaryWords | null;
  // What two runs are compared by: states, exact %, calls and physiology, not their words.
  findings: string;
}

export type CoronaryResult =
  | { kind: 'reading'; reading: CoronaryReading }
  // Stored before the model wrote a final reading: only its report page can say what it means.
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

export const NOT_IMAGED = 'not imaged';
export const NO_STENOSIS_FLAGGED = 'no stenosis flagged';
export const NO_DISEASE = 'no significant disease';
const MILD_DISEASE = 'mild disease, no significant stenosis';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const isText = (value: unknown): value is string => typeof value === 'string' && !!value.trim();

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

// ---- DeepCORO-JEPA ----

// fr4 to fr6 were never deployed.
const JEPA_RULES = new Set(['fr1', 'fr2', 'fr3', 'fr7', 'fr8']);
// The predicted FFR/iFR is a statement of its own, and the left main is severe from 45%, not 50%.
const PHYSIOLOGY_RULES = new Set(['fr7', 'fr8']);

/** Null when a segment is missing, damaged, or in a state that its own % and flag contradict. */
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
    if (data.assessed === false) {
      segments[name] = null;
      continue;
    }
    const { display_pct: percent, display_state: state, significant } = data;
    const calls = CALLS.map(([call]) => call);
    if (
      !Number.isInteger(percent) ||
      (percent as number) < 0 ||
      (percent as number) > 100 ||
      typeof significant !== 'boolean' ||
      calls.some(call => typeof data[call] !== 'boolean')
    ) {
      return null;
    }
    const occluded = data.display_category === 'occluded';
    const severeFrom = name !== 'left_main' ? 70 : PHYSIOLOGY_RULES.has(rules) ? 45 : 50;
    const expected =
      occluded || (percent as number) >= severeFrom
        ? 'severe'
        : significant
          ? 'possible'
          : 'not_flagged';
    if (state !== expected || (occluded && percent !== 100)) {
      return null;
    }
    segments[name] = {
      percent: percent as number,
      state: expected,
      occluded,
      occlusionTag: typeof data.occlusion_tag === 'string' ? data.occlusion_tag : '',
      calls: calls.filter(call => data[call] === true),
    };
  }
  return segments;
}

interface Physiology {
  // Has an output: the page says whether it is abnormal.
  given: boolean;
  abnormal: boolean;
  findings: unknown;
}

/** Null when it is damaged, or not assessed and abnormal at once. */
function jepaPhysiology(stored: unknown): Physiology | null {
  if (stored === undefined || stored === null) {
    return { given: false, abnormal: false, findings: null };
  }
  if (!isRecord(stored)) {
    return null;
  }
  const calls: [string, unknown, unknown][] = ['ffr', 'ifr'].map(index => [
    index,
    stored[index] ?? null,
    stored[`${index}_abnormal`] ?? null,
  ]);
  if (
    calls.some(
      ([, value, abnormal]) =>
        (value !== null && !(typeof value === 'number' && Number.isFinite(value))) ||
        (abnormal !== null && typeof abnormal !== 'boolean') ||
        (abnormal === true && value === null)
    )
  ) {
    return null;
  }
  const abnormal = calls.some(call => call[2] === true);
  if (stored.assessed === false) {
    return abnormal ? null : { given: false, abnormal: false, findings: 'not assessed' };
  }
  return {
    given: calls.some(([, value, call]) => value !== null && call !== null),
    abnormal,
    // The value of an index that is not abnormal is not shown.
    findings: calls.map(([index, value, call]) => [
      index,
      call,
      call === true ? (value as number).toFixed(2) : null,
    ]),
  };
}

/** The stored line of each vessel; null unless there is exactly one of each. */
function jepaLines(stored: unknown): Omit<CoronaryLine, 'highest'>[] | null {
  if (!Array.isArray(stored)) {
    return null;
  }
  const vessels = stored.filter(line => !isRecord(line) || line.vessel !== 'dominance');
  const lines = VESSELS.flatMap(({ key }) => {
    const line = vessels.find(item => isRecord(item) && item.vessel === key);
    return line && [line.label_en, line.label_fr, line.en, line.fr].every(isText)
      ? [
          {
            vessel: key,
            label: { en: line.label_en, fr: line.label_fr },
            text: { en: line.en, fr: line.fr },
            band: line.band,
          },
        ]
      : [];
  });
  return lines.length === VESSELS.length && vessels.length === VESSELS.length ? lines : null;
}

/** Whether a stored line says what the segments of its vessel say. */
function agrees(
  { text, band }: Omit<CoronaryLine, 'highest'>,
  vessel: [string, Segment][],
  opensWithPhysiology: boolean
): boolean {
  const listed = vessel.filter(([, segment]) => isListed(segment));
  const expected = opensWithPhysiology ? 'red' : bandOf(vessel.map(([, segment]) => segment));
  if (band !== expected || text.en.startsWith('severe by predicted') !== opensWithPhysiology) {
    return false;
  }
  if (!vessel.length) {
    return [NOT_IMAGED, 'not shown'].includes(text.en);
  }
  return (
    listed.every(
      ([name]) => text.en.includes(NAMES[name].en) && text.fr.includes(NAMES[name].fr)
    ) &&
    (opensWithPhysiology || [NO_DISEASE, MILD_DISEASE].includes(text.en) === !listed.length)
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
  if (!isRecord(stored) || typeof rules !== 'string' || !JEPA_RULES.has(rules)) {
    return NOT_ASSESSED;
  }
  const segments = jepaSegments(predictions, rules);
  const physiology = jepaPhysiology(predictions.lad_physiology);
  const lines = jepaLines(stored.lines);
  if (!segments || !physiology || !lines || !Object.values(segments).some(Boolean)) {
    return NOT_ASSESSED;
  }

  const ownStatement = PHYSIOLOGY_RULES.has(rules);
  const onLine = !ownStatement && rules !== 'fr1' && physiology.abnormal;
  const dominance = predictions.coronary_dominance;
  const leftDominant = isRecord(dominance) && dominance.call === 'left';
  const dominantBranches = VESSELS[3].branches;
  const read: CoronaryLine[] = [];
  for (const [index, { key, main, branches }] of VESSELS.entries()) {
    const names = [
      ...main,
      ...(leftDominant && key === 'rca' ? [] : branches),
      ...(leftDominant && key === 'lcx' ? dominantBranches : []),
    ];
    const vessel = present(names, segments);
    if (!agrees(lines[index], vessel, onLine && key === 'lad')) {
      return NOT_ASSESSED;
    }
    read.push({ ...lines[index], highest: highestOf(vessel.map(([, segment]) => segment)) });
  }

  let statement: CoronaryReading['physiology'] = null;
  if (ownStatement) {
    const { physiology: said } = stored;
    const call = isRecord(said) ? said.call : null;
    const expected = physiology.abnormal ? 'abnormal' : physiology.given ? 'not_abnormal' : null;
    if (call !== expected || (said !== undefined && !isRecord(said))) {
      return NOT_ASSESSED;
    }
    if (physiology.abnormal) {
      const { label_en, label_fr, text } = said as Record<string, unknown>;
      if (!isText(label_en) || !isText(label_fr) || !isRecord(text)) {
        return NOT_ASSESSED;
      }
      if (!isText(text.en) || !isText(text.fr)) {
        return NOT_ASSESSED;
      }
      statement = { label: { en: label_en, fr: label_fr }, text: { en: text.en, fr: text.fr } };
    }
  } else if (physiology.abnormal && !onLine) {
    statement = {
      label: { en: 'Predicted physiology (LAD)', fr: 'Physiologie prédite (IVA)' },
      text: { en: 'abnormal', fr: 'anormale' },
    };
  }

  // A line has the calcification and thrombus flags of the segments it names, and the CTO flag of an
  // occluded one; the page tags the others in its table only.
  const unsaid = present(Object.keys(NAMES), segments).map(
    ([name, segment]) =>
      [
        name,
        segment.calls.filter(call => (call === 'cto' ? !segment.occluded : !isListed(segment))),
      ] as [string, Call[]]
  );
  return {
    kind: 'reading',
    reading: {
      lines: read,
      physiology: statement,
      calls: callsOf(unsaid),
      findings: findingsOf(segments, [physiology.findings]),
    },
  };
}

// ---- DeepCoro CLIP generic ----

const CLIP_RULES = 'fr8';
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
// The only segments whose estimate is usable as a %, all severe from 70%.
const CLIP_PERCENT_SEGMENTS = new Set(['prox_rca', 'mid_rca', 'prox_lad', 'mid_lad', 'prox_lcx']);
const CLIP_MIN_SHOWN_PERCENT = 5;
const CLIP_SEVERE_FROM = 70;

function clipSegment(name: string, data: unknown): Segment | null {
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
    percent = Math.min(percent, CLIP_SEVERE_FROM - 1);
  }
  const severe = isFlagged && percent !== null && percent >= CLIP_SEVERE_FROM;
  return {
    percent,
    state: severe ? 'severe' : isFlagged ? 'possible' : 'not_flagged',
    occluded: severe && percent === 100,
    occlusionTag: '',
    calls: CALLS.map(([call]) => call).filter(call => data[`diagnosis_${call}`] !== 'normal'),
  };
}

// First % of each word, then English, French singular and plural. The left main has no % here.
const SCALE: [number, string, string, string][] = [
  [0, 'mild', 'légère', 'légères'],
  [30, 'mild to moderate', 'légère à modérée', 'légères à modérées'],
  [50, 'moderate', 'modérée', 'modérées'],
  [70, 'severe', 'sévère', 'sévères'],
  [90, 'critical', 'critique', 'critiques'],
];
const MASCULINE = new Set(['left_main', 'bx']);

/** "mid LAD moderate ~60% (flagged by the model, to verify)", or several branches that read the same. */
function clipItem(names: string[], segment: Segment): CoronaryWords {
  const plural = names.length > 1;
  const en = names.map(name => NAMES[name].en).join(', ');
  const fr = names.map(name => NAMES[name].fr).join(', ');
  const signalled = plural ? 'signalées' : MASCULINE.has(names[0]) ? 'signalé' : 'signalée';
  const flag = {
    en: 'flagged by the model, to verify',
    fr: `${signalled} par le modèle, à vérifier`,
  };
  const { percent } = segment;
  if (percent === null) {
    return { en: `${en} ${flag.en}`, fr: `${fr} ${flag.fr}` };
  }
  if (segment.occluded) {
    return { en: `${en} occluded`, fr: `${fr} ${plural ? 'occluses' : 'occluse'}` };
  }
  const at = SCALE.filter(([first]) => first <= percent).length - 1;
  const [, word, singular, several] = SCALE[at];
  // The nearest 10, unless it is the first % of the next word: 69% reads "~65%".
  const limit = SCALE[at + 1]?.[0] ?? 100;
  const rounded = Math.max(Math.floor(percent / 10 + 0.5) * 10, 10);
  const shown = rounded < limit ? rounded : limit - 5;
  const isPossible = segment.state === 'possible';
  return {
    en: `${en} ${word} ~${shown}%${isPossible ? ` (${flag.en})` : ''}`,
    fr: `${fr} ${plural ? several : singular} ~${shown} %${isPossible ? ` (${flag.fr})` : ''}`,
  };
}

function clipLine({ key, label, main, branches }: Vessel, segments: Segments): CoronaryLine {
  const all = present([...main, ...branches], segments);
  const isNamed = ([, segment]: [string, Segment]) => isListed(segment);
  const mains = present(main, segments)
    .filter(isNamed)
    .map(([name, segment]) => clipItem([name], segment));
  // Branches that read the same are named together.
  const groups: { names: string[]; segment: Segment; same: string }[] = [];
  for (const [name, segment] of present(branches, segments).filter(isNamed)) {
    const same = clipItem([], segment).en;
    const group = groups.find(item => item.same === same);
    if (group) {
      group.names.push(name);
    } else {
      groups.push({ names: [name], segment, same });
    }
  }
  const side = groups.map(({ names, segment }) => clipItem(names, segment));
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
  if (!en.length) {
    // Never "no disease": the result does not say which arteries were imaged.
    en.push(`${NO_STENOSIS_FLAGGED}${isMild ? ', mild disease by the estimated %' : ''}`);
    fr.push(`aucune sténose signalée${isMild ? ', atteinte légère selon le % estimé' : ''}`);
  } else if (isMild) {
    en.push('mild disease elsewhere');
    fr.push('atteinte légère ailleurs');
  }
  const calls = callsOf(all.map(([name, segment]) => [name, segment.calls]));
  if (calls) {
    en.push(calls.en);
    fr.push(calls.fr);
  }
  const vessel = all.map(([, segment]) => segment);
  return {
    vessel: key,
    label,
    text: { en: en.join('; '), fr: fr.join(' ; ') },
    band: bandOf(vessel),
    highest: highestOf(vessel),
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
  if (!isRecord(result.final_reading) || result.final_reading.rules !== CLIP_RULES) {
    return NOT_ASSESSED;
  }
  const segments: Record<string, Segment> = {};
  for (const [name, stored] of Object.entries(CLIP_SEGMENTS)) {
    const segment = clipSegment(name, predictions[stored]);
    if (!segment) {
      return NOT_ASSESSED;
    }
    segments[name] = segment;
  }
  const { state, calls } = segments.lvp;
  return {
    kind: 'reading',
    reading: {
      lines: VESSELS.map(vessel => clipLine(vessel, segments)),
      physiology: null,
      calls: posteriorLvCalls(segments.lvp),
      findings: findingsOf(segments, [state, calls]),
    },
  };
}
