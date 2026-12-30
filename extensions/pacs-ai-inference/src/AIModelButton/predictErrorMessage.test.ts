import locales from '@pacs-ai/extension-core/src/locales';
import {
  predictErrorMessage,
  runRefusalKey,
  runRefusalWording,
  RUN_REFUSAL_KEYS,
} from './predictErrorMessage';

// Every locale the viewer registers with the sentences of AIModelButton.
const LOCALES = Object.keys(locales).filter(locale => locales[locale].AIModelButton);

const t = (key: string, options?: Record<string, unknown>) =>
  options ? `translated:${key}:${options.stored}/${options.needed}` : `translated:${key}`;

describe('predictErrorMessage', () => {
  it('words a refusal on an exam that is not complete in the user language', () => {
    expect(
      predictErrorMessage(
        {
          errorCode: 'STUDY_STILL_BEING_RETRIEVED',
          message: 'The exam is not complete in the local store yet. Try again in a moment.',
        },
        t
      )
    ).toBe('translated:ViewerStudyStillBeingRetrieved');
  });

  it('words a refusal for want of stored series with its two numbers', () => {
    expect(
      predictErrorMessage(
        {
          errorCode: 'NOT_ENOUGH_SERIES_STORED',
          message: 'The exam is not complete: the model needs 4 wholly stored series.',
          data: { needed: 4, stored: 3 },
        },
        t
      )
    ).toBe('translated:ViewerNotEnoughSeriesStored:3/4');
    // The numbers of a refusal the viewer made itself are in `details`.
    expect(runRefusalWording('NOT_ENOUGH_SERIES_STORED', { needed: 2, stored: 1 })).toEqual({
      key: 'ViewerNotEnoughSeriesStored',
      options: { needed: 2, stored: 1 },
    });
    expect(runRefusalWording('STUDY_STILL_BEING_UPLOADED')).toEqual({
      key: 'ViewerStudyStillBeingUploaded',
    });
    expect(runRefusalWording('toString')).toBeNull();
  });

  it.each([undefined, {}, { needed: 4, stored: 4 }, { needed: 0, stored: 0 }, { needed: '4' }])(
    'says an exam that is not completely stored when the numbers are %p',
    data => {
      expect(
        predictErrorMessage(
          { errorCode: 'NOT_ENOUGH_SERIES_STORED', message: 'Server text', data },
          t
        )
      ).toBe('translated:ViewerStudyNotCompleteLocally');
    }
  );

  it('words a refusal on an exam that is not stored here', () => {
    expect(
      predictErrorMessage(
        { errorCode: 'STUDY_NOT_AVAILABLE_LOCALLY', message: 'The study is not stored locally.' },
        t
      )
    ).toBe('translated:ViewerStudyNotAvailableLocally');
  });

  it.each(['toString', 'constructor', '__proto__', 'hasOwnProperty', ''])(
    'does not take the code %p for a wording key',
    errorCode => {
      expect(runRefusalKey(errorCode)).toBeNull();
      expect(predictErrorMessage({ errorCode, message: 'Server text' }, t)).toBe('Server text');
    }
  );

  it('has no wording key for a code that is not text', () => {
    for (const errorCode of [null, undefined, 409, {}, ['STUDY_STILL_BEING_RETRIEVED']]) {
      expect(runRefusalKey(errorCode)).toBeNull();
    }
  });

  it('keeps the server text of an error without a known code', () => {
    expect(predictErrorMessage({ errorCode: 'OTHER', message: 'Server text' }, t)).toBe(
      'Server text'
    );
  });

  // What the prediction call throws is not always the body of a refusal: no
  // answer at all (a function is thrown), an error page (text), nothing, or a
  // body whose message is not text. The alert shows text, and never nothing.
  it.each([
    ['nothing', undefined],
    ['null', null],
    ['no answer from the server', () => undefined],
    ['an error page', '<html><body>502 Bad Gateway</body></html>'],
    ['a message that is not text', { message: { detail: 'x' } }],
    ['an empty message', { errorCode: 'OTHER', message: '  ' }],
  ])('says a run that could not be started for %s', (_name, error) => {
    expect(predictErrorMessage(error, t)).toBe('translated:ViewerRunFailed');
  });

  it.each(RUN_REFUSAL_KEYS.map(([code, key]) => [code, key]))(
    'words the refusal %s with %s',
    (code, key) => {
      expect(runRefusalKey(code)).toBe(key);
      expect(predictErrorMessage({ errorCode: code, message: 'Server text' }, t)).toBe(
        `translated:${key}`
      );
    }
  );

  it('is checked in every locale the viewer registers with these sentences', () => {
    expect(LOCALES).toEqual(expect.arrayContaining(['en-US', 'fr']));
    expect(LOCALES.length).toBeGreaterThanOrEqual(6);
  });

  it.each(LOCALES)('has every refusal sentence in %s, each true for its cause', locale => {
    const words = locales[locale].AIModelButton as Record<string, string>;
    const sentences = RUN_REFUSAL_KEYS.map(([, key]) => words[key]);
    for (const sentence of sentences) {
      expect(sentence).toEqual(expect.stringMatching(/\S/));
      expect(sentence).not.toMatch(/STUDY_|\{\{/);
    }
    expect(new Set(sentences).size).toBe(sentences.length);
    // An upload has no PACS: its sentence names none.
    expect(words.ViewerStudyStillBeingUploaded).not.toMatch(/PACS(?!-AI)/);
    // An exam that is not completely stored may be an upload, or a series
    // its PACS announces with more images than it has: retrieving it again
    // is not asked for.
    expect(words.ViewerStudyNotCompleteLocally).not.toMatch(
      /retriev|récup|recuper|abruf|rufen Sie|استرج|取回/i
    );
    // The refusal of a model that runs on a partial exam, with its numbers.
    expect(words.ViewerNotEnoughSeriesStored).toContain('{{stored}}');
    expect(words.ViewerNotEnoughSeriesStored).toContain('{{needed}}');
  });

  it('says an upload under way without the word for loading, in Spanish', () => {
    expect(locales.es.AIModelButton.ViewerStudyStillBeingUploaded).toMatch(/subiendo/);
  });
});
