import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  reporter: 'list',
  use: { baseURL: 'http://localhost:4173', serviceWorkers: 'block' },
  webServer: {
    command: 'npm run build && node scripts/serve.mjs',
    url: 'http://localhost:4173/compas/',
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
  projects: [
    { name: 'desktop', testIgnore: /sync\.spec/, use: { ...devices['Desktop Chrome'] } },
    { name: 'mobile', testIgnore: /sync\.spec/, use: { ...devices['Pixel 7'] } },
    // audio/animation clock sync is measured on its own, after everything else, one project at a time
    {
      name: 'sync-desktop',
      testMatch: /sync\.spec/,
      dependencies: ['desktop', 'mobile'],
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'sync-mobile',
      testMatch: /sync\.spec/,
      dependencies: ['sync-desktop'],
      use: { ...devices['Pixel 7'] },
    },
  ],
});
