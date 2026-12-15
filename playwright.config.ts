import { defineConfig, devices } from '@playwright/test';
export default defineConfig({
  testDir:'tests',
  use:{baseURL:'https://pochim.test',launchOptions:{executablePath:process.env.PLAYWRIGHT_CHROMIUM_PATH}},
  projects:[{name:'desktop',use:{...devices['Desktop Chrome']}},{name:'mobile',use:{...devices['Pixel 7']}}],
});
