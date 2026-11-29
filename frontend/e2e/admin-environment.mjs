import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, realpathSync } from 'node:fs'
import { dirname, isAbsolute, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = realpathSync(fileURLToPath(new URL('../../', import.meta.url)))

export const adminSteps = {
  release: 'verify deployed release',
  reset: 'restore snapshot',
  probe: 'step 1 save and probe jira cloud',
  credentials: 'credentials are write only',
  history: 'step 2 activate and reconcile history',
  import: 'accept dataset package',
  correction: 'reject missing id and accept correction',
  conflict: 'resolve same revision conflict',
  duplicate: 'step 9 repeat delivery without new records',
  access: 'step 9 lose jira access and keep last success',
  restore: 'replace credentials and restore connection',
  accounts: 'confirm login and bot without merging names',
}

function required(name) {
  const value = process.env[name]
  if (!value) throw new Error('Set ' + name)
  return value
}

function externalPath(name) {
  const value = required(name)
  if (
    !isAbsolute(value) ||
    !relative(root, realpathSync(value)).startsWith('../')
  ) {
    throw new Error(name + ' must point outside the checkout')
  }
  return realpathSync(value)
}

export function adminSettings() {
  const site = new URL(required('ADMIN_E2E_SITE'))
  if (site.protocol !== 'https:' || site.href !== site.origin + '/') {
    throw new Error(
      'ADMIN_E2E_SITE must be the HTTPS origin of the dedicated stand',
    )
  }
  const sha = required('ADMIN_E2E_RELEASE_SHA')
  if (!/^[a-f0-9]{40}$/.test(sha)) throw new Error('Invalid release SHA')
  const versions = {
    chromium: required('ADMIN_E2E_CHROMIUM_VERSION'),
    firefox: required('ADMIN_E2E_FIREFOX_VERSION'),
  }
  if (
    Object.values(versions).some(
      (version) => !/^\d+(\.\d+){1,3}$/.test(version),
    )
  ) {
    throw new Error('Invalid browser version')
  }
  if (process.env.PWDEBUG || process.env.DEBUG || process.env.CI) {
    throw new Error(
      'Run admin acceptance on the operator workstation without debug logging',
    )
  }
  return {
    site: site.origin,
    sha,
    versions,
    output: externalPath('ADMIN_E2E_EVIDENCE_DIR'),
  }
}

export function adminScenario() {
  const manifestPath = externalPath('ADMIN_E2E_MANIFEST')
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
  const scenario = JSON.parse(
    readFileSync(externalPath('ADMIN_E2E_SCENARIO'), 'utf8'),
  )
  const { candidate, bot, same_name: sameName } = scenario.accounts ?? {}
  if (!Array.isArray(sameName) || sameName.length !== 2) {
    throw new Error('Select two separate accounts with the same display name')
  }
  const accounts = [candidate, bot, ...sameName]
  if (
    accounts.some((row) => !row?.native_id || !row.instance_id) ||
    new Set(
      accounts.map((row) => JSON.stringify([row.instance_id, row.native_id])),
    ).size !== 4 ||
    !sameName[0].display_name ||
    sameName[0].display_name !== sameName[1].display_name
  ) {
    throw new Error(
      'Dataset account selectors must identify four distinct rows',
    )
  }
  const source = manifest.sources.find(
    (row) =>
      row.instance_id === scenario.jira_instance &&
      row.organization_id === scenario.organization &&
      row.edition.toLowerCase() === 'cloud' &&
      row.objects.some(({ identity }) => identity.object_kind === 'task'),
  )
  if (!source?.scopes.length || !source.backfill?.from || !source.version) {
    throw new Error(
      'Jira Cloud task source is missing from the dataset manifest',
    )
  }

  const { project_ids: projectIds } = JSON.parse(
    readFileSync(resolve(root, 'demo-dataset/jira-cloud/stand.json'), 'utf8'),
  )
  const projects = source.scopes.map((scope) => projectIds[scope])
  if (projects.some((project) => !/^\d+$/.test(project ?? ''))) {
    throw new Error('Dataset scope has no numeric Jira project ID')
  }
  // The adapter lists the entire project, including epics. The same manifest
  // also contains pages from a narrower query for Story, Bug and Task.
  const inventory = source.scopes.flatMap((scope) =>
    source.pages.filter(
      ({ query }) => query === `project = "${scope}" ORDER BY id ASC`,
    ),
  )
  const observedCount = inventory.reduce((total, { count }) => total + count, 0)
  if (
    !Number.isSafeInteger(observedCount) ||
    observedCount < 1 ||
    inventory.some(({ complete }) => !complete)
  ) {
    throw new Error('Dataset is missing a complete Jira project inventory')
  }

  const importPath = resolve(dirname(manifestPath), manifest.imports.path)
  const imports = readFileSync(importPath)
  if (
    createHash('sha256').update(imports).digest('hex') !==
    manifest.imports.sha256
  ) {
    throw new Error('Dataset import manifest checksum mismatch')
  }
  const { packages, controls } = JSON.parse(imports).bundles.tasks
  const tasks = packages.find((entry) => entry.manifest.schema_id === 'tasks')
  const partial = controls.find(
    (entry) => entry.expected_receipt.status === 'partial',
  )
  if (!tasks?.create_import_file || !partial?.create_import_file) {
    throw new Error('Dataset task uploads are missing')
  }
  const original = readFileSync(
    resolve(dirname(importPath), tasks.create_import_file),
  )
  const invalid = readFileSync(
    resolve(dirname(importPath), partial.create_import_file),
  )
  const invalidRows = JSON.parse(invalid)
  const missing = invalidRows.findIndex((row) => !row.native_id)
  const repaired = JSON.parse(original).find(
    (row) =>
      row.record_kind === 'task' &&
      row.payload.task_key === invalidRows[missing]?.payload.task_key,
  )
  if (!repaired)
    throw new Error('Missing-ID task has no match in the original bundle')
  const sameRevision = { ...repaired, source_revision: 'admin-acceptance-1' }
  const corrected = invalidRows.with(missing, sameRevision)
  const conflict = [
    {
      ...sameRevision,
      payload: {
        ...sameRevision.payload,
        title: sameRevision.payload.title + ' (acceptance)',
      },
    },
  ]

  const jiraUrl = new URL(source.source_url)
  if (
    jiraUrl.protocol !== 'https:' ||
    !jiraUrl.hostname.endsWith('.atlassian.net') ||
    jiraUrl.href !== jiraUrl.origin + '/'
  ) {
    throw new Error('Use the Jira Cloud test site from the dataset manifest')
  }
  return {
    ...scenario,
    source,
    projects,
    jiraUrl: jiraUrl.origin,
    observedCount,
    storageState: externalPath('ADMIN_E2E_STORAGE_STATE'),
    reset: externalPath('ADMIN_E2E_RESET'),
    access: externalPath('ADMIN_E2E_JIRA_ACCESS'),
    email: required('ADMIN_E2E_JIRA_EMAIL'),
    token: required('ADMIN_E2E_JIRA_TOKEN'),
    replacement: required('ADMIN_E2E_JIRA_REPLACEMENT_TOKEN'),
    imports: {
      original,
      invalid,
      corrected: Buffer.from(JSON.stringify(corrected)),
      conflict: Buffer.from(JSON.stringify(conflict)),
      instance: tasks.manifest.source.instance_key,
      firstCount: tasks.expected_receipt.accepted_count,
    },
  }
}

export function operatorCommand(file, args, timeout, error) {
  try {
    execFileSync(file, args, { cwd: root, timeout, stdio: 'ignore' })
  } catch {
    throw new Error(error)
  }
}
