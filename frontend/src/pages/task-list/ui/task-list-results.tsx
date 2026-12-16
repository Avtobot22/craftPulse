import { Button } from '@gravity-ui/uikit'
import { useVisualMode } from '@/shared/lib/visual-mode'
import { useState } from 'react'
import { useLocation } from 'react-router'
import { TaskBoard } from './task-board'
import { EmptyState, SectionHeader } from '@/shared/ui'
import { RestrictedResults } from '@/entities/result-access'
import type { components, OpenCodes } from '@/shared/api'
import type { TaskDetailSearch } from '@/shared/config'
import type { Sort } from '../model/task-list-search'
import { TaskTable } from './task-table'

export function TaskListResults({
  page,
  scope,
  sort,
  onSort,
  resetFilters,
  canOpenOrganization,
}: {
  page: OpenCodes<components['schemas']['TaskPage']>
  scope: TaskDetailSearch
  sort: Sort
  onSort: (sort: Sort) => void
  resetFilters?: () => void
  canOpenOrganization: boolean
}) {
  const visual = useVisualMode()
  const { hash } = useLocation()
  const [table, setTable] = useState(hash !== '#kanban')
  const limited = page.access_limited || page.access_notes.length > 0
  const sourceLost = page.access_notes.some(
    ({ code }) => code === 'source_access_lost',
  )
  const waiting = page.data.filter(
    ({ status }) => status.meaning === 'wait',
  ).length
  const blocked = page.data.filter(
    ({ status }) => status.meaning === 'blocked',
  ).length
  const overdue = page.data.filter(
    ({ over_target }) => over_target === true,
  ).length
  const workSignals = [
    waiting ? `в ожидании — ${String(waiting)}` : '',
    blocked ? `заблокированы — ${String(blocked)}` : '',
    overdue ? `срок превышен — ${String(overdue)}` : '',
  ].filter(Boolean)
  return (
    <>
      <RestrictedResults access_limited={limited} />
      {sourceLost && (
        <p role="status">Подключение к источнику потеряло доступ.</p>
      )}
      {page.data.length ? (
        <>
          {visual ? (
            <SectionHeader
              title={
                <>
                  {table ? 'Список' : 'Канбан'} · на странице {page.data.length}
                </>
              }
              description={
                !limited && workSignals.length > 0
                  ? 'На этой странице ' + workSignals.join(', ') + '.'
                  : undefined
              }
              actions={
                <Button
                  type="button"
                  view="outlined"
                  size="m"
                  onClick={() => {
                    setTable(!table)
                  }}
                >
                  {table ? 'Показать канбан' : 'Показать таблицу'}
                </Button>
              }
            />
          ) : (
            !limited &&
            workSignals.length > 0 && (
              <p className="cp-surface">
                На этой странице {workSignals.join(', ')}.
              </p>
            )
          )}
          {visual && !table ? (
            <TaskBoard tasks={page.data} scope={scope} />
          ) : (
            <TaskTable
              tasks={page.data}
              scope={scope}
              sort={sort}
              onSort={onSort}
            />
          )}
        </>
      ) : limited ? (
        <EmptyState title="На странице нет доступных задач." />
      ) : page.empty_reason === 'source_not_configured' ? (
        <EmptyState
          reason="source"
          description={
            canOpenOrganization
              ? 'Проверьте, какие области источников назначены проекту.'
              : 'Попросите администратора проверить назначенные проекту области источников.'
          }
        />
      ) : page.empty_reason === 'history_not_received' ? (
        <EmptyState
          reason="history"
          description="Проверьте, завершился ли первый сбор задач и их истории. Для импорта проверьте квитанцию приёма."
        />
      ) : (
        <EmptyState
          reason="filters"
          title="Нет задач по фильтрам"
          {...(resetFilters
            ? { action: { label: 'Сбросить фильтры', onClick: resetFilters } }
            : {})}
        />
      )}
    </>
  )
}
