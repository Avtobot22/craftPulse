import { Display, Moon, Sun } from '@gravity-ui/icons'
import {
  Checkbox,
  Dialog,
  Icon,
  RadioGroup,
  SegmentedRadioGroup,
  Text,
} from '@gravity-ui/uikit'
import { useId } from 'react'
import type { RefObject } from 'react'
import { Link } from 'react-router'
import { routePaths, selectTheme, useThemePreference } from '@/shared/config'

const appearances = [
  { value: 'system', label: 'Системная', icon: Display },
  { value: 'light', label: 'Светлая', icon: Sun },
  { value: 'dark', label: 'Тёмная', icon: Moon },
] as const

function WorkspaceTheme() {
  const id = useId()
  const theme = useThemePreference()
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
    selectTheme(highContrast && value !== 'system' ? value + '-hc' : value)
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
          selectTheme(checked ? mode + '-hc' : mode)
        }}
      >
        Повышенная контрастность
      </Checkbox>
    </section>
  )
}

export function WorkspaceAppearance({
  open,
  onOpenChange,
  opener,
  onNavigate,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  opener: RefObject<HTMLButtonElement | null>
  onNavigate?: () => void
}) {
  const id = useId()
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      returnFocus={opener}
      aria-labelledby={id}
      maxWidth="m"
      fullWidth
      hasCloseButton
      disableTransition
      modalClassName="cp-workspace-chrome cp-appearance-modal"
    >
      <Dialog.Header caption="Настройки" id={id} />
      <Dialog.Body>
        <WorkspaceTheme />
        <Link to={routePaths.about} onClick={onNavigate}>
          О craftPulse
        </Link>
      </Dialog.Body>
    </Dialog>
  )
}
