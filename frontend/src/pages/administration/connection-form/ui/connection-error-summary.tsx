import { Link } from 'react-router'
import { routePaths } from '@/shared/config'
import { fieldId } from '../model/connection-issues'
import type { Issue } from '../model/connection-issues'

export function ConnectionErrorSummary({
  issues,
  uncertainWrite,
}: {
  issues: readonly Issue[]
  uncertainWrite: 'create' | 'rotation' | undefined
}) {
  if (!issues.length && !uncertainWrite) return null

  return (
    <div className="cp-connection__summary" role="alert">
      {uncertainWrite === 'create' && (
        <>
          <strong>Исход создания подключения неизвестен</strong>
          <p>
            Проверьте, появилось ли подключение в списке, прежде чем создавать
            его ещё раз.
          </p>
          <Link to={routePaths.connections} target="_blank" rel="noopener">
            Проверить список подключений
          </Link>
        </>
      )}
      {uncertainWrite === 'rotation' && (
        <>
          <strong>Результат замены учётных данных неизвестен</strong>
          <p>
            Даже при прежней версии подключения (ETag) часть учётных данных
            могла измениться.
          </p>
          <p>
            Нажмите «Проверить подключение» и сверьте доступные возможности
            источника. Для восстановления выберите «Заменить учётные данные»,
            введите полный согласованный набор и сохраните его. Проверьте каждую
            используемую функцию источника.
          </p>
        </>
      )}
      {issues.length > 0 && (
        <>
          <strong>Не удалось сохранить подключение</strong>
          <ul>
            {issues.map(({ field, message }, index) => (
              <li key={index}>
                {field ? (
                  <a
                    href={
                      '#' +
                      fieldId(field) +
                      (field.endsWith('/history_from') ? '-field' : '')
                    }
                  >
                    {message}
                  </a>
                ) : (
                  message
                )}
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  )
}
