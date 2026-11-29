import { defineConfig } from '@playwright/test'
import { ac11Settings } from './ac11-environment.mjs'
import { profiles } from './settings.mjs'

const run = ac11Settings()
export default defineConfig({
  testDir: '.',
  testMatch: 'ac11.stand.mjs',
  workers: 1,
  repeatEach: 2,
  retries: 0,
  forbidOnly: true,
  timeout: 250_000,
  expect: { timeout: 12_000 },
  outputDir: run.output + '/playwright',
  reporter: [['./ac11-reporter.mjs']],
  projects: ['chromium-1280', 'firefox-1280'].map((name) => ({
    name,
    use: profiles[name],
  })),
  use: {
    baseURL: run.site,
    storageState: run.storageState,
    ignoreHTTPSErrors: true, // The acceptance server is bound to loopback.
    actionTimeout: 12_000,
    navigationTimeout: 15_000,
    timezoneId: 'UTC',
    trace: 'off',
    screenshot: 'off',
    video: 'off',
  },
})
