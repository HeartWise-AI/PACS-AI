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

describe('DeepCoro CLIP generic', () => {
  test.each(clipCases)(
    'writes the lines of its page: $name',
    ({ segments, lines, posteriorLv }) => {
      const reading = readingOf(readClipGeneric(storedClip(segments)));
      expect(reading?.lines.map(({ text, band }) => [text.en, text.fr, band])).toEqual(
        lines.map(([en, fr, band]) => [withoutFlag(en), withoutFlag(fr), band])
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
