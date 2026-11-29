import { readdirSync } from 'node:fs'
import { defineConfig } from '@playwright/test'
import { engines, reportSettings } from './report-environment.mjs'
import { profiles } from './settings.mjs'

const run = reportSettings()
if (readdirSync(run.output).length)
  throw new Error('Use a fresh REPORT_E2E_EVIDENCE_DIR')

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
  outputDir: run.output + '/playwright',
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
