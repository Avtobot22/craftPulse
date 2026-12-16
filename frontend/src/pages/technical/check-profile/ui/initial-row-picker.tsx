import { Button } from '@gravity-ui/uikit'
import { useId, useState } from 'react'
import type { CheckProfileOptions } from '@/shared/api'
import { analysisKinds, catalogProfiles, rowKey } from '../model/matrix'
import type { ProfileRow } from '../model/matrix'
import { SingleSelect, EmptyState } from '@/shared/ui'

export function InitialRowPicker({
  options,
  entries,
  onAdd,
}: {
  options: CheckProfileOptions
  entries: readonly ProfileRow[]
  onAdd: (row: ProfileRow) => void
}) {
  const [selectedComponent, setSelectedComponent] = useState('')
  const [inputLanguage, setInputLanguage] = useState('')
  const [selectedKind, setSelectedKind] =
    useState<ProfileRow['analysis_kind']>()
  const languageId = useId()
  const component =
    options.components.find(({ id }) => id === selectedComponent) ??
    options.components[0]
  if (!component)
    return <EmptyState title="У проекта пока нет подтверждённых компонентов." />
  if (!options.profiles.length)
    return <EmptyState title="В каталоге пока нет профилей проверок." />

  const component_id = component.id
  const language = inputLanguage.trim()
  const profilesFor = catalogProfiles(options)
  const languages = [
    ...new Set(options.profiles.flatMap(({ languages }) => languages)),
  ]
  const existing = new Set(entries.map(rowKey))
  const available = analysisKinds.flatMap((analysis_kind) => {
    const scope = { component_id, language, analysis_kind }
    if (existing.has(rowKey(scope))) return []
    const builtin = profilesFor(scope, 'builtin')[0]
    const profile_id = builtin ?? profilesFor(scope, 'import')[0]
    if (!profile_id) return []
    const row: ProfileRow = {
      ...scope,
      profile_id,
      mode: builtin ? 'builtin' : 'import',
    }
    return [row]
  })
  const row =
    available.find(({ analysis_kind }) => analysis_kind === selectedKind) ??
    available[0]
  return (
    <fieldset className="cp-surface cp-check-matrix__row-picker">
      <legend>Новая строка матрицы</legend>
      <label>
        Компонент
        <SingleSelect
          value={component_id}
          onValueChange={(value) => {
            setSelectedComponent(value)
          }}
          options={options.components.map(({ id, path_prefix }) => ({
            value: id,
            content: `${path_prefix || 'Корень репозитория'}, ${id}`,
          }))}
        />
      </label>
      <label>
        Язык
        <input
          value={inputLanguage}
          onChange={(event) => {
            setInputLanguage(event.currentTarget.value)
          }}
          maxLength={32}
          list={languageId}
          placeholder="Без языка"
        />
      </label>
      <datalist id={languageId}>
        {languages.map((value) => (
          <option value={value} key={value} />
        ))}
      </datalist>
      <label>
        Вид анализа
        <SingleSelect
          value={row?.analysis_kind ?? ''}
          onValueChange={(selectedValue) => {
            const value = selectedValue
            setSelectedKind(analysisKinds.find((kind) => kind === value))
          }}
          disabled={!row}
          options={[
            ...(!row ? [{ value: '', content: 'Нет доступных видов' }] : []),
            ...available.map(({ analysis_kind }) => ({
              value: analysis_kind,
              content: analysis_kind,
            })),
          ]}
        />
      </label>
      <Button
        type="button"
        disabled={!row}
        onClick={() => {
          if (row) onAdd(row)
        }}
      >
        Добавить строку
      </Button>
    </fieldset>
  )
}
