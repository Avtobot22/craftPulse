import { Button } from '@gravity-ui/uikit'
import type { useConnectionProbe } from '../api/use-connection-probe'
import { ProbeProgress, ProbeResult } from './probe-result'

export function ConnectionProbePanel({
  probe,
  blocked,
  saveFirst,
  restoring,
  canActivate,
  check,
  open,
}: {
  probe: ReturnType<typeof useConnectionProbe>
  blocked: boolean
  saveFirst: boolean
  restoring: boolean
  canActivate: boolean
  check: () => void
  open: () => void
}) {
  return (
    <section
      className="cp-surface cp-connection__section cp-connection__probe"
      role="group"
      aria-labelledby="connection-probe-heading"
    >
      <h2 id="connection-probe-heading">Проверка подключения</h2>
      {restoring && (
        <p>
          Доступ к источнику потерян. Замените и сохраните учётные данные, затем
          проверьте подключение.
        </p>
      )}
      {saveFirst && <p>Сохраните настройки перед проверкой подключения.</p>}
      {probe.notice && <p role="alert">{probe.notice}</p>}
      {probe.obsolete && probe.data && (
        <p role="status">
          Результат проверки устарел.{' '}
          {probe.versionChanged
            ? 'Загрузите актуальные настройки и повторите проверку.'
            : 'Запустите новую проверку.'}
        </p>
      )}
      {probe.readError ? (
        <div role="alert">
          <p>Не удалось загрузить результат проверки.</p>
          <Button
            type="button"
            onClick={probe.refresh}
            disabled={probe.reading}
          >
            Перечитать результат
          </Button>
        </div>
      ) : probe.inProgress || probe.pending === 'start' ? (
        <ProbeProgress running={probe.data?.status === 'running'} />
      ) : (
        probe.data && !probe.obsolete && <ProbeResult probe={probe.data} />
      )}
      <div className="cp-connection__actions">
        <Button
          type="button"
          size="xl"
          view="outlined"
          disabled={blocked || probe.inProgress}
          onClick={check}
        >
          {probe.data || probe.notice
            ? 'Повторить проверку подключения'
            : 'Проверить подключение'}
        </Button>
        {canActivate && (
          <Button
            type="button"
            size="xl"
            view="action"
            disabled={blocked || !probe.ready}
            onClick={open}
          >
            Подтвердить и начать сбор
          </Button>
        )}
      </div>
    </section>
  )
}
