import { createHash } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { platform, release, version } from 'node:os'
import { join } from 'node:path'
import { adminSettings, adminSteps } from './admin-environment.mjs'
import { profiles as browserProfiles } from './settings.mjs'

const defaultProfiles = ['chromium-1280', 'firefox-1280']

export default class AdminReporter {
  run = adminSettings()
  records = new Map()
  runtimeError = false

  constructor({
    check = 'MVP-13-T10',
    steps = Object.values(adminSteps),
    profiles = defaultProfiles,
    repeat = 2,
  } = {}) {
    this.check = check
    this.steps = steps
    this.profiles = profiles
    this.repeat = repeat
  }

  onBegin(_config, suite) {
    for (const test of suite.allTests()) {
      const project = test.parent.project()
      this.records.set(test.id, {
        profile: project.name,
        viewport: project.use.viewport,
        repetition: test.repeatEachIndex + 1,
        status: 'not-run',
        browser_version: null,
        reconcile_outcome: null,
        scenarios: this.steps.map((scenario) => ({
          scenario,
          status: 'not-run',
        })),
      })
    }
  }

  onStepEnd(test, _result, step) {
    if (step.category !== 'test.step') return
    const scenario = this.records
      .get(test.id)
      .scenarios.find((entry) => entry.scenario === step.title)
    if (!scenario) return
    scenario.status = step.error || step.duration < 0 ? 'failed' : 'passed'
    scenario.duration_ms = step.duration
    scenario.started_at = step.startTime.toISOString()
  }

  onTestEnd(test, result) {
    const record = this.records.get(test.id)
    record.status = result.status
    const expected = this.run.versions[record.profile.split('-')[0]]
    const version = result.attachments
      .find(({ name }) => name === 'verified-browser')
      ?.body?.toString()
    if (version === expected) record.browser_version = expected
    const outcome = result.attachments
      .find(({ name }) => name === 'reconcile-outcome')
      ?.body?.toString()
    if (outcome === 'complete' || outcome === 'incomplete')
      record.reconcile_outcome = outcome
  }

  onError() {
    this.runtimeError = true
  }

  // Suppress fallback reporting of request, locator and assertion values.
  printsToStdio() {
    return true
  }

  onStdOut() {}
  onStdErr() {}

  write(file, value) {
    const data = JSON.stringify(value, null, 2) + '\n'
    for (const name of [
      'ADMIN_E2E_JIRA_TOKEN',
      'ADMIN_E2E_JIRA_REPLACEMENT_TOKEN',
    ]) {
      const secret = process.env[name]
      if (secret && data.includes(JSON.stringify(secret).slice(1, -1))) {
        throw new Error('Protected value in evidence')
      }
    }
    writeFileSync(join(this.run.output, file), data, {
      flag: 'wx',
      mode: 0o600,
    })
    return { file, sha256: createHash('sha256').update(data).digest('hex') }
  }

  onEnd(result) {
    try {
      const runs = [...this.records.values()]
      for (const row of runs) {
        const failures = row.scenarios.filter(
          ({ status }) => status === 'failed',
        )
        if (failures.length) {
          row.trace = this.write(
            `trace-${row.profile}-${row.repetition}.json`,
            failures,
          )
        }
      }
      const comparable = (row) =>
        JSON.stringify([
          row.reconcile_outcome,
          row.scenarios.map(({ scenario, status }) => [scenario, status]),
        ])
      const comparisons = this.profiles.map((profile) => {
        const rows = runs.filter((row) => row.profile === profile)
        const viewport = browserProfiles[profile].viewport
        const matched =
          rows.length === this.repeat &&
          new Set(rows.map(({ repetition }) => repetition)).size ===
            this.repeat &&
          rows.every(
            (row) =>
              row.status === 'passed' &&
              row.viewport?.width === viewport.width &&
              row.viewport.height === viewport.height &&
              row.browser_version &&
              (this.repeat === 1 || row.reconcile_outcome) &&
              row.scenarios.every(({ status }) => status === 'passed'),
          ) &&
          rows.every((row) => comparable(row) === comparable(rows[0]))
        return { profile, matched }
      })
      const passed =
        !this.runtimeError &&
        result.status === 'passed' &&
        runs.length === this.profiles.length * this.repeat &&
        comparisons.every(({ matched }) => matched) &&
        runs.every((row) => comparable(row) === comparable(runs[0]))
      const record = this.write('run.json', {
        check: this.check,
        os: { platform: platform(), release: release(), version: version() },
        outcome: passed ? 'passed' : 'failed',
        commit_sha: this.run.sha,
        playwright_version: '1.65.0',
        runs,
        comparisons,
      })
      process.stdout.write(
        `${this.check} ${passed ? 'passed' : 'failed'} run.json SHA-256 ${record.sha256}\n`,
      )
      return { status: passed ? 'passed' : 'failed' }
    } catch {
      process.stderr.write(`Could not write ${this.check} evidence\n`)
      return { status: 'failed' }
    }
  }
}
