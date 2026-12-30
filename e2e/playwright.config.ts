import { defineConfig, devices } from '@playwright/test';
import { BASE_URL, DATABASE_URL, PORT } from './support/stack';

export default defineConfig({
  testDir: './tests',
  fullyParallel: false,
  workers: 3,
  timeout: 45_000,
  expect: { timeout: 10_000 },
  reporter: [['list']],
  use: {
    baseURL: BASE_URL,
    locale: 'es-EC',
    timezoneId: 'America/Guayaquil',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: 'node ../apps/api/dist/main.js',
    url: `${BASE_URL}/api/health`,
    timeout: 30_000,
    reuseExistingServer: false,
    env: {
      NODE_ENV: 'production',
      PORT: String(PORT),
      DATABASE_URL,
      CORS_ORIGINS: BASE_URL,
      APP_BASE_URL: BASE_URL,
      WEB_DIST_DIR: '../apps/web/dist/web/browser',
      JWT_ACCESS_SECRET: 'e2e-e2e-e2e-e2e-e2e-e2e-e2e-e2e-0123456789',
      QR_SIGNING_KEY: 'qr-e2e-qr-e2e-qr-e2e-qr-e2e-qr-e2e-0123456789',
      CRON_SECRET: 'cron-e2e-cron-e2e-cron-e2e-cron-e2e-0123456789',
    },
  },
});
