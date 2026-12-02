import { ShieldCheck } from '@gravity-ui/icons'
import { Button } from '@gravity-ui/uikit'
import { useRef } from 'react'
import { useSearchParams } from 'react-router'
import { findingProducerTitle, findingRuleTitle } from '@/entities/finding'
import type { ApiClient } from '@/shared/api'
import { PageHeading, InspectionBack } from '@/shared/ui'
import { readFindingSearch } from '../model/finding-search'
import { FindingFilters } from './finding-filters'
import { FindingResults } from './finding-results'
import './findings-page.css'

export function FindingsPage({ api }: { api: ApiClient }) {
  const [search, setSearch] = useSearchParams()
  const heading = useRef<HTMLHeadingElement>(null)
  const params = readFindingSearch(search)
  const hasRuleScope =
    params.producer !== undefined ||
    params.rule_id !== undefined ||
    params.open_only === true
  const formKey = JSON.stringify([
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
    for (const key of ['org_slug', 'team_id', 'limit']) {
      const value = search.get(key)
      if (value) next.set(key, value)
    }
    for (const [key, value] of values) next.set(key, value)
    if (params.producer) next.set('producer', params.producer)
    if (params.rule_id) next.set('rule_id', params.rule_id)
    if (params.open_only && !values.has('state')) next.set('open_only', 'true')
    heading.current?.focus()
    setSearch(next)
  }

  function clearRule() {
    const next = new URLSearchParams(search)
    for (const key of ['producer', 'rule_id', 'open_only', 'cursor'])
      next.delete(key)
    heading.current?.focus()
    setSearch(next)
  }

  return (
    <section className="cp-findings">
      <header>
        <PageHeading
          title="Находки кода и безопасности"
          icon={ShieldCheck}
          id="findings-heading"
          headingRef={heading}
        >
          Откройте правило, чтобы увидеть место, отчёт и доступные действия.
        </PageHeading>
        <InspectionBack />
      </header>
      {hasRuleScope && (
        <div className="cp-findings__rule-scope">
          <p>
            {[
              params.rule_id &&
                findingRuleTitle(params.finding_kind ?? '', params.rule_id),
              params.producer && findingProducerTitle(params.producer),
              params.open_only && 'Открытые и впервые замеченные',
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
          <Button size="m" onClick={clearRule}>
            Снять отбор по правилу
          </Button>
        </div>
      )}
      <FindingFilters api={api} key={formKey} params={params} apply={apply} />
      <FindingResults api={api} params={params} />
    </section>
  )
}
