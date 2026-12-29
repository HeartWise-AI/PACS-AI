import { ingestionSettingsEnabled } from './flag';

const config = (value: unknown) => {
  (window as unknown as { config?: unknown }).config = value;
};

afterEach(() => config(undefined));

test.each([
  [undefined, false],
  [{}, false],
  [{ ingestionSettings: {} }, false],
  [{ ingestionSettings: { enabled: false } }, false],
  [{ ingestionSettings: { enabled: 'false' } }, false],
  [{ ingestionSettings: { enabled: true } }, true],
  [{ ingestionSettings: { enabled: 'true' } }, true],
])('ingestion settings with %j: %s', (value, enabled) => {
  config(value);
  expect(ingestionSettingsEnabled()).toBe(enabled);
});

test('the shipped configuration has the switch off', () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const source = require('fs').readFileSync(
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    require('path').resolve(__dirname, '../../../../pacs-ai/config/pacs-ai.js'),
    'utf-8'
  );
  expect(source).toMatch(/\n {2}ingestionSettings: \{ enabled: false \},\n/);
});
