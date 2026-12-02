import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export function evidencePaths(directory) {
  const id = createHash('sha256').update(directory).digest('hex')
  return {
    outputDir: join(tmpdir(), 'craftpulse-playwright-' + id),
    globalSetup: './require-fresh-evidence.mjs',
    metadata: { evidenceDirectory: directory },
  }
}
