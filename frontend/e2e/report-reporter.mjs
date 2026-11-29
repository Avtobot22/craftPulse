import os from 'node:os'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { engines, reportSettings } from './report-environment.mjs'

function attachment(result, name) {
  const data = result.attachments.find((item) => item.name === name)?.body
  return data === undefined ? null : JSON.parse(data.toString())
}

export default class ReportReporter {
  runs = []
  runtimeError = false

  printsToStdio() {
    return true
  }

  onStdOut() {}
  onStdErr() {}

  onError() {
    this.runtimeError = true
  }

  onTestEnd(test, result) {
    this.runs.push({
      browser: test.parent.project().name,
      repetition: test.repeatEachIndex + 1,
      status: result.status,
      fixture: attachment(result, 'verified-fixture'),
      steps: result.steps
        .filter(({ category }) => category === 'test.step')
        .map(({ title, duration, error }) => ({
          title,
          duration_ms: duration,
          status: error || duration < 0 ? 'failed' : 'passed',
        })),
      timing: attachment(result, 'browser-timing'),
    })
    process.stdout.write(this.runs.at(-1).browser + ' ' + result.status + '\n')
  }

  onEnd(result) {
    const settings = reportSettings()
    const comparisons = engines.map((browser) => {
      const pair = this.runs.filter((row) => row.browser === browser)
      const matched =
        pair.length === 2 &&
        new Set(pair.map((row) => row.repetition)).size === 2 &&
        pair.every(
          (row) => row.status === 'passed' && row.timing?.total.count === 100,
        ) &&
        JSON.stringify(pair[0].fixture) === JSON.stringify(pair[1].fixture) &&
        JSON.stringify(pair[0].steps.map(({ title }) => title)) ===
          JSON.stringify(pair[1].steps.map(({ title }) => title))
      return { browser, matched }
    })
    const report = {
      release_sha: settings.sha,
      expected_versions: settings.versions,
      workstation: {
        platform: os.platform(),
        release: os.release(),
        arch: os.arch(),
        cpus: os.availableParallelism(),
        memory_bytes: os.totalmem(),
        node: process.version,
        viewport: [1280, 800],
      },
      status: result.status,
      runtime_error: this.runtimeError,
      runs: this.runs,
      comparisons,
    }
    writeFileSync(
      join(settings.output, 'run.json'),
      JSON.stringify(report, null, 2) + '\n',
      {
        flag: 'wx',
        mode: 0o600,
      },
    )
    const table = ['browser,repetition,operation,samples,p95_ms,max_ms']
    for (const { browser, repetition, timing } of this.runs) {
      if (!timing) continue
      for (const [name, row] of Object.entries({
        ...timing.distribution,
        total: timing.total,
      }))
        table.push(
          [browser, repetition, name, row.count, row.p95_ms, row.max_ms].join(
            ',',
          ),
        )
    }
    writeFileSync(
      join(settings.output, 'timings.csv'),
      table.join('\n') + '\n',
      {
        flag: 'wx',
        mode: 0o600,
      },
    )
    return {
      status:
        comparisons.every(({ matched }) => matched) && !this.runtimeError
          ? result.status
          : 'failed',
    }
  }
}
