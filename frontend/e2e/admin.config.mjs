import { evidencePaths } from './evidence-paths.mjs'
import { defineConfig } from '@playwright/test'
import { adminSettings } from './admin-environment.mjs'
import { profiles } from './settings.mjs'

const run = adminSettings()

export default defineConfig({
  testDir: '.',
  testMatch: 'admin.stand.mjs',
  fullyParallel: false,
  workers: 1,
  repeatEach: 2,
  retries: 0,
  forbidOnly: true,
  timeout: 35 * 60_000,
  expect: { timeout: 15_000 },
  reporter: [['./admin-reporter.mjs']],
  ...evidencePaths(run.output),
  projects: ['chromium-1280', 'firefox-1280'].map((name) => ({
    name,
    use: profiles[name],
  })),
  use: {
    baseURL: run.site,
    trace: 'off',
    screenshot: 'off',
    video: 'off',
  },
})
