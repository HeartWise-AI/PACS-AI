import { readClipGeneric, readJepa } from './coronaryReading';
import { clipCases, jepaCases, storedClip, storedJepa } from './coronaryReadingFixtures';

const readingOf = (result: ReturnType<typeof readJepa>) =>
  result.kind === 'reading' ? result.reading : null;

describe('DeepCORO-JEPA', () => {
  test.each(jepaCases.filter(({ name }) => name !== 'nothing imaged').map(({ name }) => name))(
    'the lines the container stored are read word for word: %s',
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
      ).toEqual(stored.lines.filter((line: { vessel: string }) => line.vessel !== 'dominance'));
      if (stored.physiology?.call === 'abnormal') {
        expect(reading?.physiology?.text).toEqual(stored.physiology.text);
      }
    }
  );
});

describe('DeepCoro CLIP generic', () => {
  test.each(clipCases)(
    'writes the lines of its page: $name',
    ({ segments, lines, posteriorLv }) => {
      const reading = readingOf(readClipGeneric(storedClip(segments)));
      expect(reading?.lines.map(({ text, band }) => [text.en, text.fr, band])).toEqual(lines);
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
