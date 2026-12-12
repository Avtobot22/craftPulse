import { PageHeading, SectionNavigation } from '@/shared/ui'
import { ListCheck } from '@gravity-ui/icons'
import { Label } from '@gravity-ui/uikit'
import type { ReactNode } from 'react'
import { generatePath, Link } from 'react-router'
import { SourceLink } from '@/entities/activity'
import { contractLabel, contractLabels, routePaths } from '@/shared/config'
import type { TaskDetail } from '../model/task-evidence'

export function TaskHeader({
  task,
  teamName,
  navigation,
}: {
  task: TaskDetail | undefined
  teamName: string | undefined
  navigation: ReactNode
}) {
  const status =
    task && contractLabel(contractLabels.taskStatus, task.status.meaning)
  const heading = [task?.key, task?.title].filter(Boolean).join(' ')
  return (
    <>
      <PageHeading
        id="task-detail-heading"
        icon={ListCheck}
        title={
          <SourceLink url={task?.source_url ?? null}>
            {heading || 'Карточка задачи'}
          </SourceLink>
        }
        description="Статус задачи, связанные изменения и история работы."
        footer={
          <SectionNavigation label="Возврат">{navigation}</SectionNavigation>
        }
      />
      {task && (
        <dl className="cp-surface cp-detail-panel cp-task-detail__meta cp-task-detail__facts">
          <div>
            <dt>Статус</dt>
            <dd>
              <Label size="m">{status}</Label>
              {task.status.name && task.status.name !== status && (
                <span className="cp-task-detail__native-status">
                  {task.status.name}
                </span>
              )}
            </dd>
          </div>
          <div>
            <dt>Исполнитель</dt>
            <dd>
              {task.assignee
                ? (task.assignee.display_name ?? 'Имя недоступно')
                : 'Не назначен'}
            </dd>
          </div>
          {task.import_receipt_id && (
            <div>
              <dt>Источник</dt>
              <dd>
                <Link
                  to={generatePath(routePaths.receipt, {
                    receiptId: task.import_receipt_id,
                  })}
                >
                  Открыть квитанцию импорта
                </Link>
              </dd>
            </div>
          )}
          <div>
            <dt>Тип</dt>
            <dd>{task.task_type ?? 'Неизвестен'}</dd>
          </div>
          <div>
            <dt>Размер</dt>
            <dd>{task.size_label ?? 'Без размера'}</dd>
          </div>
          <div>
            <dt>Команда</dt>
            <dd>{teamName ?? 'Команда не определена'}</dd>
          </div>
          {Object.entries({
            Автор: task.tracker_fields?.reporter,
            Приоритет: task.tracker_fields?.priority,
            'Дата начала': task.tracker_fields?.start_date,
            'Срок исполнения': task.tracker_fields?.due_date,
            Компоненты: task.tracker_fields?.components?.join(', '),
            Метки: task.tracker_fields?.labels?.join(', '),
          }).map(([label, value]) =>
            value ? (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ) : null,
          )}
        </dl>
      )}
    </>
  )
}
