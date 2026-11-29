import { readdirSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { ac11Settings } from './ac11-environment.mjs'
import { cases, recoveryConfig } from './ac11.scenarios.mjs'

const profiles = ['chromium-1280', 'firefox-1280']

export default class Ac11Reporter {
  run = ac11Settings()
  rows = new Map()

  constructor() {
    if (readdirSync(this.run.output).length)
      throw new Error('Use a fresh AC11_EVIDENCE_DIR')
  }

  onBegin(_config, suite) {
    for (const test of suite.allTests()) {
      this.rows.set(test.id, {
        scenario: test.title,
        profile: test.parent.project().name,
        repetition: test.repeatEachIndex + 1,
        status: 'not-run',
      })
    }
  }

  onTestEnd(test, result) {
    const row = this.rows.get(test.id)
    const attachment = (name) =>
      result.attachments.find((a) => a.name === name)?.body
    const read = (name) => JSON.parse(attachment(name)?.toString() ?? 'null')
    Object.assign(row, {
      status: result.status,
      browser_version: attachment('browser-version')?.toString() ?? null,
      duration_ms: result.duration,
      requests: read('requests'),
      diagnostic_sequence: read('diagnostic-sequence'),
      screenshots: result.attachments
        .filter(
          ({ name, path }) => path && /^UI-\d+(?:-recovered)?$/.test(name),
        )
        .map(({ name, path }) => ({
          screen: name,
          file: relative(this.run.output, path),
        })),
    })
    process.stdout.write(
      `${row.profile} #${row.repetition} ${row.scenario} ${row.status}\n`,
    )
  }

  // The evidence contains only the synthetic scenarios and a select list of log fields.
  printsToStdio() {
    return true
  }

  onEnd(result) {
    const rows = [...this.rows.values()]
    const comparisons = profiles.flatMap((profile) =>
      Object.keys(cases).map((scenario) => {
        const runs = rows.filter(
          (row) => row.profile === profile && row.scenario === scenario,
        )
        const [first, second] = runs
        const matched =
          runs.length === 2 &&
          first.repetition !== second.repetition &&
          runs.every(
            ({ status, diagnostic_sequence, browser_version }) =>
              status === 'passed' &&
              diagnostic_sequence?.length &&
              browser_version,
          ) &&
          first.browser_version === second.browser_version &&
          JSON.stringify(first.diagnostic_sequence) ===
            JSON.stringify(second.diagnostic_sequence)
        return { profile, scenario, matched }
      }),
    )
    const passed =
      result.status === 'passed' && comparisons.every(({ matched }) => matched)
    writeFileSync(
      join(this.run.output, 'run.json'),
      JSON.stringify(
        {
          check: 'AC-11',
          outcome: passed ? 'passed' : 'failed',
          started_at: result.startTime.toISOString(),
          commit_sha: this.run.sha,
          playwright_version: '1.65.0',
          scenarios: rows.map((row) => ({
            ...row,
            config: cases[row.scenario].config,
            ...(cases[row.scenario].recover
              ? { recovery: recoveryConfig }
              : {}),
          })),
          comparisons,
        },
        null,
        2,
      ) + '\n',
      { flag: 'wx', mode: 0o600 },
    )
    process.stdout.write(`AC-11 ${passed ? 'passed' : 'failed'} - run.json\n`)
    if (!passed) return { status: 'failed' }
  }
}
