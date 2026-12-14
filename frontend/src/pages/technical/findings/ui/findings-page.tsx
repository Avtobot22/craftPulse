import { ShieldCheck } from '@gravity-ui/icons'
import { Button } from '@gravity-ui/uikit'
import { useState } from 'react'
import { useOutletContext } from 'react-router'
import { FilterPresets } from '@/features/filter-presets'
import { findingProducerTitle, findingRuleTitle } from '@/entities/finding'
import type { ApiClient } from '@/shared/api'
import type { CurrentUser } from '@/shared/auth'
import type { TeamReportScope } from '@/shared/config'
import {
  findingPresetFilters,
  validateFindingPreset,
} from '../model/finding-presets'
import {
  useInspectionSearchParams,
  SingleSelect,
  PageHeading,
  InspectionBack,
  SectionNavigation,
} from '@/shared/ui'
import { readFindingSearch, scopeFilterKeys } from '../model/finding-search'
import { FindingFilters } from './finding-filters'
import { FindingResults } from './finding-results'
import './findings-page.css'

export function FindingsPage({ api }: { api: ApiClient }) {
  const current = useOutletContext<CurrentUser & TeamReportScope>()
  const [search, setSearch] = useInspectionSearchParams()
  const [presetApplied, setPresetApplied] = useState(0)
  const params = readFindingSearch(search)
  const hasRuleScope =
    params.producer !== undefined ||
    params.rule_id !== undefined ||
    params.open_only === true
  const formKey = JSON.stringify([
    presetApplied,
    params.component_id,
    params.project_id,
    params.service_id,
    params.finding_kind,
    params.state,
    params.open_only,
    params.producer,
    params.rule_id,
    params.severity,
    params.sort,
  ])

  function apply(values: URLSearchParams) {
    const next = new URLSearchParams()
    for (const key of [
      'org_slug',
      'team_id',
      'project_id',
      'service_id',
      'limit',
      'history_days',
      'view',
    ]) {
      const value = search.get(key)
      if (value) next.set(key, value)
    }
    for (const [key, value] of values) next.set(key, value)
    if (params.producer) next.set('producer', params.producer)
    if (params.rule_id) next.set('rule_id', params.rule_id)
    if (params.open_only && !values.has('state')) next.set('open_only', 'true')
    if (!scopeFilterKeys.some((key) => next.has(key)))
      next.delete('history_days')
    setSearch(next)
  }

  function clearRule() {
    const next = new URLSearchParams(search)
    for (const key of ['producer', 'rule_id', 'open_only', 'cursor'])
      next.delete(key)
    setSearch(next)
  }

  return (
    <section className="cp-findings">
      <PageHeading
        actions={
          <FilterPresets
            current={current}
            page="findings"
            teamId={search.get('team_id') ?? ''}
            search={search}
            capture={findingPresetFilters(params)}
            validate={(filters, signal) =>
              validateFindingPreset(api, current, filters, signal)
            }
            onApply={(filters) => {
              setPresetApplied((count) => count + 1)
              const result = new URLSearchParams(filters)
              for (const name of ['org_slug', 'team_id', 'limit', 'view']) {
                const value = search.get(name)
                if (value) result.set(name, value)
              }
              setSearch(result, { preventScrollReset: true })
            }}
          />
        }
        title="Находки кода и безопасности"
        icon={ShieldCheck}
        id="findings-heading"
        description="Замечания автоматических проверок, связанные правила и исключения."
        footer={
          <SectionNavigation label="Возврат">
            <InspectionBack outlined />
          </SectionNavigation>
        }
      />
      <FindingFilters
        api={api}
        key={formKey}
        params={params}
        apply={apply}
        reset={() => {
          const next = new URLSearchParams(search)
          for (const key of [
            'finding_kind',
            'state',
            'severity',
            'component_id',
            'sort',
            'history_days',
            'cursor',
            'producer',
            'rule_id',
            'open_only',
          ])
            next.delete(key)
          setPresetApplied((count) => count + 1)
          setSearch(next, { preventScrollReset: true })
        }}
        context={
          hasRuleScope && (
            <div className="cp-findings__rule-scope">
              <p>
                {[
                  params.rule_id &&
                    findingRuleTitle(params.finding_kind ?? '', params.rule_id),
                  params.producer && findingProducerTitle(params.producer),
                  params.open_only && 'Открытые и впервые замеченные',
                ]
                  .filter(Boolean)
                  .join(', ')}
              </p>
              <Button size="m" onClick={clearRule}>
                Снять отбор по правилу
              </Button>
            </div>
          )
        }
        history={
          scopeFilterKeys.some((key) => params[key] !== undefined) ? (
            <div className="cp-form-field cp-findings__history">
              <label htmlFor="findings-history-days">Период истории</label>
              <SingleSelect
                id="findings-history-days"
                value={params.history_days ?? ''}
                onValueChange={(value) => {
                  const next = new URLSearchParams(search)
                  const days = value
                  next.delete('cursor')
                  if (days) next.set('history_days', days)
                  else next.delete('history_days')
                  setSearch(next)
                }}
                options={[
                  { value: '', content: 'Выберите период' },
                  ...[30, 90, 365].map((days) => ({
                    value: days,
                    content: `${String(days)} дней`,
                  })),
                  ...(params.history_days &&
                  ![30, 90, 365].includes(params.history_days)
                    ? [
                        {
                          value: params.history_days,
                          content: `${String(params.history_days)} дн.`,
                        },
                      ]
                    : []),
                ]}
              />
            </div>
          ) : null
        }
      />
      <FindingResults api={api} params={params} />
    </section>
  )
}
