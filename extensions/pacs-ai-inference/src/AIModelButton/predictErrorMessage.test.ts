import { predictErrorMessage } from './predictErrorMessage';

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

  it('keeps the server text of an error without a known code', () => {
    expect(predictErrorMessage({ errorCode: 'OTHER', message: 'Server text' }, t)).toBe(
      'Server text'
    );
    expect(predictErrorMessage(undefined, t)).toBe('');
  });
});
