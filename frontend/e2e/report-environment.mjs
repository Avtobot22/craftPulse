import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, realpathSync } from 'node:fs'
import { isAbsolute, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const root = realpathSync(fileURLToPath(new URL('../../', import.meta.url)))
const execute = promisify(execFile)
export const engines = ['chromium', 'firefox']
export const metrics = ['T04', 'T05', 'T12', 'T08.p50', 'T14', 'T10', 'T23']

function required(name) {
  const value = process.env['REPORT_E2E_' + name]
  if (!value) throw new Error('Set REPORT_E2E_' + name)
  return value
}

function external(name) {
  const path = required(name)
  if (
    !isAbsolute(path) ||
    !relative(root, realpathSync(path)).startsWith('../')
  )
    throw new Error('Keep REPORT_E2E_' + name + ' outside the checkout')
  return realpathSync(path)
}

export function reportSettings() {
  const site = new URL(required('SITE'))
  if (site.protocol !== 'https:' || site.href !== site.origin + '/')
    throw new Error('Use the HTTPS origin of the dedicated stand')
  const sha = required('RELEASE_SHA')
  if (!/^[a-f0-9]{40}$/.test(sha)) throw new Error('Invalid release SHA')
  const versions = Object.fromEntries(
    engines.map((engine) => [
      engine,
      required(engine.toUpperCase() + '_VERSION'),
    ]),
  )
  if (
    Object.values(versions).some(
      (version) => !/^\d+(\.\d+){1,3}$/.test(version),
    )
  )
    throw new Error('Use full browser versions')
  if (process.env.PWDEBUG || process.env.DEBUG)
    throw new Error('Turn off debug logging for authenticated acceptance')
  return { site: site.origin, sha, versions, output: external('EVIDENCE_DIR') }
}

export function readJSON(file) {
  return JSON.parse(readFileSync(file, 'utf8'))
}

export function reportFixture() {
  const scenario = readJSON(external('SCENARIO'))
  const manifest = readJSON(external('MANIFEST'))
  const bindings = readJSON(external('BINDINGS'))
  const settings = readJSON(external('SETTINGS'))
  const organization = bindings.organizations[settings.organization_id]
  const full = readFileSync(external('EXPECTED'))
  const byProject = readFileSync(external('EXPECTED_PROJECT'))
  const sources = [full, byProject].map((file) => JSON.parse(file))
  const records = scenario.points.map(({ id, oracle }) => {
    const source = oracle === 'project' ? sources[1] : sources[0]
    const matches = source.records.filter((record) => record.id === id)
    if (matches.length !== 1)
      throw new Error('Missing or ambiguous expected point')
    const point = matches[0]
    const sideMetric = { T10: 'T10.missing', T23: 'T23.immature' }[
      point.metric_id
    ]
    const sideId = point.id.replace(
      '/' + point.metric_id + '/',
      '/' + sideMetric + '/',
    )
    const side = sideMetric && source.records.find(({ id }) => id === sideId)
    return { ...point, sideCount: side?.value ?? 0 }
  })
  if (
    metrics.some((id) =>
      ['week', 'month'].some(
        (step) =>
          !records.some(
            (record) =>
              record.metric_id === id &&
              record.step === step &&
              record.cohort.length > 0,
          ),
      ),
    ) ||
    !records.some(({ filters }) => filters.type?.length) ||
    !records.some(
      ({ metric_id, filters }) =>
        metric_id === 'T08.p50' && filters.size?.includes('unknown'),
    ) ||
    records.some(
      ({ metric_id, filters }) =>
        metric_id === 'T08.p50' && filters.size?.length !== 1,
    ) ||
    !records.some(
      ({ metric_id, sideCount }) => metric_id === 'T10' && sideCount > 0,
    ) ||
    !records.some(
      ({ metric_id, sideCount }) => metric_id === 'T23' && sideCount > 0,
    ) ||
    !scenario.points.some(({ oracle }) => oracle === 'project')
  )
    throw new Error(
      'Select both scales, all metrics, type, single-project and unknown-size points, missing targets and immature follow-up',
    )
  const taskIds = Object.fromEntries(
    Object.entries(bindings.objects).map(([uuid, id]) => [id, uuid]),
  )
  if (Object.keys(taskIds).length !== Object.keys(bindings.objects).length)
    throw new Error('Ambiguous dataset object bindings')
  const find = (id, source = sources[0]) => {
    const record = source.records.find((record) => record.id === id)
    if (
      !record ||
      record.metric_id !== 'T05' ||
      record.step !== 'week' ||
      !record.cohort.length
    )
      throw new Error('Select a nonempty weekly completion point')
    return record
  }
  const { from, to, pointStart } = scenario.scheduledWindow
  if (
    ![from, to, pointStart].every((date) =>
      Number.isFinite(Date.parse(date)),
    ) ||
    !(
      Date.parse(from) <= Date.parse(pointStart) &&
      Date.parse(pointStart) < Date.parse(to)
    ) ||
    !taskIds[scenario.completedTask]
  )
    throw new Error('Select a valid collection window and a bound task')
  return {
    scenario,
    manifest,
    settings,
    organization,
    taskIds,
    records,
    livePoint: find(scenario.livePoint),
    allowedPoint: find(scenario.allowedPoint, sources[1]),
    expectations: [full, byProject].map((bytes) =>
      createHash('sha256').update(bytes).digest('hex'),
    ),
    states: {
      owner: external('OWNER_STATE'),
      leader: external('LEADER_STATE'),
      restricted: external('RESTRICTED_STATE'),
    },
    hook: external('HOOK'),
  }
}

export async function runHook(fixture, phase, steps = []) {
  try {
    const { stdout } = await execute(fixture.hook, [phase, ...steps], {
      cwd: root,
      timeout: 12 * 60_000,
      maxBuffer: 64 * 1024,
    })
    if (phase.startsWith('publish-')) {
      const ids = JSON.parse(stdout)
      for (const step of ['week', 'month'])
        if (!/^[0-9a-f-]{36}$/u.test(ids[step]))
          throw new Error('Invalid revision ID')
      return ids
    }
  } catch {
    throw new Error('Stand hook failed: ' + phase)
  }
}
