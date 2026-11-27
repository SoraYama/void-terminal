import { existsSync } from 'node:fs';
import { defineConfig } from '@playwright/test';

const baseURL = process.env.PLAYWRIGHT_PWA_BASE_URL || 'http://127.0.0.1:3102';
const hostedURL = process.env.PLAYWRIGHT_PWA_HOSTED_BASE_URL || 'http://127.0.0.1:3103';

// Both servers use the same production build on isolated ports (3102/3103) so
// they never collide with the legacy Playwright suite (3100/3101).
const isolatedEnv = {
  ACCOUNT_TRIAL_ENABLED: 'false',
  SUPABASE_URL: '',
  SUPABASE_PUBLISHABLE_KEY: '',
  TRIAL_ALLOWED_EMAILS: '',
  SHARED_MODE_ENABLED: 'false',
  DEEPSEEK_API_KEY: '',
  SESSION_SECRET: '',
  KNOWLEDGE_URL: 'http://127.0.0.1:9',
  KNOWLEDGE_API_TOKEN: '',
  SUPPORT_CONTACT_EMAIL: 'fixture@example.test',
  SUPPORT_KOFI_URL: 'https://ko-fi.com/fixture-only',
  SUPPORT_BSC_ADDRESS: '0x1111111111111111111111111111111111111111',
  SUPPORT_BSC_ASSETS: 'USDT,USDC,BNB',
};

const fallbackChromiumPath = '/opt/ms-playwright/chromium-1255/chrome-linux64/chrome';
const executablePath =
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ||
  (existsSync(fallbackChromiumPath) ? fallbackChromiumPath : undefined);

export default defineConfig({
  // Playwright resolves command cwd from this config directory (apps/web).
  webServer: [
    ...(process.env.PLAYWRIGHT_PWA_BASE_URL
      ? []
      : [
          {
            command: 'npm run start -- --hostname 127.0.0.1 --port 3102',
            url: baseURL,
            env: { ...isolatedEnv, DEPLOYMENT_MODE: 'self-hosted' },
            reuseExistingServer: false,
            timeout: 120_000,
          },
        ]),
    ...(process.env.PLAYWRIGHT_PWA_HOSTED_BASE_URL
      ? []
      : [
          {
            command: 'npm run start -- --hostname 127.0.0.1 --port 3103',
            url: hostedURL,
            env: {
              ...isolatedEnv,
              DEPLOYMENT_MODE: 'hosted',
              SUPPORT_CONTACT_EMAIL:
                process.env.PLAYWRIGHT_WITHOUT_CONTACT === '1'
                  ? ''
                  : isolatedEnv.SUPPORT_CONTACT_EMAIL,
            },
            reuseExistingServer: false,
            timeout: 120_000,
          },
        ]),
  ],
  testDir: './tests/e2e/pwa-duo',
  timeout: 60_000,
  fullyParallel: false,
  workers: 1,
  expect: { timeout: 12_000 },
  reporter: [
    ['list'],
    ['html', { outputFolder: '../../artifacts/playwright-pwa-duo-report', open: 'never' }],
  ],
  outputDir: '../../artifacts/playwright-pwa-duo-results',
  use: {
    baseURL,
    serviceWorkers: 'allow',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    launchOptions: {
      ignoreDefaultArgs: ['--hide-scrollbars'],
      ...(executablePath ? { executablePath } : {}),
    },
  },
  projects: [
    {
      name: 'pwa-duo',
      metadata: {
        suite: 'pwa-duo',
        deploymentMode: 'self-hosted',
        hostedBaseURL: hostedURL,
      },
      use: {
        baseURL,
        viewport: { width: 382, height: 580 },
        hasTouch: true,
        isMobile: true,
        deviceScaleFactor: 3,
        defaultBrowserType: 'chromium',
      },
    },
  ],
});
