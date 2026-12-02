import { existsSync } from 'node:fs';
import { defineConfig, devices } from '@playwright/test';
import { E2E } from './tests/e2e/env';

// Use a preinstalled Chromium when one is provided (CI containers); otherwise Playwright's own.
const executablePath = process.env.CHROMIUM_PATH ?? (existsSync('/opt/pw-browsers/chromium') ? '/opt/pw-browsers/chromium' : undefined);

const desktop = { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } };

export default defineConfig({
  testDir: 'tests/e2e',
  fullyParallel: false,
  workers: 1,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [['list']],
  globalSetup: './tests/e2e/global-setup.ts',
  use: { baseURL: E2E.origin, storageState: E2E.stateFile, trace: 'off', reducedMotion: 'reduce', launchOptions: { executablePath } },
  webServer: {
    command: 'npm run build && tsx scripts/e2e-server.ts',
    url: `${E2E.origin}/api/health`,
    timeout: 120_000,
    reuseExistingServer: false,
    stdout: 'pipe',
  },
  projects: [
    { name: 'e2e', testMatch: /.*\.spec\.ts/, testIgnore: /screens\.spec\.ts/, use: desktop },
    { name: 'screens', testMatch: /screens\.spec\.ts/, use: desktop },
  ],
});
