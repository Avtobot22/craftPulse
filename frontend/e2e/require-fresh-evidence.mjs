import { readdirSync } from 'node:fs'

export default function requireFreshEvidence({ metadata }) {
  if (readdirSync(metadata.evidenceDirectory).length)
    throw new Error('Use a fresh evidence directory')
}
