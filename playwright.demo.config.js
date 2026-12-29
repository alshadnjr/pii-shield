import { defineConfig } from '@playwright/test';
import base from './playwright.config.js';

const size = { width: 1280, height: 720 };

/** Records the demo videos: "npm run demo:video" (clinic) and "npm run demo:extension". */
export default defineConfig({
  ...base,
  testIgnore: [],
  testMatch: ['demo-video.spec.js', 'extension-video.spec.js'],
  timeout: 300_000,
  use: {
    ...base.use,
    viewport: size,
    colorScheme: 'light',
    // Sharp stills for slides; the video keeps its own size
    deviceScaleFactor: 2,
    video: { mode: 'on', size },
    launchOptions: { ...base.use?.launchOptions, slowMo: 400 },
  },
});
