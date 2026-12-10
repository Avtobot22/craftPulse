import { Button } from '@gravity-ui/uikit'
import { technicalIdPattern } from '@/shared/config'
import {
  audiences,
  gitProfile,
  isRootProfile,
  noOwner,
  profileLabel,
  rootFieldId,
  wikiProfile,
} from '../model/root-set'
import type { RootFields as Fields } from '../model/root-set'
import { SingleSelect } from '@/shared/ui'

export function RootFields({
  index,
  fields,
  sourceName,
  issues,
  edit,
  remove,
}: {
  index: number
  fields: Fields
  sourceName?: string | undefined
  issues: ReadonlySet<string>
  edit: (field: keyof Fields, value: string) => void
  remove: () => void
}) {
  const wiki = fields.profile_id === wikiProfile
  const fieldProps = (name: keyof Fields) => ({
    id: rootFieldId(index, name),
    'aria-invalid': issues.has(rootFieldId(index, name)) || undefined,
    value: fields[name] ?? '',
  })
  const field = (name: keyof Fields) => ({
    ...fieldProps(name),
    onChange: (event: React.ChangeEvent<HTMLInputElement>) => {
      edit(name, event.target.value)
    },
  })
  const selectField = (name: keyof Fields) => ({
    ...fieldProps(name),
    onValueChange: (value: string) => {
      edit(name, value)
    },
  })
  return (
    <fieldset className="cp-surface cp-doc-roots__fields">
      <legend>Корень {index + 1}</legend>
      <label>
        Профиль проверки
        <SingleSelect
          {...selectField('profile_id')}
          required
          options={[
            { value: '', content: 'Выберите профиль' },
            ...(fields.profile_id && !isRootProfile(fields.profile_id)
              ? [
                  {
                    value: fields.profile_id,
                    content: fields.profile_id,
                    disabled: true,
                  },
                ]
              : []),
            ...[gitProfile, wikiProfile].map((profile) => ({
              value: profile,
              content: profileLabel(profile),
            })),
          ]}
        />
      </label>
      <label>
        {wiki ? 'Область Confluence (ID)' : 'Репозиторий (ID)'}
        <input
          {...field('area_id')}
          required
          pattern={technicalIdPattern}
          list={
            wiki ? 'documentation-wiki-areas' : 'documentation-repositories'
          }
          aria-describedby={
            sourceName ? rootFieldId(index, 'area_id') + '-name' : undefined
          }
        />
      </label>
      {sourceName && (
        <p id={rootFieldId(index, 'area_id') + '-name'}>{sourceName}</p>
      )}
      <label>
        {wiki ? 'Корневая страница (ID)' : 'Путь в репозитории'}
        <input
          {...field('path_prefix')}
          maxLength={wiki ? 255 : 1024}
          inputMode={wiki ? 'numeric' : undefined}
          pattern={wiki ? '[0-9]+' : undefined}
          placeholder={
            wiki
              ? 'Пусто для всего пространства'
              : 'Пусто для всего репозитория'
          }
        />
      </label>
      {wiki && (
        <p>
          Укажите ID области из подключения CraftPulse и номер страницы из
          ссылки Confluence.
        </p>
      )}
      <label>
        Владелец (ID)
        <input
          {...field('owner_person_id')}
          pattern={technicalIdPattern}
          list="documentation-owners"
          placeholder={noOwner}
        />
        {!fields.owner_person_id && <span>{noOwner}</span>}
      </label>
      <label>
        Аудитория
        <SingleSelect
          {...selectField('audience')}
          required
          options={[
            { value: '', content: 'Выберите аудиторию' },
            ...Object.entries(audiences).map(([value, label]) => ({
              value: value,
              content: label,
            })),
          ]}
        />
      </label>
      <div>
        <Button
          type="button"
          size="xl"
          aria-label={`Удалить корень ${String(index + 1)}`}
          onClick={remove}
        >
          Удалить
        </Button>
      </div>
    </fieldset>
  )
}
