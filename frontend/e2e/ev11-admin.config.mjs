import { readdirSync } from 'node:fs'
import { defineConfig } from '@playwright/test'
import { adminSettings } from './admin-environment.mjs'
import { steps } from './ev11-admin-steps.mjs'
import { profiles } from './settings.mjs'

const run = adminSettings()
if (readdirSync(run.output).length)
  throw new Error('Use a fresh ADMIN_E2E_EVIDENCE_DIR')

export default defineConfig({
  testDir: '.',
  testMatch: 'ev11-admin.stand.mjs',
  workers: 1,
  retries: 0,
  forbidOnly: true,
  timeout: 55 * 60_000,
  expect: { timeout: 15_000 },
  reporter: [
    [
      './admin-reporter.mjs',
      {
        check: 'EV-11-admin',
        steps: Object.values(steps),
        profiles: Object.keys(profiles),
        repeat: 1,
      },
    ],
  ],
  outputDir: run.output + '/playwright',
  projects: Object.entries(profiles).map(([name, use]) => ({ name, use })),
  use: { baseURL: run.site, trace: 'off', screenshot: 'off', video: 'off' },
})
