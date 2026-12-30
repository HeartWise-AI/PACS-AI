import { defineConfig, devices } from '@playwright/test';

/** Browser checks on a built viewer with the invented API of server.mjs. Run with run.sh. */
export default defineConfig({
  testDir: __dirname,
  // Not *.spec.ts: the other suites under tests/ must not pick these up.
  testMatch: '*.mock.ts',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  workers: 3,
  timeout: 55_000,
  outputDir: `${process.env.OUT ?? '.'}/playwright`,
  reporter: [['list']],
  use: {
    ...devices['Desktop Chrome'],
    baseURL: 'http://localhost:4173',
    actionTimeout: 10_000,
    // Scrollbars take their room, as on a hospital PC.
    launchOptions: { ignoreDefaultArgs: ['--hide-scrollbars'] },
  },
});
