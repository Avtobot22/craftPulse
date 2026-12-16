import { SectionTitle } from '@/shared/ui'
import { Compass } from '@gravity-ui/icons'
import { Button, Dialog, Icon, RadioGroup, Text } from '@gravity-ui/uikit'
import { useId, useState } from 'react'
import {
  isOverviewRole,
  overviewRoleIds,
  overviewRoles,
  workspaceSections,
} from '../model/workspace-sections'
import type { SectionId } from '../model/workspace-sections'
import type { WorkspacePreferences } from '../model/workspace-preferences'
import { WorkspaceSectionChoices } from './workspace-section-choices'

const steps = ['Рабочая роль', 'Разделы меню', 'Первые данные']
const sources: Record<SectionId, string> = {
  flow: 'Задачи из трекера',
  delivery: 'Изменения из Git и запуски CI',
  quality: 'Отчёты анализаторов',
  docs: 'Документы из репозитория или wiki',
}

const roles = [
  ...overviewRoleIds.map((value) => ({
    value,
    content: overviewRoles[value].title,
  })),
  { value: 'neutral', content: 'Без предпочтений' },
]

export function WorkspaceOnboardingOffer({
  onStart,
  onSkip,
}: {
  onStart: () => void
  onSkip: () => void
}) {
  return (
    <section
      className="cp-preferences__offer cp-surface"
      aria-label="Первый запуск"
    >
      <span className="cp-preferences__offer-icon">
        <Icon data={Compass} size={22} />
      </span>
      <div>
        <SectionTitle>Настройте рабочее пространство</SectionTitle>
        <Text as="p" color="secondary">
          Выберите роль и разделы, которыми пользуетесь.
        </Text>
      </div>
      <div className="cp-preferences__actions">
        <Button view="flat" onClick={onSkip}>
          Пропустить
        </Button>
        <Button view="normal" aria-haspopup="dialog" onClick={onStart}>
          Начать настройку
        </Button>
      </div>
    </section>
  )
}

export function WorkspaceOnboarding({
  preferences,
  available,
  onFinish,
  onSkip,
}: {
  preferences: WorkspacePreferences
  available: SectionId[]
  onFinish: (
    role: WorkspacePreferences['role'],
    selected: SectionId[],
  ) => boolean
  onSkip: () => void
}) {
  const titleId = useId()
  const stepId = useId()
  const [step, setStep] = useState(0)
  const [saveFailed, setSaveFailed] = useState(false)
  const [role, setRole] = useState(preferences.role)
  const [selected, setSelected] = useState(() =>
    available.filter((id) => !preferences.hiddenSections.includes(id)),
  )

  function chooseRole(value: string) {
    const next = isOverviewRole(value) ? value : 'neutral'
    setRole(next)
    const suggested: readonly SectionId[] =
      next === 'neutral' ? available : overviewRoles[next].sections
    const relevant = available.filter((id) => suggested.includes(id))
    setSelected(relevant.length ? relevant : available)
  }

  return (
    <Dialog
      open
      onOpenChange={onSkip}
      aria-labelledby={titleId}
      maxWidth="m"
      fullWidth
      hasCloseButton
      disableTransition
      modalClassName="cp-workspace-chrome"
    >
      <Dialog.Header caption="Первый запуск" id={titleId} />
      <Dialog.Body>
        <div className="cp-preferences__stack">
          <Text variant="caption-2" color="secondary">
            Шаг {step + 1} из {steps.length}
          </Text>
          <Text id={stepId} as="h2" variant="header-1">
            {steps[step]}
          </Text>
          {step === 0 && (
            <>
              <Text color="secondary">
                Подберём стартовый обзор под ваши задачи. Права доступа
                сохранятся.
              </Text>
              <RadioGroup
                name={stepId}
                aria-labelledby={stepId}
                direction="vertical"
                optionClassName="cp-appearance__radio"
                size="l"
                value={role}
                options={roles}
                onUpdate={chooseRole}
              />
            </>
          )}
          {step === 1 && (
            <>
              <Text color="secondary">
                Выберите, что оставить в меню. Остальные доступные пункты можно
                открыть через «Показать всё».
              </Text>
              {available.length ? (
                <WorkspaceSectionChoices
                  label="Разделы меню"
                  available={available}
                  selected={selected}
                  onChange={setSelected}
                />
              ) : (
                <Text color="secondary">
                  Разделы появятся, когда вам откроют доступ к данным.
                </Text>
              )}
            </>
          )}
          {step === 2 && (
            <>
              <Text color="secondary">
                Данные появятся после синхронизации источников или импорта
                отчётов. Проверить результаты можно в доступных разделах.
              </Text>
              {available.length > 0 && (
                <ul className="cp-preferences__sources">
                  {available.map((id) => (
                    <li key={id}>
                      <strong>{workspaceSections[id].title}</strong>
                      <Text color="secondary">{sources[id]}</Text>
                    </li>
                  ))}
                </ul>
              )}
              {saveFailed && (
                <Text as="p" color="danger" role="alert">
                  Не удалось сохранить настройки на этом устройстве. Попробуйте
                  ещё раз.
                </Text>
              )}
            </>
          )}
        </div>
      </Dialog.Body>
      <div className="cp-preferences__footer">
        <Button view="flat" onClick={onSkip}>
          Пропустить
        </Button>
        <div className="cp-preferences__actions">
          {step > 0 && (
            <Button
              onClick={() => {
                setStep(step - 1)
              }}
            >
              Назад
            </Button>
          )}
          {step < 2 ? (
            <Button
              view="normal"
              onClick={() => {
                setStep(step + 1)
              }}
            >
              Далее
            </Button>
          ) : (
            <Button
              view="normal"
              onClick={() => {
                if (!onFinish(role, selected)) setSaveFailed(true)
              }}
            >
              К работе
            </Button>
          )}
        </div>
      </div>
    </Dialog>
  )
}
