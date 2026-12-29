import { defineConfig } from '@playwright/test';

const chromiumExecutable = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;

export default defineConfig({
  testDir: './e2e',
  // Recorded on its own with playwright.demo.config.js
  testIgnore: ['demo-video.spec.js', 'extension-video.spec.js'],
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  use: {
    headless: true,
    launchOptions: chromiumExecutable ? { executablePath: chromiumExecutable } : {},
  },
});
