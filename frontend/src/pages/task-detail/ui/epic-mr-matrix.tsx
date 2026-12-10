import { Button } from '@gravity-ui/uikit'
import { DataTable } from '@/shared/ui'
import {
  epicStatus,
  epicStatusLabels,
  epicStatuses,
  hasVisibleMR,
} from '../model/task-epic'
import type { EpicMember, EpicStatus } from '../model/task-epic'

const columns = { linked: 'С видимым MR', unlinked: 'Без видимого MR' } as const
type Column = keyof typeof columns

export function EpicMRMatrix({
  members,
  selected,
  mr,
  choose,
}: {
  members: EpicMember[]
  selected: EpicStatus | undefined
  mr: Column | null
  choose: (status: EpicStatus, column: Column) => void
}) {
  const counts = new Map<EpicStatus, Record<Column, number>>()
  for (const member of members) {
    const status = epicStatus(member)
    const row = counts.get(status) ?? { linked: 0, unlinked: 0 }
    row[hasVisibleMR(member) ? 'linked' : 'unlinked'] += 1
    counts.set(status, row)
  }
  return (
    <section aria-labelledby="epic-mr-heading">
      <h3 id="epic-mr-heading">У каких задач есть изменения кода?</h3>
      <p>
        Выберите число, чтобы открыть прямые задачи эпика. Учитываем
        подтверждённые связи с доступными MR. Среди задач без видимого MR может
        быть работа, которая не требует изменения кода.
      </p>
      <DataTable
        className="cp-epic-flow-grid cp-epic-mr-matrix"
        label="Матрица задач и изменений кода"
        labelledBy="epic-mr-heading"
        bounded
      >
        <thead>
          <tr>
            <th scope="col">Статус</th>
            <th scope="col">{columns.linked}</th>
            <th scope="col">{columns.unlinked}</th>
          </tr>
        </thead>
        <tbody>
          {epicStatuses.map((status) => {
            const row = counts.get(status)
            if (!row) return null
            return (
              <tr key={status}>
                <th scope="row">{epicStatusLabels[status]}</th>
                {(['linked', 'unlinked'] as const).map((col) => (
                  <td key={col}>
                    {row[col] ? (
                      <Button
                        view="flat"
                        size="m"
                        type="button"
                        aria-label={`${epicStatusLabels[status]}, ${columns[col]}, ${String(row[col])}`}
                        selected={selected === status && mr === col}
                        onClick={() => {
                          choose(status, col)
                        }}
                      >
                        {row[col]}
                      </Button>
                    ) : (
                      0
                    )}
                  </td>
                ))}
              </tr>
            )
          })}
        </tbody>
      </DataTable>
    </section>
  )
}
