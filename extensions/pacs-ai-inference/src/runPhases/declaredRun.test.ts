import { declaredRunOf } from './declaredRun';
import type { ViewerModelResult } from '../viewerResults/types';

const setSwitch = (enabled: boolean) => {
  (window as unknown as { config?: Record<string, unknown> }).config = { phases: { enabled } };
};

// As api-pacs lists a declared post-PCI run: its job, the run it names, no execution.
const declared = {
  studyInstanceUID: '1.2.3',
  modelName: 'DeepCORO-JEPA',
  runId: null,
  executionId: null,
  phaseRunId: 'run-9',
  studyServiceJobId: 'job-post',
  runPhase: 'post_pci',
  phasePlan: { phase: 'post_pci', declared: true },
  dispatchSeriesInstanceUIDs: ['1.2.3.10', '1.2.3.11'],
} as unknown as ViewerModelResult;

describe('declaredRunOf', () => {
  afterEach(() => setSwitch(false));

  test('a declared run is started again with its series and its phase, without an execution id', () => {
    setSwitch(true);
    expect(declaredRunOf(declared)).toEqual({
      seriesInstanceUIDs: ['1.2.3.10', '1.2.3.11'],
      runPhase: 'post_pci',
    });
  });

  test.each([
    ['the switch off', true, declared],
    ['a run that was not declared', false, { ...declared, phasePlan: { phase: 'post_pci' } }],
    ['series that are not known', false, { ...declared, dispatchSeriesInstanceUIDs: null }],
  ])('%s: a run on the whole exam', (_name, off, result) => {
    setSwitch(!off);
    expect(declaredRunOf(result as ViewerModelResult)).toBeNull();
  });
});
