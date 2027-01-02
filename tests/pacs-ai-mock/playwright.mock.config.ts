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
  // Each check of the page on today's list, and on the one with main results (studyListV2).
  projects: [
    { name: 'today', testIgnore: '*V2.mock.ts' },
    {
      name: 'v2',
      use: {
        storageState: {
          origins: [],
          cookies: [
            {
              name: 'mock-v2',
              value: '1',
              domain: 'localhost',
              path: '/',
              expires: -1,
              httpOnly: false,
              secure: false,
              sameSite: 'Lax',
            },
          ],
        },
      },
    },
  ],
  use: {
    ...devices['Desktop Chrome'],
    baseURL: 'http://localhost:4173',
    actionTimeout: 10_000,
    // Scrollbars take their room, as on a hospital PC.
    launchOptions: { ignoreDefaultArgs: ['--hide-scrollbars'] },
  },
});
