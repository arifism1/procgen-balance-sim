import { defineConfig, devices } from '@playwright/test';

// Smoke test against the production build (run `npm run build` first).
export default defineConfig({
  testDir: 'e2e',
  timeout: 30_000,
  reporter: 'list',
  use: { baseURL: 'http://127.0.0.1:5204', ...devices['Desktop Chrome'] },
  webServer: {
    command: 'npx vite preview --port 5204 --strictPort --host 127.0.0.1',
    url: 'http://127.0.0.1:5204',
    reuseExistingServer: false,
    timeout: 60_000,
  },
});
