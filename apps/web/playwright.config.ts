import { defineConfig, devices } from '@playwright/test';

// Set PW_CHROME_PATH to use an installed Chrome instead of Playwright's bundled Chromium.
const executablePath = process.env.PW_CHROME_PATH;
const launchOptions = executablePath ? { executablePath } : {};

export default defineConfig({
  testDir: './e2e',
  outputDir: './test-results',
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : 'list',
  use: { baseURL: 'http://localhost:4173', trace: 'retain-on-failure', serviceWorkers: 'allow' },
  webServer: {
    command: 'pnpm preview',
    url: 'http://localhost:4173',
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
  projects: [
    {
      name: 'desktop',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 }, launchOptions },
    },
    {
      name: 'tablet',
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 820, height: 1180 },
        hasTouch: true,
        launchOptions,
      },
    },
    {
      name: 'phone',
      use: { ...devices['Pixel 7'], launchOptions },
    },
    // Supported browsers beyond Chrome (M8 exit: offline, recovery and migration on supported
    // browsers): Safari's engine on an iPhone and Firefox, for the tests tagged @browsers. Only
    // when PW_BROWSERS is set (CI's browsers job installs them).
    ...(process.env.PW_BROWSERS
      ? [
          { name: 'webkit', use: { ...devices['iPhone 13'] }, grep: /@browsers/ },
          { name: 'firefox', use: { ...devices['Desktop Firefox'] }, grep: /@browsers/ },
        ]
      : []),
  ],
});
