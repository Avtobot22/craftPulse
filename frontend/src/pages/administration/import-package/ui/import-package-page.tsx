import { ArrowUpFromLine } from '@gravity-ui/icons'
import { useLocation, useOutletContext } from 'react-router'
import type { ApiClient } from '@/shared/api'
import type { CurrentUser } from '@/shared/auth'
import { adminLinks, readTechnicalId, routePaths } from '@/shared/config'
import {
  EmptyState,
  ErrorState,
  LoadingState,
  PageHeading,
  SectionNavigation,
} from '@/shared/ui'
import { useImportProjects } from '../api/import-projects'
import { initialDraft } from '../model/import-draft'
import { ImportEditor } from './import-editor'
import './import-package.css'

export function ImportPackagePage({ api }: { api: ApiClient }) {
  const current = useOutletContext<CurrentUser>()
  const location = useLocation()
  const { projects, loading, error, fetching, retry } = useImportProjects(
    api,
    current,
  )
  const origin: unknown = location.state
  const receiptId =
    origin &&
    typeof origin === 'object' &&
    'returnReceiptId' in origin &&
    typeof origin.returnReceiptId === 'string'
      ? readTechnicalId(origin.returnReceiptId)
      : undefined
  const receiptSearch =
    origin &&
    typeof origin === 'object' &&
    'returnReceiptSearch' in origin &&
    typeof origin.returnReceiptSearch === 'string'
      ? new URLSearchParams(origin.returnReceiptSearch).toString()
      : ''

  const cancelTo = receiptId
    ? adminLinks.receipt(receiptId) + (receiptSearch ? '?' + receiptSearch : '')
    : current.actions.includes('connections.manage')
      ? routePaths.connections
      : routePaths.home

  return (
    <section>
      <PageHeading
        title="Импорт"
        icon={ArrowUpFromLine}
        description="Загрузите файл по выбранной схеме. Итог обработки будет в квитанции."
        id="import-heading"
        footer={
          <SectionNavigation
            label="Приём импортов"
            back={receiptId ? cancelTo : true}
            items={
              current.actions.includes('sync.read')
                ? [
                    {
                      id: 'import-journal',
                      inspection: true,
                      label: 'Журнал импорта',
                      to: adminLinks.receiptJournal({ channel: 'import' }),
                    },
                  ]
                : []
            }
          />
        }
      />
      {loading ? (
        <LoadingState />
      ) : error && !projects.length ? (
        <ErrorState
          reason="Не удалось загрузить проекты"
          retrying={fetching}
          onRetry={retry}
        />
      ) : projects.length ? (
        <>
          {error && (
            <ErrorState
              reason="Не удалось загрузить часть проектов"
              retrying={fetching}
              onRetry={retry}
            />
          )}
          <ImportEditor
            key={location.key}
            api={api}
            projects={projects}
            initial={initialDraft(new URLSearchParams(location.search))}
            cancelTo={cancelTo}
            journalAllowed={current.actions.includes('sync.read')}
          />
        </>
      ) : (
        <EmptyState icon={ArrowUpFromLine} title="Нет проектов для импорта" />
      )}
    </section>
  )
}
