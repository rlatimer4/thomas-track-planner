import { defineConfig } from '@playwright/test';
const baseURL = 'http://127.0.0.1:1421';
export default defineConfig({
  testDir: './e2e',
  use: { baseURL, launchOptions: { args: ['--enable-unsafe-swiftshader'], executablePath: process.env.CHROMIUM_PATH } },
  projects: [
    { name: 'desktop', use: { viewport: { width: 1280, height: 800 } } },
    { name: 'phone', use: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } },
  ],
  webServer: { command: 'npm run preview -- --strictPort --host 127.0.0.1 --port 1421', url: baseURL },
});
