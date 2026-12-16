import { ComponentDiscovery } from './component-discovery'
import { Button, TextInput } from '@gravity-ui/uikit'
import { useLayoutEffect, useState } from 'react'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router'
import type { SubmitEvent } from 'react'
import type { ApiClient, ApiResponse } from '@/shared/api'
import { routePaths } from '@/shared/config'
import {
  ChangeConfirmationDialog,
  FilterPanel,
  FilterRow,
  FormField,
  SingleSelect,
  UnsavedChangesDialog,
  useFilterSearch,
} from '@/shared/ui'
import type { Structure } from '../api/structure'
import { recordKey, readSelection, tabFor, tabs } from '../model/selection'
import {
  describeRow,
  editRow,
  noInterval,
  sections,
  statuses,
} from '../model/structure-draft'
import type {
  Draft,
  LinkSection,
  NamedSection,
  Section,
} from '../model/structure-draft'
import type { Issue } from '../model/structure-errors'
import { useStructureDraft } from '../model/use-structure-draft'
import { LinkTables } from './link-tables'
import type { Catalog } from './link-tables'
import { RecordEditor } from './record-editor'
import { StructureErrors } from './structure-errors'
import { fieldId } from './structure-fields'
import { StructureTable } from './structure-table'
import { OrganizationHeading } from './organization-heading'

export function StructureEditor({
  api,
  initial,
  storageKey,
  catalog,
  onSaved,
}: {
  api: ApiClient
  storageKey: string
  initial: ApiResponse<Structure>
  catalog: Catalog
  onSaved: (result: ApiResponse<Structure>) => void
}) {
  const [params, setParams] = useSearchParams()
  const state: unknown = useLocation().state
  const navigate = useNavigate()
  const listSearch = useFilterSearch()
  const filter = listSearch.search
  const [showArchived, setShowArchived] = useState(false)
  const [discardRequested, setDiscardRequested] = useState(false)
  const [scrollTarget, setScrollTarget] = useState<string>()
  const externalNames = new Map(
    [...catalog.areas, ...catalog.people].map(({ id, name }) => [id, name]),
  )
  const editor = useStructureDraft(
    api,
    initial,
    storageKey,
    (id) => externalNames.get(id) ?? id,
    onSaved,
  )
  const { draft, snapshot } = editor
  const { tab, section, index } = readSelection(params, draft)
  const records = new Map(
    (['teams', 'projects', 'services'] as const).flatMap((kind) =>
      draft[kind].map((row) => [row.id, { row, kind }] as const),
    ),
  )
  const hiddenAreas = new Set(
    [...draft.teams, ...draft.projects, ...draft.services]
      .filter((row) => row.status === 'archived' && !showArchived)
      .map((row) => row.id),
  )
  const servicesByArea = new Map<string, Set<string>>()
  for (const component of draft.components) {
    if (
      component.status !== 'confirmed' ||
      hiddenAreas.has(component.service_id) ||
      !component.service_id ||
      !component.repository_area_id
    )
      continue
    const serviceIds = servicesByArea.get(component.repository_area_id)
    if (serviceIds) serviceIds.add(component.service_id)
    else
      servicesByArea.set(
        component.repository_area_id,
        new Set([component.service_id]),
      )
  }
  const manifests = new Map(
    snapshot.data.components.flatMap((component) =>
      component.manifest ? [[component.id, component.manifest] as const] : [],
    ),
  )
  const nameOf = (id: string) =>
    records.get(id)?.row.name ?? externalNames.get(id) ?? (id || 'Не выбрано')

  function linkedName(id: string) {
    const record = records.get(id)
    const name = nameOf(id)
    if (!record || hiddenAreas.has(id)) return name
    const search = new URLSearchParams({
      tab: record.kind,
      section: record.kind,
      record: id,
    })
    return (
      <Link
        to={{ search: '?' + search.toString() }}
        state={state}
        preventScrollReset
      >
        {name}
      </Link>
    )
  }

  useLayoutEffect(() => {
    if (!scrollTarget) return
    const field = document.getElementById(scrollTarget)
    const target = field ?? document.getElementById(fieldId(section))
    target?.scrollIntoView({ block: 'nearest' })
  }, [scrollTarget, section, index])

  function select(nextSection: Section, record?: string, field?: string) {
    const next = new URLSearchParams({
      tab: tabFor(nextSection),
      section: nextSection,
    })
    if (record !== undefined) next.set('record', record)
    setParams(next, { preventScrollReset: true, state })
    const target = fieldId(nextSection, field)
    setScrollTarget(target)
  }

  function add<K extends Section>(
    kind: K,
    row: Draft[K][number],
    field: string,
  ) {
    const position = draft[kind].length
    editor.edit(editRow(draft, kind, position, row))
    select(kind, recordKey(row, position), field)
  }

  function addLink(
    kind: LinkSection,
    owner?: { kind: 'teams' | 'projects'; id: string },
  ) {
    const team_id = owner?.kind === 'teams' ? owner.id : ''
    const project_id = owner?.kind === 'projects' ? owner.id : ''
    if (kind === 'team_projects') {
      add(
        kind,
        { team_id, project_id, ...noInterval },
        team_id ? 'project_id' : 'team_id',
      )
    }
    if (kind === 'team_members')
      add(
        kind,
        { team_id, person_id: '', ...noInterval },
        team_id ? 'person_id' : 'team_id',
      )
    if (kind === 'project_areas')
      add(
        kind,
        { project_id, area_id: '', ...noInterval },
        project_id ? 'area_id' : 'project_id',
      )
  }

  function selectLink(kind: LinkSection, position: number) {
    select(
      kind,
      String(position),
      kind === 'project_areas' ? 'project_id' : 'team_id',
    )
  }

  function remove() {
    editor.edit(editRow(draft, section, index))
    const neighbor = draft[section][index + 1] ?? draft[section][index - 1]
    const position = index + 1 < draft[section].length ? index : index - 1
    select(section, neighbor ? recordKey(neighbor, position) : undefined)
  }

  function showIssue({ section, index, field }: Issue) {
    if (!section) return
    const row = index === undefined ? undefined : draft[section][index]
    select(
      section,
      row && index !== undefined ? recordKey(row, index) : undefined,
      field,
    )
  }

  const query = filter.toLocaleLowerCase()
  const matches = (text: string) => text.toLocaleLowerCase().includes(query)
  const ownerId =
    section === 'teams' || section === 'projects'
      ? draft[section][index]?.id
      : null
  const owner =
    ownerId && (section === 'teams' || section === 'projects')
      ? { kind: section, id: ownerId }
      : undefined
  const canAddComponent =
    catalog.areaProblem ??
    (!catalog.areas.length
      ? 'Источник не настроен'
      : !catalog.areas.some(({ kind }) => kind === 'repository')
        ? 'Подключите источник репозиториев'
        : !draft.services.some(({ id }) => id !== null)
          ? 'Сначала сохраните запись'
          : undefined)

  function namedList(kind: NamedSection) {
    return (
      <StructureTable
        key={kind + ':' + filter}
        title={sections[kind]}
        columns={['Имя', 'Статус']}
        activeIndex={section === kind ? index : undefined}
        onAdd={() => {
          add(kind, { id: null, name: '', status: 'active' }, 'name')
        }}
        empty={filter ? 'Ничего не найдено' : 'Записей пока нет'}
        rows={draft[kind].flatMap((row, position) => {
          if (
            !matches(row.name) ||
            (row.status === 'archived' && !showArchived)
          )
            return []
          const name = row.name || 'Без имени'
          return [
            {
              index: position,
              cells: [name, statuses[row.status]],
              actionLabel: 'Изменить ' + name,
              onEdit: () => {
                select(kind, recordKey(row, position), 'name')
              },
            },
          ]
        })}
      />
    )
  }

  function componentList(proposed: boolean) {
    return (
      <StructureTable
        key={String(proposed) + ':' + filter}
        title={proposed ? 'Предложения из манифестов' : 'Компоненты'}
        columns={[
          'Сервис',
          'Репозиторий',
          'Префикс пути',
          'Статус',
          ...(proposed ? ['Манифест и ревизия'] : []),
        ]}
        activeIndex={section === 'components' ? index : undefined}
        unavailable={proposed ? undefined : canAddComponent}
        onAdd={
          proposed
            ? undefined
            : () => {
                add(
                  'components',
                  {
                    id: null,
                    service_id: '',
                    repository_area_id: '',
                    path_prefix: '',
                    status: 'confirmed',
                    origin: 'manual',
                  },
                  'service_id',
                )
              }
        }
        rows={draft.components.flatMap((row, position) => {
          if (
            hiddenAreas.has(row.service_id) ||
            (row.status === 'proposed') !== proposed ||
            !matches(describeRow(row, nameOf))
          )
            return []
          const path = row.path_prefix || 'Весь репозиторий'
          const manifest = manifests.get(row.id ?? '')
          return [
            {
              index: position,
              cells: [
                linkedName(row.service_id),
                nameOf(row.repository_area_id),
                path,
                statuses[row.status],
                ...(proposed
                  ? [
                      manifest
                        ? manifest.path + ' · ' + manifest.revision.slice(0, 12)
                        : 'Происхождение не указано',
                    ]
                  : []),
              ],
              actionLabel: (proposed ? 'Исправить путь ' : 'Изменить ') + path,
              editText: proposed ? 'Исправить путь' : 'Изменить',
              actions: proposed && (
                <>
                  <Button
                    type="button"
                    view="flat"
                    aria-label={'Подтвердить ' + path}
                    disabled={Boolean(canAddComponent)}
                    onClick={() => {
                      editor.edit(
                        editRow(draft, 'components', position, {
                          ...row,
                          status: 'confirmed',
                        }),
                      )
                      select('components', recordKey(row, position), 'status')
                    }}
                  >
                    Подтвердить
                  </Button>
                  <Button
                    type="button"
                    view="flat"
                    aria-label={'Отклонить ' + path}
                    onClick={() => {
                      editor.edit(
                        editRow(draft, 'components', position, {
                          ...row,
                          status: 'rejected',
                        }),
                      )
                      select('components', recordKey(row, position), 'status')
                    }}
                  >
                    Отклонить
                  </Button>
                </>
              ),
              onEdit: () => {
                select('components', recordKey(row, position), 'path_prefix')
              },
            },
          ]
        })}
      />
    )
  }

  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    editor.openConfirmation()
  }

  function discard() {
    editor.discard()
    setDiscardRequested(false)
  }

  return (
    <>
      <OrganizationHeading
        items={tabs.map((item) => ({
          id: item.id,
          label: item.label,
          current: tab.id === item.id,
          onSelect: () => {
            listSearch.reset()
            select(item.section)
          },
        }))}
      />
      <FilterPanel
        label="Фильтры структуры"
        resetDisabled={!listSearch.value && !showArchived}
        onReset={() => {
          listSearch.reset()
          setShowArchived(false)
        }}
      >
        <FilterRow>
          {tab.id !== 'links' && (
            <FormField label="Поиск в списке">
              {(id) => (
                <TextInput
                  id={id}
                  value={listSearch.value}
                  onUpdate={listSearch.onUpdate}
                  hasClear
                />
              )}
            </FormField>
          )}
          <FormField label="Показывать">
            {(id) => (
              <SingleSelect
                id={id}
                value={showArchived ? 'all' : 'active'}
                options={[
                  { value: 'active', content: 'Только активные' },
                  { value: 'all', content: 'Все, включая архивные' },
                ]}
                onValueChange={(value) => {
                  setShowArchived(value === 'all')
                }}
              />
            )}
          </FormField>
        </FilterRow>
      </FilterPanel>
      {editor.recovery && (
        <section role="status">
          <p>{editor.recovery.message}</p>
          {editor.recovery.conflicts && (
            <ul>
              {editor.recovery.conflicts.map((item, index) => (
                <li key={index}>
                  {item.label} · {item.before} → {item.after}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
      <form className="cp-org" onSubmit={submit} noValidate>
        <StructureErrors issues={editor.issues} showIssue={showIssue} />
        <div className="cp-org__workspace">
          <div className="cp-org__lists">
            {tab.id === 'links' ? (
              <LinkTables
                hiddenAreas={hiddenAreas}
                draft={draft}
                selected={{ section, index }}
                catalog={catalog}
                nameOf={nameOf}
                linkedName={linkedName}
                servicesByArea={servicesByArea}
                onAdd={addLink}
                onSelect={selectLink}
              />
            ) : (
              namedList(tab.id)
            )}
            {tab.id === 'services' && (
              <>
                {componentList(false)}
                <ComponentDiscovery
                  api={api}
                  snapshot={editor.snapshot}
                  areas={catalog.areas}
                  dirty={editor.dirty}
                  accept={editor.accept}
                />
                {componentList(true)}
              </>
            )}
          </div>
          <RecordEditor
            manifestBound={
              section === 'components' &&
              manifests.has(draft.components[index]?.id ?? '')
            }
            draft={draft}
            section={section}
            index={index}
            catalog={catalog}
            issues={editor.issues}
            onChange={editor.edit}
            onRemove={remove}
          />
        </div>
        {owner && (
          <div className="cp-org__lists">
            <LinkTables
              hiddenAreas={hiddenAreas}
              draft={draft}
              selected={{ section, index }}
              catalog={catalog}
              nameOf={nameOf}
              linkedName={linkedName}
              servicesByArea={servicesByArea}
              owner={owner}
              onAdd={(kind) => {
                addLink(kind, owner)
              }}
              onSelect={selectLink}
            />
          </div>
        )}
        <div className="cp-surface cp-org__bar cp-org__actions">
          <div className="cp-org__version">
            {' '}
            <p role="status">
              Сохранённая версия структуры: {snapshot.data.version}
            </p>
            {editor.dirty && (
              <p>Изменения в черновике вступят в силу после подтверждения.</p>
            )}
            {!draft.teams.length && !draft.projects.length && (
              <p>Добавьте команду и проект, чтобы настроить срезы отчётов.</p>
            )}
          </div>
          <Button type="submit" view="normal" disabled={!editor.dirty}>
            Просмотреть изменения
          </Button>
          <Button
            disabled={!editor.dirty}
            onClick={() => {
              setDiscardRequested(true)
            }}
          >
            Отмена
          </Button>
        </div>
      </form>
      {editor.proposal && (
        <ChangeConfirmationDialog
          title="Подтвердить структуру организации"
          scope="Структура организации"
          consequences="Команды, проекты и подтверждённые компоненты задают срезы отчётов. Связи определяют области доступа."
          proposal={editor.proposal}
          wide
          submit={editor.submit}
          recheck={editor.recheck}
          onSaved={editor.accept}
          onValidation={editor.onValidation}
          onRejected={(error) => {
            if (error.kind !== 'forbidden') return false
            void navigate(routePaths.unavailable, { replace: true })
            return true
          }}
          onClose={editor.closeConfirmation}
        />
      )}
      <UnsavedChangesDialog
        formName="Структура организации"
        dirty={editor.dirty}
        confirmationOpen={Boolean(editor.proposal)}
        onDiscard={discard}
        allowSearchChanges
        discardRequested={discardRequested}
        onKeepEditing={() => {
          setDiscardRequested(false)
        }}
      />
    </>
  )
}
