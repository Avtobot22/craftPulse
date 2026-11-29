import { Button, Flex, Spin } from '@gravity-ui/uikit'
import { useRef, type RefObject } from 'react'
import type { useConnectionProbe } from '../api/use-connection-probe'
import { ProbeResult } from './probe-result'

export function ConnectionProbePanel({
  probe,
  blocked,
  saveFirst,
  restoring,
  opener,
  probeButton,
  check,
  open,
}: {
  probe: ReturnType<typeof useConnectionProbe>
  blocked: boolean
  saveFirst: boolean
  restoring: boolean
  opener: RefObject<HTMLButtonElement | null>
  probeButton: RefObject<HTMLButtonElement | null>
  check: () => void
  open: () => void
}) {
  const result = useRef<HTMLDivElement>(null)
  const outdated = probe.obsolete && Boolean(probe.data)
  const checking =
    !probe.readError && (probe.inProgress || probe.pending === 'start')
  const showResult = !outdated && !probe.readError && !checking
  let status = ''
  if (checking) {
    status =
      probe.data?.status === 'running'
        ? 'Пробное чтение источника'
        : 'Ожидание пробного чтения'
  } else if (outdated) {
    status =
      'Результат проверки устарел. ' +
      (probe.versionChanged
        ? 'Загрузите актуальные настройки и повторите проверку.'
        : 'Запустите новую проверку.')
  } else if (showResult && probe.data?.status === 'succeeded') {
    status = 'Проверка завершена'
  }
  return (
    <fieldset className="cp-connection__section">
      <legend>Проверка подключения</legend>
      {restoring && (
        <p>
          Доступ к источнику потерян. Замените и сохраните учётные данные, затем
          проверьте подключение.
        </p>
      )}
      {saveFirst && <p>Сохраните настройки перед проверкой подключения.</p>}
      <div
        role="group"
        tabIndex={-1}
        ref={result}
        aria-label="Ход и результат проверки"
      >
        {probe.notice && <p role="alert">{probe.notice}</p>}
        <Flex role="status" alignItems="center" gap="spacing-2">
          {checking && <Spin size="m" />}
          {status}
        </Flex>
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
        ) : (
          showResult && probe.data && <ProbeResult probe={probe.data} />
        )}
      </div>
      <div className="cp-connection__actions">
        <Button
          type="button"
          size="xl"
          view="outlined"
          ref={probeButton}
          disabled={blocked || probe.inProgress}
          onClick={() => {
            check()
            result.current?.focus()
          }}
        >
          Проверить подключение
        </Button>
        <Button
          type="button"
          size="xl"
          view="action"
          ref={opener}
          disabled={blocked || !probe.ready}
          onClick={open}
        >
          Подтвердить и начать сбор
        </Button>
      </div>
    </fieldset>
  )
}
