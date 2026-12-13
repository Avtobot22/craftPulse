import type { ApiClient } from './client'
import type { components } from './generated/schema'
import { readArray, readEnum, readRecord, readString } from './response'

type SourceLinkSchema = components['schemas']['SourceLink']
type SourceLink = Pick<SourceLinkSchema, 'connection_id' | 'display_name'> & {
  state: SourceLinkSchema['state'] | 'unknown'
  provider: SourceLinkSchema['provider'] | 'unknown'
  authorizationMethod:
    'oauth' | 'personal_token' | 'github_identity' | 'unknown'
}

function readSourceLink(value: unknown): SourceLink {
  const raw = readRecord(value)
  const provider = readEnum<SourceLinkSchema['provider']>(raw.provider, [
    'jenkins',
    'sonarqube',
    'jira_cloud',
    'confluence_cloud',
    'confluence_dc',
    'gitlab',
    'github',
    'git',
  ])
  const authorizationMethod =
    raw.authorization_method === undefined
      ? provider === 'jenkins' || provider === 'sonarqube'
        ? 'personal_token'
        : 'oauth'
      : readEnum(raw.authorization_method, [
          'oauth',
          'personal_token',
          'github_identity',
        ] as const)
  return {
    connection_id: readString(raw.connection_id),
    display_name: readString(raw.display_name),
    provider,
    authorizationMethod,
    state: readEnum<SourceLinkSchema['state']>(raw.state, [
      'not_linked',
      'linked',
      'expired',
      'revoked',
    ]),
  }
}

export async function listSourceLinks(api: ApiClient, signal: AbortSignal) {
  const { data } = await api.read(
    '/me/source-links',
    (value) => readArray(readRecord(value).data, readSourceLink),
    { signal },
  )
  return data
}
