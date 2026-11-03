import { defineConfig, devices } from '@playwright/test';

/**
 * Testy e2e na działającym lokalnym stacku (web :5200, API :5201, `docker compose up`). Uruchomienie: `pnpm test:e2e` z roota repo.
 * Logowanie: zmienne E2E_EMAIL i E2E_PASSWORD albo JWT_SECRET z E2E_USER_ID (token podpisywany w teście, jak w `e2e/helpers.ts`).
 */
export default defineConfig({
  testDir: '.',
  timeout: 60_000,
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: process.env.E2E_WEB_URL ?? 'http://localhost:5200',
    locale: 'pl-PL',
    trace: 'retain-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
});
