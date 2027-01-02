import { withoutModelFlag } from '@pacs-ai/extension-core/src/utils/modelFlag';
import { readClipGeneric, readJepa } from './coronaryReading';
import {
  clipCases,
  jepaCases,
  storedClip,
  storedJepa,
  withoutFlag,
} from './coronaryReadingFixtures';

const readingOf = (result: ReturnType<typeof readJepa>) =>
  result.kind === 'reading' ? result.reading : null;

describe('DeepCORO-JEPA', () => {
  test.each(jepaCases.filter(({ name }) => name !== 'nothing imaged').map(({ name }) => name))(
    'the lines the container stored are read, without its flag: %s',
    name => {
      const stored = storedJepa(name).predictions.final_reading;
      const reading = readingOf(readJepa(storedJepa(name)));
      expect(
        reading?.lines.map(({ vessel, label, text, band }) => ({
          vessel,
          label_en: label.en,
          label_fr: label.fr,
          en: text.en,
          fr: text.fr,
          band,
        }))
      ).toEqual(
        stored.lines
          .filter((line: { vessel: string }) => line.vessel !== 'dominance')
          .map((line: { en: string; fr: string }) => ({
            ...line,
            en: withoutFlag(line.en),
            fr: withoutFlag(line.fr),
          }))
      );
      if (stored.physiology?.call === 'abnormal') {
        expect(reading?.physiology?.text).toEqual(stored.physiology.text);
      }
    }
  );

  test('a result stored without the flag reads the same', () => {
    let withFlag = 0;
    for (const { name } of jepaCases) {
      const stored = storedJepa(name);
      const cleaned = JSON.parse(withoutFlag(JSON.stringify(stored)));
      withFlag += Number(JSON.stringify(stored) !== JSON.stringify(cleaned));
      expect(readJepa(cleaned)).toEqual(readJepa(stored));
    }
    expect(withFlag).toBeGreaterThan(5);
  });

  test('the filter of stored texts leaves the words of the reading, or the stored line', () => {
    let cleaned = 0;
    for (const { name } of jepaCases) {
      for (const { en, fr } of storedJepa(name).predictions.final_reading?.lines ?? []) {
        for (const line of [en, fr]) {
          // A bracket with a tag in it too is left as stored.
          const isMixed = /; (?:flagged|signal)/.test(line);
          if (!isMixed) {
            expect(withoutModelFlag(line)).toBe(withoutFlag(line));
            cleaned += Number(withoutFlag(line) !== line);
          }
        }
      }
    }
    expect(cleaned).toBeGreaterThan(10);
  });

  test('a stored line that is not that of its segments is still not read', () => {
    const stored = storedJepa('severe and flagged');
    const line = stored.predictions.final_reading.lines.find(
      (item: { vessel: string }) => item.vessel === 'lad'
    );
    line.en = line.en.replace('~25%', '~20%');
    expect(readJepa(stored)).toEqual({ kind: 'see-report' });
  });

  test('a flagged branch and another that read the same stay apart, as in the stored line', () => {
    const stored = storedJepa('normal');
    const { segments, final_reading } = stored.predictions;
    const same = { display_pct: 40, display_category: 'moderate' };
    Object.assign(segments.D1, same, { display_state: 'possible', significant: true });
    Object.assign(segments.D2, same);
    const line = final_reading.lines.find((item: { vessel: string }) => item.vessel === 'lad');
    Object.assign(line, {
      en: 'D1 mild to moderate ~40% (flagged by the model, to verify), D2 mild to moderate ~40%',
      fr: 'D1 légère à modérée ~40 % (signalée par le modèle, à vérifier), D2 légère à modérée ~40 %',
      band: 'yellow',
    });
    expect(readingOf(readJepa(stored))?.lines[1].text).toEqual({
      en: 'D1 mild to moderate ~40%, D2 mild to moderate ~40%',
      fr: 'D1 légère à modérée ~40 %, D2 légère à modérée ~40 %',
    });
  });
});

// DeepCORO-JEPA 2.2.14 and DeepCoro CLIP generic 1.2.4: the reading of fr8 without its flag words.
describe('rules fr9', () => {
  const named = <T extends { name: string }>(cases: T[]) =>
    cases.filter(({ name }) => name.startsWith('fr9'));

  test('the stored lines of DeepCORO-JEPA have no flag words, and are read as they are', () => {
    const samples = named(jepaCases);
    expect(samples.length).toBe(17);
    for (const { name } of samples) {
      const stored = storedJepa(name).predictions.final_reading;
      expect(stored.rules).toBe('fr9');
      expect(JSON.stringify(stored)).not.toMatch(/to verify|à vérifier/);
      expect(readingOf(readJepa(storedJepa(name)))?.lines.map(({ text }) => text)).toEqual(
        stored.lines.slice(0, 4).map(({ en, fr }: { en: string; fr: string }) => ({ en, fr }))
      );
    }
  });

  test('a flagged branch and another that read the same are named together', () => {
    const stored = storedJepa('fr9, D1 flagged and D2 not, same reading');
    expect(readingOf(readJepa(stored))?.lines[1].text).toEqual({
      en: 'D1, D2 mild to moderate ~40%',
      fr: 'D1, D2 légères à modérées ~40 %',
    });
    // The lines of fr8 would name them apart.
    stored.predictions.final_reading.rules = 'fr8';
    expect(readJepa(stored)).toEqual({ kind: 'see-report' });
  });

  test.each([
    [
      'fr9, OM1 flagged and ramus',
      'OM1, ramus légers à modérés ~40 %',
      'OM1 légère à modérée ~40 % (signalée par le modèle, à vérifier), ramus léger à modéré ~40 %',
    ],
    ['fr9, OM1, OM2 and ramus', 'OM1, OM2, ramus modérés ~60 %', 'OM1, OM2, ramus modérées ~60 %'],
    [
      'fr9, OM1 and ramus, calcified',
      'OM1, ramus légers à modérés ~40 % (calcifiés)',
      'OM1, ramus légères à modérées ~40 % (calcifiées)',
    ],
  ])('branches with the ramus are masculine from fr9 only: %s', (name, line, before) => {
    const stored = storedJepa(name);
    expect(readingOf(readJepa(stored))?.lines[2].text.fr).toBe(line);
    const { final_reading } = stored.predictions;
    final_reading.rules = 'fr8';
    expect(readJepa(stored)).toEqual({ kind: 'see-report' });
    final_reading.lines[2].fr = before;
    if (name.includes('flagged')) {
      final_reading.lines[2].en =
        'OM1 mild to moderate ~40% (flagged by the model, to verify), ramus mild to moderate ~40%';
    }
    expect(readingOf(readJepa(stored))?.lines[2].text.fr).toBe(withoutFlag(before));
  });

  test.each([
    ['Left Main Branch', 0, 'left main: stenosis flagged', 'tronc commun : sténose signalée'],
    ['Branch Vessel', 2, 'ramus: stenosis flagged', 'ramus : sténose signalée'],
    ['OM1 (Obtuse Marginal 1)', 2, 'OM1: stenosis flagged', 'OM1 : sténose signalée'],
  ])('a flagged segment without a %% reads as on the page: %s', (segment, line, en, fr) => {
    for (const rules of ['fr8', 'fr9']) {
      const reading = readingOf(readClipGeneric(storedClip({ [segment]: [3, 's'] }, rules)));
      expect(reading?.lines[line].text).toEqual({ en, fr });
    }
  });

  test('several flagged branches without a % are plural', () => {
    const segments: Record<string, [number, string]> = {
      'D1 Branch': [3, 's'],
      'D2 Branch': [3, 's'],
      'OM1 (Obtuse Marginal 1)': [3, 's'],
      'Branch Vessel': [3, 's'],
    };
    const reading = readingOf(readClipGeneric(storedClip(segments, 'fr9')));
    expect(reading?.lines.slice(1, 3).map(({ text }) => [text.en, text.fr])).toEqual([
      ['D1, D2: stenoses flagged', 'D1, D2 : sténoses signalées'],
      ['OM1, ramus: stenoses flagged', 'OM1, ramus : sténoses signalées'],
    ]);
  });

  test('DeepCoro CLIP generic reads the same under fr8 and fr9', () => {
    const samples = named(clipCases);
    expect(samples.length).toBe(11);
    for (const { segments } of samples) {
      const reading = readClipGeneric(storedClip(segments, 'fr9'));
      expect(reading.kind).toBe('reading');
      expect(reading).toEqual(readClipGeneric(storedClip(segments, 'fr8')));
      expect(JSON.stringify(reading)).not.toMatch(/to verify|à vérifier/);
    }
  });

  test('DeepCoro CLIP generic is not read under rules it never had', () => {
    for (const rules of ['fr3', 'fr7', 'fr10']) {
      expect(readClipGeneric(storedClip({}, rules))).toEqual({ kind: 'not-assessed' });
    }
  });
});

describe('DeepCoro CLIP generic', () => {
  test.each(clipCases)(
    'writes the lines of its page: $name',
    ({ rules, segments, lines, posteriorLv }) => {
      const reading = readingOf(readClipGeneric(storedClip(segments, rules)));
      expect(reading?.lines.map(({ text, band }) => [text.en, text.fr, band])).toEqual(lines);
      // The page is cleaned when it is shown: that leaves these lines as they are.
      expect(lines.map(([en, fr]) => [withoutModelFlag(en), withoutModelFlag(fr)])).toEqual(
        reading?.lines.map(({ text }) => [text.en, text.fr])
      );
      const page = posteriorLv?.map(line =>
        line.toLowerCase().replace(/, which is not on the schema|, absente du schéma|\.$/g, '')
      );
      expect(
        reading?.calls
          ? [reading.calls.en, reading.calls.fr].map(line => line.toLowerCase())
          : undefined
      ).toEqual(page);
    }
  );
});
