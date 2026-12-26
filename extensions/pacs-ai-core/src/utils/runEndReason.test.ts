import english from '../locales/en-US/AiPredictions.json';
import french from '../locales/fr/AiPredictions.json';
import { skipReasonKey } from './runEndReason';

test.each([
  'NO_USABLE_DICOM',
  'UNSUPPORTED_MODALITY',
  'REQUIRED_SERIES_MISSING',
  'MODEL_NOT_APPLICABLE',
  'PREREQUISITE_NOT_MET',
  'MODEL_DISABLED',
  'EXPIRED_NEVER_RAN',
  'INPUT_QC_FAILED',
])('the text of the skip code %s is in both languages', code => {
  for (const model of ['PanEcho', 'DeepCORO-JEPA']) {
    const key = skipReasonKey(code, model)!;
    expect(english[key]).toBeTruthy();
    expect(french[key]).toBeTruthy();
    expect(french[key]).not.toBe(english[key]);
    expect(skipReasonKey(` ${code.toLowerCase()} `, model)).toBe(key);
  }
});

test('an unknown code has no text', () => {
  expect([null, undefined, '', 'FUTURE_REASON'].map(code => skipReasonKey(code))).toEqual([
    null,
    null,
    null,
    null,
  ]);
});
