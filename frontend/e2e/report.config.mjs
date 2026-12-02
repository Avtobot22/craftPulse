import { evidencePaths } from './evidence-paths.mjs'
import { defineConfig } from '@playwright/test'
import { engines, reportSettings } from './report-environment.mjs'
import { profiles } from './settings.mjs'

const run = reportSettings()

export default defineConfig({
  testDir: '.',
  testMatch: 'report.stand.mjs',
  fullyParallel: false,
  workers: 1,
  repeatEach: 2,
  retries: 0,
  forbidOnly: true,
  timeout: 50 * 60_000,
  expect: { timeout: 15_000 },
  reporter: [['./report-reporter.mjs']],
  ...evidencePaths(run.output),
  projects: engines.map((engine) => ({
    name: engine,
    use: profiles[engine + '-1280'],
  })),
  use: {
    baseURL: run.site,
    actionTimeout: 15_000,
    navigationTimeout: 20_000,
    timezoneId: 'UTC',
    trace: 'off',
    screenshot: 'off',
    video: 'off',
  },
})
