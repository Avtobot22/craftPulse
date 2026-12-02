import { evidencePaths } from './evidence-paths.mjs'
import { defineConfig } from '@playwright/test'
import { settings, profiles } from './settings.mjs'

const run = settings()
const use = profiles[run.profile]

export default defineConfig({
  testDir: '.',
  testMatch: 'ac01.stand.mjs',
  // Each profile starts from the pre-bootstrap snapshot and mutates that installation.
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: true,
  timeout: 120_000,
  expect: { timeout: 15_000 },
  reporter: [['./reporter.mjs']],
  ...evidencePaths(run.output),
  projects: [{ name: run.profile, use }],
  use: {
    baseURL: run.site,
    actionTimeout: 15_000,
    navigationTimeout: 20_000,
    trace: 'off',
    screenshot: 'off',
    video: 'off',
  },
})
