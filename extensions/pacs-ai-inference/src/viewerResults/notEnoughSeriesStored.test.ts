import { seriesNeededAndStored } from './viewerResultsRepository';

const LOCALES = ['en-US', 'fr', 'es', 'de', 'ar'];

describe('a run refused for want of stored series', () => {
  test('reads the two numbers of the refusal, and nothing else', () => {
    expect(seriesNeededAndStored({ needed: 4, stored: 3 })).toEqual({ needed: 4, stored: 3 });
    expect(seriesNeededAndStored({ needed: 4, stored: 0 })).toEqual({ needed: 4, stored: 0 });
    for (const details of [
      null,
      undefined,
      {},
      { needed: 4 },
      { needed: '4', stored: 3 },
      { needed: 4.5, stored: 3 },
      { needed: 4, stored: -1 },
      // Numbers that contradict the refusal are not shown.
      { needed: 4, stored: 4 },
      { needed: 4, stored: 5 },
      { needed: 0, stored: 0 },
      { needed: 1e25, stored: 3 },
    ]) {
      expect(seriesNeededAndStored(details)).toBeNull();
    }
  });

  test.each(LOCALES)('is worded with both numbers in %s', locale => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const words = require(`@pacs-ai/extension-core/src/locales/${locale}/AIModelButton.json`);
    const sentence: string = words.ViewerNotEnoughSeriesStored;
    expect(sentence).toContain('{{needed}}');
    expect(sentence).toContain('{{stored}}');
    expect(sentence).not.toMatch(/NOT_ENOUGH|STUDY_/);
    // No verb that agrees with a number: "1 are stored", "1 sont reçues", "1 sind gespeichert".
    expect(sentence).not.toMatch(/\{\{stored\}\} (are|sont|sind)\b|hay \{\{stored\}\}/);
    expect(sentence).toMatch(/[:：] ?\{\{stored\}\}/);
  });

  test.each(LOCALES)('the other sentences of a partial exam exist in %s', locale => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const button = require(`@pacs-ai/extension-core/src/locales/${locale}/AIModelButton.json`);
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const list = require(`@pacs-ai/extension-core/src/locales/${locale}/StudyList.json`);
    // What is said when the refusal carries no usable numbers.
    expect(button.ViewerStudyNotCompleteLocally).toEqual(expect.stringMatching(/\S/));
    expect(button.ViewerStudyNotCompleteLocally).not.toMatch(/STUDY_|\{\{/);
    expect(list.ProcessingPartialExam).toContain('{{stored}}');
    expect(list.ProcessingPartialExam).toContain('{{total}}');
  });
});
