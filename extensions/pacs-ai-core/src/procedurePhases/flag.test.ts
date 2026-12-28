import { procedurePhaseModels, procedurePhasesEnabled } from './flag';

const config = (value: unknown) => {
  (window as unknown as { config?: unknown }).config = value;
};

afterEach(() => config(undefined));

test.each([
  [undefined, false],
  [{}, false],
  [{ phases: {} }, false],
  [{ phases: { enabled: false } }, false],
  [{ phases: { enabled: 'false' } }, false],
  [{ phases: { enabled: true } }, true],
  [{ phases: { enabled: 'true' } }, true],
])('procedure phases with %j: %s', (value, enabled) => {
  config(value);
  expect(procedurePhasesEnabled()).toBe(enabled);
});

test('the shipped configuration has the switch off', () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const source = require('fs').readFileSync(
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    require('path').resolve(__dirname, '../../../../pacs-ai/config/pacs-ai.js'),
    'utf-8'
  );
  expect(source).toMatch(/\n {2}phases: \{ enabled: false, models: \['DeepCORO-JEPA'\] \},\n/);
});

test.each([
  [undefined, ['DeepCORO-JEPA']],
  [{ phases: { enabled: true } }, ['DeepCORO-JEPA']],
  [{ phases: { models: 'DeepCORO-JEPA' } }, ['DeepCORO-JEPA']],
  [{ phases: { models: [] } }, []],
  [{ phases: { models: ['Model-A', '', 3, 'Model-B'] } }, ['Model-A', 'Model-B']],
])('models known to have phases with %j: %j', (value, models) => {
  config(value);
  expect(procedurePhaseModels()).toEqual(models);
});
