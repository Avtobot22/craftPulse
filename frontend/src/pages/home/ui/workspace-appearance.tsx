import { Display, Moon, Sun } from '@gravity-ui/icons'
import {
  Button,
  Checkbox,
  Dialog,
  Icon,
  RadioGroup,
  SegmentedRadioGroup,
  Select,
  Text,
} from '@gravity-ui/uikit'
import { useId, useState } from 'react'
import { Link } from 'react-router'
import { isThemePreference, routePaths } from '@/shared/config'
import type { ThemePreference } from '@/shared/config'
import { isDisplayTimeZone } from '@/shared/lib/date-time'
import type { SectionId } from '../model/workspace-sections'
import { WorkspaceSectionChoices } from './workspace-section-choices'

const appearances = [
  { value: 'system', label: 'Системная', icon: Display },
  { value: 'light', label: 'Светлая', icon: Sun },
  { value: 'dark', label: 'Тёмная', icon: Moon },
] as const

function WorkspaceTheme({
  theme,
  onTheme,
}: {
  theme: ThemePreference
  onTheme: (theme: ThemePreference) => void
}) {
  const id = useId()
  const mode = theme.startsWith('dark')
    ? 'dark'
    : theme.startsWith('light')
      ? 'light'
      : 'system'
  const highContrast = theme.endsWith('-hc')
  const options = appearances.map(({ value, label, icon }) => ({
    value,
    content: (
      <span className="cp-appearance__option">
        <Icon data={icon} size={16} />
        {label}
      </span>
    ),
  }))

  function updateTheme(value: string) {
    const next = highContrast && value !== 'system' ? value + '-hc' : value
    if (isThemePreference(next)) onTheme(next)
  }

  return (
    <section className="cp-appearance">
      <Text as="h2" variant="subheader-2">
        Оформление
      </Text>
      <Text id={id} color="secondary">
        Тема интерфейса
      </Text>
      <div className="cp-appearance__desktop">
        <SegmentedRadioGroup
          name={id + '-desktop'}
          aria-labelledby={id}
          size="l"
          value={mode}
          options={options}
          onUpdate={updateTheme}
        />
      </div>
      <div className="cp-appearance__mobile">
        <RadioGroup
          name={id + '-mobile'}
          aria-labelledby={id}
          direction="vertical"
          optionClassName="cp-appearance__radio"
          size="l"
          value={mode}
          options={options}
          onUpdate={updateTheme}
        />
      </div>
      <Checkbox
        checked={highContrast}
        disabled={mode === 'system'}
        onUpdate={(checked) => {
          const next = checked ? mode + '-hc' : mode
          if (isThemePreference(next)) onTheme(next)
        }}
      >
        Повышенная контрастность
      </Checkbox>
    </section>
  )
}

const timeZones = [
  { value: 'source', content: 'По умолчанию' },
  { value: 'UTC', content: 'UTC' },
  ...Intl.supportedValuesOf('timeZone').map((zone) => ({
    value: zone,
    content: zone,
  })),
]

export function WorkspaceAppearance({
  onClose,
  theme,
  onTheme,
  timeZone,
  onTimeZone,
  available,
  selected,
  onSections,
  onRestart,
}: {
  onClose: () => void
  theme: ThemePreference
  onTheme: (theme: ThemePreference) => boolean
  timeZone: string
  onTimeZone: (timeZone: string) => boolean
  available: SectionId[]
  selected: SectionId[]
  onSections: (selected: SectionId[]) => boolean
  onRestart: (() => void) | undefined
}) {
  const id = useId()
  const timeId = useId()
  const [saveFailed, setSaveFailed] = useState(false)
  const options = timeZones.some(({ value }) => value === timeZone)
    ? timeZones
    : [...timeZones, { value: timeZone, content: timeZone }]
  return (
    <Dialog
      open
      onOpenChange={onClose}
      aria-labelledby={id}
      maxWidth="m"
      fullWidth
      contentOverflow="auto"
      hasCloseButton
      disableTransition
      modalClassName="cp-workspace-chrome cp-appearance-modal"
    >
      <Dialog.Header caption="Личные настройки" id={id} />
      <Dialog.Body>
        <div className="cp-preferences__stack">
          <WorkspaceTheme
            theme={theme}
            onTheme={(value) => {
              setSaveFailed(!onTheme(value))
            }}
          />
          <section className="cp-preferences__stack">
            <Text as="h2" variant="subheader-2" id={timeId}>
              Часовой пояс
            </Text>
            <Select
              aria-labelledby={timeId}
              filterable
              filterPlaceholder="Найти часовой пояс"
              options={options}
              value={[timeZone]}
              onUpdate={([value]) => {
                if (value === 'source' || isDisplayTimeZone(value)) {
                  setSaveFailed(!onTimeZone(value))
                }
              }}
            />
            <Text color="secondary">
              Для времени событий. Отчёты рассчитываются в часовом поясе отчёта.
            </Text>
          </section>
          {available.length > 0 && (
            <section className="cp-preferences__stack">
              <Text as="h2" variant="subheader-2">
                Разделы меню
              </Text>
              <WorkspaceSectionChoices
                label="Разделы меню"
                available={available}
                selected={selected}
                onChange={(value) => {
                  setSaveFailed(!onSections(value))
                }}
              />
            </section>
          )}
          <div className="cp-preferences__settings-links">
            <Link to="/account/security" onClick={onClose}>
              Способы входа
            </Link>
            <Link to={routePaths.about} onClick={onClose}>
              О craftPulse
            </Link>
          </div>
        </div>
      </Dialog.Body>
      {(saveFailed || onRestart) && (
        <div className="cp-preferences__footer">
          {saveFailed && (
            <Text color="danger" role="alert">
              Не удалось сохранить настройки на этом устройстве. Попробуйте ещё
              раз.
            </Text>
          )}
          {onRestart && (
            <Button aria-haspopup="dialog" onClick={onRestart}>
              Повторить первый запуск
            </Button>
          )}
        </div>
      )}
    </Dialog>
  )
}
