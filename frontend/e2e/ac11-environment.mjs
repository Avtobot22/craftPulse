import { execFileSync } from 'node:child_process'
import { chmodSync, realpathSync, renameSync, writeFileSync } from 'node:fs'
import { isAbsolute, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../../', import.meta.url))

function requireEnv(name) {
  const value = process.env[name]
  if (!value) throw new Error(`Set ${name}`)
  return value
}

function externalPath(name) {
  const path = requireEnv(name)
  if (
    !isAbsolute(path) ||
    !relative(root, realpathSync(path)).startsWith('../')
  ) {
    throw new Error(`${name} must be an absolute path outside the checkout`)
  }
  return path
}

export function ac11Settings() {
  const site = new URL(requireEnv('SITE_URL'))
  if (
    site.protocol !== 'https:' ||
    !['localhost', '127.0.0.1'].includes(site.hostname) ||
    site.href !== site.origin + '/'
  ) {
    throw new Error('Use the loopback HTTPS origin of the AC-11 installation')
  }
  const project = requireEnv('COMPOSE_PROJECT_NAME')
  if (!/^craftpulse-ac11-[a-z0-9-]+$/.test(project))
    throw new Error('Use a dedicated craftpulse-ac11-* Compose project')
  const sha = requireEnv('AC11_RELEASE_SHA')
  if (!/^[a-f0-9]{40}$/.test(sha)) throw new Error('Invalid AC11_RELEASE_SHA')
  const versions = {
    chromium: requireEnv('AC11_CHROMIUM_VERSION'),
    firefox: requireEnv('AC11_FIREFOX_VERSION'),
  }
  for (const value of Object.values(versions)) {
    if (!/^\d+(\.\d+){1,3}$/.test(value))
      throw new Error('Invalid browser version')
  }
  return {
    project,
    site: site.origin,
    sha,
    versions,
    output: externalPath('AC11_EVIDENCE_DIR'),
    scenarioDir: externalPath('AC11_SCENARIO_DIR'),
    storageState: externalPath('AC11_STORAGE_STATE'),
    organization: requireEnv('AC11_ORGANIZATION'),
  }
}

function docker(args) {
  return execFileSync('docker', args, {
    cwd: root,
    encoding: 'utf8',
    timeout: 8_000,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
}

function compose(run, args) {
  return docker([
    'compose',
    '-p',
    run.project,
    '-f',
    'deploy/profile-d/compose.yaml',
    '-f',
    'deploy/tracker-acceptance/browser.compose.yaml',
    ...args,
  ])
}

export function verifyImages(run) {
  for (const service of ['api', 'worker', 'nginx']) {
    const id = compose(run, ['ps', '-q', service]).trim()
    if (!/^[a-f0-9]{12,64}$/.test(id))
      throw new Error(`No running AC-11 container for ${service}`)
    const revision = docker([
      'inspect',
      '--format',
      '{{index .Config.Labels "org.opencontainers.image.revision"}}',
      id,
    ]).trim()
    if (revision !== run.sha)
      throw new Error(`Image SHA mismatch for ${service}`)
  }
}

export function setScenario(run, scenario = {}) {
  const next = join(run.scenarioDir, 'scenario.next.json')
  // The container mounts the directory so atomic rename replaces the file it reads.
  writeFileSync(next, JSON.stringify(scenario) + '\n', { mode: 0o644 })
  chmodSync(next, 0o644)
  renameSync(next, join(run.scenarioDir, 'scenario.json'))
}

export function readJournal(run) {
  const lines = compose(run, [
    'logs',
    '--timestamps',
    '--no-log-prefix',
    'adapter-test',
  ])
  return lines
    .trim()
    .split('\n')
    .flatMap((line) => {
      const delimiter = line.indexOf(' ')
      const payload = line.slice(delimiter + 1)
      if (!payload.startsWith('{')) return []
      const event = JSON.parse(payload)
      if (event.message !== 'source call') return []
      return [
        {
          at: line.slice(0, delimiter),
          operation: event.operation,
          schema: event.schema_id,
          page: event.page,
          attempt: event.attempt,
          fault: event.fault ?? null,
        },
      ]
    })
}
