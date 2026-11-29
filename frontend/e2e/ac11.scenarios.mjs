const pageLimit = 5

const fetchFault = (kind, page = 1, options = {}) => ({
  operation: 'fetch',
  schema_id: 'tasks',
  kind,
  page,
  ...options,
})

export const cases = {
  'probe-401': {
    config: { faults: [{ operation: 'probe', kind: 'auth' }] },
    reason: 'Источник отклонил учётные данные',
    code: 'auth_failed',
  },
  'probe-timeout': {
    config: {
      faults: [{ operation: 'probe', kind: 'hang', delay_ms: 45_000 }],
    },
    reason: 'Источник не ответил вовремя',
    code: 'timeout',
  },
  'probe-history': {
    config: { history_denied: true },
  },
  'sync-401': {
    config: { faults: [fetchFault('auth')] },
    reason: 'Источник отклонил учётные данные',
    code: 'unauthorized',
  },
  'sync-403': {
    config: { faults: [fetchFault('permission_missing')] },
    reason: 'Недостаточно прав для чтения',
    code: 'forbidden',
  },
  'sync-429': {
    config: {
      faults: [
        fetchFault('rate_limited', 1, {
          attempts: [1],
          retry_after_seconds: 45,
        }),
      ],
    },
    reason: 'Источник ограничил частоту запросов',
    code: 'rate_limited',
  },
  'sync-timeout': {
    config: {
      page_limit: pageLimit,
      faults: [fetchFault('hang', 2, { delay_ms: 500 })],
    },
    reason: 'Источник не ответил вовремя',
    code: 'timeout',
    recover: true,
  },
  'sync-next-page': {
    config: { page_limit: pageLimit, faults: [fetchFault('unavailable', 2)] },
    reason: 'Источник недоступен',
    code: 'unavailable',
    recover: true,
  },
}

export const recoveryConfig = {
  page_limit: pageLimit,
  faults: [
    {
      operation: 'manifest',
      schema_id: 'tasks',
      kind: 'delay',
      delay_ms: 12_000,
    },
  ],
}

export function sequence(journal, diagnostic) {
  return (
    journal
      .filter(
        diagnostic === 'probe'
          ? ({ operation }) => operation === 'probe'
          : ({ operation, schema }) =>
              schema === 'tasks' && ['fetch', 'manifest'].includes(operation),
      )
      .map(({ operation, schema, page, fault }) => [
        operation,
        schema,
        page,
        fault,
      ])
      // Automatic backoff depends on wall-clock time spent capturing the screens.
      .filter(
        (row, index, rows) =>
          index === 0 ||
          JSON.stringify(row) !== JSON.stringify(rows[index - 1]),
      )
  )
}
