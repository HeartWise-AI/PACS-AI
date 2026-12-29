import locales from '@pacs-ai/extension-core/src/locales';
import { seriesNeededAndStored } from './viewerResultsRepository';

// Every registered locale that has the sentences: a new one is checked without a change here.
const registered = locales as Record<string, Record<string, Record<string, string>>>;
const LOCALES = Object.keys(registered).filter(locale => 'AIModelButton' in registered[locale]);
const WITH_STUDY_LIST = LOCALES.filter(locale => 'StudyList' in registered[locale]);

describe('a run refused for want of stored series', () => {
  test('is checked in the six locales of the viewer', () => {
    expect(LOCALES).toEqual(expect.arrayContaining(['en-US', 'fr', 'es', 'de', 'ar', 'zh']));
  });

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
    const sentence: string = registered[locale].AIModelButton.ViewerNotEnoughSeriesStored;
    expect(sentence).toContain('{{needed}}');
    expect(sentence).toContain('{{stored}}');
    expect(sentence).not.toMatch(/NOT_ENOUGH|STUDY_/);
    // No verb that agrees with a number: "1 are stored", "1 sont reçues", "1 sind gespeichert".
    expect(sentence).not.toMatch(/\{\{stored\}\} (are|sont|sind)\b|hay \{\{stored\}\}/);
    expect(sentence).toMatch(/[:：] ?\{\{stored\}\}/);
  });

  test.each(LOCALES)('the sentence without numbers exists in %s', locale => {
    // What is said when the refusal carries no usable numbers.
    const button = registered[locale].AIModelButton;
    expect(button.ViewerStudyNotCompleteLocally).toEqual(expect.stringMatching(/\S/));
    expect(button.ViewerStudyNotCompleteLocally).not.toMatch(/STUDY_|\{\{/);
  });

  test.each(WITH_STUDY_LIST)('the old mark of a partial exam is gone from %s', locale => {
    // Replaced by the provisional wording, said from the exam coverage.
    expect(registered[locale].StudyList).not.toHaveProperty('ProcessingPartialExam');
  });
});
