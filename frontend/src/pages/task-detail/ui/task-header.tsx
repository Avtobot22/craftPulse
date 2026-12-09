import { Label, Text } from '@gravity-ui/uikit'
import { generatePath, Link } from 'react-router'
import { SourceLink } from '@/entities/activity'
import { contractLabel, contractLabels, routePaths } from '@/shared/config'
import type { TaskDetail } from '../model/task-evidence'

export function TaskHeader({
  task,
  teamName,
}: {
  task: TaskDetail | undefined
  teamName: string | undefined
}) {
  const status =
    task && contractLabel(contractLabels.taskStatus, task.status.meaning)
  const heading = [task?.key, task?.title].filter(Boolean).join(' ')
  return (
    <header className="cp-surface cp-record-header">
      <Text as="h1" id="task-detail-heading" variant="header-2" tabIndex={-1}>
        <SourceLink url={task?.source_url ?? null}>
          {heading || 'Карточка задачи'}
        </SourceLink>
      </Text>
      {task && (
        <dl className="cp-task-detail__meta">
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
        </dl>
      )}
    </header>
  )
}
