import clipPageWords from './deepCoroClipPageWords.json';
import finalReadingWords from './coronaryFinalReadingWords.json';
import {
  CLIP_SEGMENTS,
  clipGenericReading,
  type CoronarySegmentReading,
  jepaReading,
  wordSegment,
} from './coronaryReading';

type Row = [number, number | null, string | null, string, string, string];
type WordRow = [number | null, string, string];

// "mid LAD moderate ~65% (flagged by the model, to verify)", as the page writes one segment.
function asPrinted({ words, percent, toVerify }: CoronarySegmentReading, language: 'en' | 'fr') {
  if (!words) {
    return null;
  }
  const flag =
    language === 'en'
      ? 'flagged by the model, to verify'
      : `${words.fr.startsWith('tronc') || words.fr.startsWith('ramus') ? 'signalé' : 'signalée'} par le modèle, à vérifier`;
  const text = words[language];
  return !toVerify ? text : percent === null ? `${text} ${flag}` : `${text} (${flag})`;
}

// The page names no segment in these lines.
const UNNAMED =
  /^(no stenosis flagged|aucune sténose signalée|no significant disease|pas de maladie significative|mild disease|atteinte légère)/;
const printed = (line: string) => (UNNAMED.test(line) ? null : line);

function clipResult(name: string, estimate: number, flagged: boolean, rules?: string) {
  const predictions = Object.fromEntries(
    Object.values(CLIP_SEGMENTS).map(stored => [
      stored,
      { regression: 0, diagnosis_stenosis: 'normal' },
    ])
  );
  predictions[name] = { regression: estimate, diagnosis_stenosis: flagged ? 'blocked' : 'normal' };
  return { predictions, ...(rules ? { final_reading: { rules } } : {}) };
}

describe('DeepCoro CLIP generic reads as its page', () => {
  // The table study-service checks itself against: every estimate from 0 to 100 by 0.01.
  test.each([
    'mid_lad:flagged',
    'mid_lad:not_flagged',
    'left_main:flagged',
    'left_main:not_flagged',
  ])('%s', key => {
    const rows = (clipPageWords as unknown as Record<string, Row[]>)[key];
    const [segment, flag] = key.split(':');
    const wrong: unknown[] = [];
    let row = 0;
    for (let hundredths = 0; hundredths <= 10000; hundredths += 1) {
      while (rows[row + 1] && rows[row + 1][0] <= hundredths) {
        row += 1;
      }
      const [, percent, severity, state, en, fr] = rows[row];
      const reading = clipGenericReading(
        clipResult(CLIP_SEGMENTS[segment], hundredths / 100, flag === 'flagged', 'fr8')
      )?.segments.find(item => item.segment === segment);
      const found = reading && [
        reading.percent,
        reading.severity,
        reading.severe ? 'severe' : reading.toVerify ? 'possible' : 'not_flagged',
        asPrinted(reading, 'en'),
        asPrinted(reading, 'fr'),
      ];
      const expected = [percent, severity, state, printed(en), printed(fr)];
      if (JSON.stringify(found) !== JSON.stringify(expected)) {
        wrong.push([hundredths, found, expected]);
      }
    }
    expect(wrong).toEqual([]);
  });

  test('a result of 1.2.1 or earlier names no rules and keeps the words of its page', () => {
    const read = (estimate: number, flagged: boolean) =>
      clipGenericReading(clipResult('Mid LAD', estimate, flagged))?.segments.find(
        item => item.segment === 'mid_lad'
      );
    expect(read(69.96, true)).toMatchObject({
      percent: 69,
      severe: false,
      words: { en: 'mid LAD moderate to severe ~65%', fr: 'IVA moyenne modérée à sévère ~65 %' },
    });
    expect(read(2, true)?.words?.fr).toBe('IVA moyenne lésion significative possible');
  });

  test('a result that lacks a segment is not read', () => {
    const result = clipResult('Mid LAD', 80, true, 'fr8');
    delete result.predictions['Left Main Branch'];
    expect(clipGenericReading(result)).toBeNull();
  });
});

describe('one displayed segment is worded as final_reading.py words it', () => {
  const tables = finalReadingWords as unknown as Record<string, WordRow[]>;
  test.each(Object.keys(tables).filter(key => key !== '_comment'))('%s', key => {
    const [segment, state, rules, below] = key.split(':');
    const read = (percent: number | null) =>
      wordSegment(
        segment,
        {
          percent,
          state: state as 'severe' | 'possible' | 'not_flagged',
          occluded: state === 'severe' && percent === 100 && !below,
          occlusionTag: null,
          belowSevere: !!below,
        },
        rules
      );
    const wrong: unknown[] = [];
    const check = (percent: number | null, [, en, fr]: WordRow) => {
      const reading = read(percent);
      const found = [asPrinted(reading, 'en'), asPrinted(reading, 'fr')];
      if (found[0] !== printed(en) || found[1] !== printed(fr)) {
        wrong.push([percent, found, en, fr]);
      }
    };
    const rows = tables[key];
    const withoutPercent = rows.find(([first]) => first === null);
    if (withoutPercent) {
      check(null, withoutPercent);
    }
    for (let percent = 0; percent <= 100; percent += 1) {
      check(percent, rows.filter(([first]) => first !== null && first <= percent).pop()!);
    }
    expect(wrong).toEqual([]);
  });
});

describe('DeepCORO-JEPA', () => {
  const segment = (display_pct: number, display_state: string, more = {}) => ({
    display_pct,
    display_state,
    significant: display_state !== 'not_flagged',
    ...more,
  });

  test('reads the display fields, names an occlusion, and leaves out what the page leaves out', () => {
    const reading = jepaReading({
      predictions: {
        final_reading: { rules: 'fr8' },
        unsupported_segments: ['om2'],
        segments: {
          D2: segment(66, 'possible', { display_category: 'intermediate' }),
          dist_rca: segment(100, 'severe', { display_category: 'occluded', occlusion_tag: 'CTO' }),
          om2: segment(90, 'severe'),
          lvp: segment(90, 'severe'),
          prox_lcx: { assessed: false },
        },
      },
    });
    expect(reading?.segments.map(item => [item.words?.fr, item.severe, item.toVerify])).toEqual([
      ['D2 modérée ~65 %', false, true],
      ['CD distale occluse (CTO)', true, false],
    ]);
    expect(reading?.notImaged).toEqual([{ en: 'LCx', fr: 'Cx' }]);
  });

  test('has no reading for a result without display states, or with some missing', () => {
    expect(jepaReading({ predictions: { segments: { D2: { stenosis_pct: 66 } } } })).toBeNull();
    expect(
      jepaReading({ predictions: { segments: { D2: segment(66, 'possible'), D1: {} } } })
    ).toBeNull();
  });
});
