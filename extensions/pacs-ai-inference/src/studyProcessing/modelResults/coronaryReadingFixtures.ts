// Test helpers: invented results of the two coronary models, with the lines their containers write.
import cases from './coronaryReadingCases.json';

type JepaSegment = [number, string, string, string, string, string?];
interface JepaCase {
  name: string;
  segments: Record<string, JepaSegment | null>;
  predictions: Record<string, unknown>;
}
interface ClipCase {
  name: string;
  // fr8 when left out.
  rules?: string;
  segments: Record<string, [number, string]>;
  lines: [string, string, string][];
  posteriorLv: [string, string] | null;
}

/** A line as the viewer says it: without the note that the containers of the cases add to a flagged lesion. */
export const withoutFlag = (line: string): string =>
  [
    'flagged by the model, to verify',
    'signalée par le modèle, à vérifier',
    'signalées par le modèle, à vérifier',
    'signalé par le modèle, à vérifier',
  ].reduce(
    (text, flag) =>
      text
        .split(` (${flag})`)
        .join('')
        .split(` ; ${flag})`)
        .join(')')
        .split(`; ${flag})`)
        .join(')')
        // A segment without a %.
        .split(` ${flag}`)
        .join(` ${flag.split(' ')[0]}`),
    line
  );

export const jepaCases = cases.jepa as unknown as JepaCase[];
export const clipCases = cases.clip as unknown as ClipCase[];

const JEPA_SEGMENTS =
  'left_main prox_lad mid_lad dist_lad D1 D2 prox_lcx mid_lcx dist_lcx om1 om2 bx prox_rca mid_rca dist_rca pda posterolateral'.split(
    ' '
  );

/* eslint-disable @typescript-eslint/no-explicit-any */
/** A new copy each time: a test may damage it. */
export function storedJepa(name: string): any {
  const found = jepaCases.find(item => item.name === name);
  if (!found) {
    throw new Error(`no case ${name}`);
  }
  const segments = Object.fromEntries(
    JEPA_SEGMENTS.map(segment => {
      const stored = found.segments[segment];
      const [pct, state, category, calls, tag, severity] = stored ?? [
        0,
        'not_flagged',
        'normal',
        '',
        '',
      ];
      const flags = {
        significant: calls.includes('s'),
        calcif: calls.includes('c'),
        thrombus: calls.includes('t'),
        cto: calls.includes('k'),
      };
      return [
        segment,
        stored === null
          ? { ...flags, occluded: false, occlusion_tag: '', assessed: false }
          : {
              ...flags,
              display_pct: pct,
              display_state: state,
              display_category: category,
              ...(severity ? { display_severity: severity } : {}),
              occlusion_tag: tag,
              occluded: category === 'occluded',
            },
      ];
    })
  );
  return JSON.parse(JSON.stringify({ predictions: { ...found.predictions, segments } }));
}

export function storedClip(segments: Record<string, [number, string]>, rules = 'fr8'): any {
  return {
    final_reading: { rules },
    predictions: Object.fromEntries(
      cases.clipSegments.map(name => {
        const [regression, calls] = segments[name] ?? [0.4, ''];
        const call = (letter: string, word: string) => (calls.includes(letter) ? word : 'normal');
        const prob = (letter: string) => (calls.includes(letter) ? 1 : 0);
        return [
          name,
          {
            regression,
            stenosis_prob: prob('s'),
            diagnosis_stenosis: call('s', 'blocked'),
            calcif_prob: prob('c'),
            diagnosis_calcif: call('c', 'calcified'),
            thrombus_prob: prob('t'),
            diagnosis_thrombus: call('t', 'thrombus'),
            cto_prob: prob('k'),
            diagnosis_cto: call('k', 'cto'),
          },
        ];
      })
    ),
  };
}
