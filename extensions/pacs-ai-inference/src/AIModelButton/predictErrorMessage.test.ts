import { predictErrorMessage, runRefusalKey } from './predictErrorMessage';

const t = (key: string) => `translated:${key}`;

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
    expect(predictErrorMessage(undefined, t)).toBe('');
  });
});
