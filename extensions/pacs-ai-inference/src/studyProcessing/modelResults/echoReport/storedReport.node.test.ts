/** @jest-environment node */
import { buildPanEchoReport } from '../PanEchoResult';
import { parsePanEchoResultPayload } from '../panEchoContract';
import { rewordsEarlierResults } from './storedReport';
import stored from './__fixtures__/storedReports.json';

test('the report is built without a window', () => {
  expect(typeof window).toBe('undefined');
  expect(rewordsEarlierResults()).toBe(false);
  const payload = parsePanEchoResultPayload(stored['PanEcho 1.3.0: normal, no measurement'])!;
  expect(buildPanEchoReport(payload).noAbnormalityText?.en).toBe(
    'No significant abnormality detected (measured + AI)'
  );
});
