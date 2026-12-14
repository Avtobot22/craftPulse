import { ChevronDown } from '@gravity-ui/icons'
import { Icon, Label, Text } from '@gravity-ui/uikit'
import { generatePath, useOutletContext, useSearchParams } from 'react-router'
import {
  describeExceptionScope,
  ExceptionPeriod,
  exceptionStatus,
  formatExceptionDate,
} from '@/entities/exception'
import { isStrongETag } from '@/shared/api'
import type {
  ApiClient,
  ApiResponse,
  ExceptionDetail,
  ExceptionVersion,
} from '@/shared/api'
import type { CurrentUser } from '@/shared/auth'
import { contractLabel, routePaths, technicalLabels } from '@/shared/config'
import {
  EventJournal,
  DataTable,
  HistoryDisclosure,
  InspectionLink,
  EmptyState,
} from '@/shared/ui'
import { ExceptionReview } from './exception-review'

export function ExceptionHistory({
  api,
  resource,
  refreshing,
  asOf,
}: {
  api: ApiClient
  resource: ApiResponse<ExceptionDetail>
  refreshing: boolean
  asOf: number
}) {
  const currentUser = useOutletContext<CurrentUser>()
  const [search] = useSearchParams()
  const { data, etag } = resource
  const current = data.current_version
  const versions = [current, ...data.versions].sort(
    (a, b) => b.version_no - a.version_no,
  )
  const active =
    data.state === 'active'
      ? versions.find(
          (version) =>
            version.status === 'approved' &&
            Date.parse(version.effective_from) <= asOf &&
            Date.parse(version.expires_at) > asOf,
        )
      : undefined
  const expired =
    data.state === 'expired' ||
    (data.state === 'active' &&
      !active &&
      Date.parse(current.expires_at) <= asOf)
  const state = expired
    ? 'expired'
    : data.state === 'active' && !active
      ? current.status === 'rejected' || current.status === 'withdrawn'
        ? current.status
        : 'pending'
      : data.state
  const isAuthor = current.author_user_id === currentUser.user.id
  const local =
    !current.external_authority && current.decision_type !== 'bypass'
  const manageable = local && currentUser.actions.includes('exceptions.manage')
  const actionable = local && !expired && Date.parse(current.expires_at) > asOf
  const pending = current.status === 'pending'
  const mayReview =
    actionable && pending && currentUser.actions.includes('exceptions.review')
  const mayWithdraw =
    actionable &&
    manageable &&
    isAuthor &&
    (pending || current.status === 'approved')

  return (
    <>
      <section className="cp-surface cp-detail-panel">
        <Text as="h2" variant="header-2" tabIndex={-1}>
          {state === 'pending' && current.status === 'approved'
            ? 'Начало действия ещё не наступило'
            : exceptionStatus(state)}
        </Text>
        {current.external_authority && (
          <p>Источник решения: {current.external_authority}</p>
        )}
        <div className="cp-exceptions__versions">
          {active && (
            <VersionCard
              title={`Действующая версия ${String(active.version_no)}`}
              version={active}
            />
          )}
          {pending && !expired && (
            <VersionCard
              title={`Ожидающая версия ${String(current.version_no)}`}
              version={current}
            />
          )}
          {(expired || !pending) && !active && (
            <VersionCard
              title={`Текущая версия ${String(current.version_no)}`}
              version={current}
              expired={expired}
            />
          )}
        </div>
        {manageable && (
          <InspectionLink
            id="exception-extend"
            to={{
              pathname: generatePath(routePaths.exceptionExtend, {
                exceptionId: data.id,
              }),
              search: search.toString(),
            }}
          >
            Продлить
          </InspectionLink>
        )}
        <ExceptionReview
          api={api}
          exception={data}
          etag={isStrongETag(etag) ? etag : null}
          refreshing={refreshing}
          approve={mayReview && !(isAuthor && current.approval_required)}
          reject={mayReview}
          withdraw={mayWithdraw}
        />
      </section>
      <section className="cp-surface cp-detail-panel">
        <Text as="h2" variant="header-2">
          Версии
        </Text>
        <ul className="cp-exceptions__list">
          {versions.map((version) => (
            <li key={version.version_no}>
              <HistoryDisclosure
                disclosureId={`exception-version-${String(version.version_no)}`}
              >
                <summary className="cp-exceptions__version-summary">
                  <Icon
                    className="cp-exceptions__version-chevron"
                    data={ChevronDown}
                    size={16}
                  />
                  <Text variant="subheader-1">Версия {version.version_no}</Text>
                  <span className="cp-exceptions__version-meta">
                    {version.version_no === current.version_no && (
                      <Label theme="info">Последняя</Label>
                    )}
                    <Label>
                      {contractLabel(
                        technicalLabels.exceptionVersionStatus,
                        version.status,
                      )}
                    </Label>
                    {version.status === 'approved' &&
                      Date.parse(version.expires_at) <= asOf && (
                        <Text color="secondary" variant="caption-2">
                          Срок истёк{' '}
                          <time dateTime={version.expires_at}>
                            {formatExceptionDate(version.expires_at)}
                          </time>
                        </Text>
                      )}
                  </span>
                </summary>
                <VersionCard
                  version={version}
                  expired={Date.parse(version.expires_at) <= asOf}
                />
              </HistoryDisclosure>
            </li>
          ))}
        </ul>
      </section>
      <section className="cp-surface cp-detail-panel">
        <Text as="h2" variant="header-2">
          Переходы
        </Text>
        {data.transitions.length ? (
          <EventJournal
            id={'transitions-' + data.id}
            label="Изменения решения"
            disclosure="Таблица переходов"
            entries={data.transitions.map((e, i) => ({
              id: String(i),
              at: e.occurred_at,
              state: contractLabel(
                technicalLabels.exceptionVersionStatus,
                e.status,
              ),
              title: 'Версия ' + String(e.version_no),
              note: 'Автор · ' + e.actor_user_id,
            }))}
          >
            <DataTable label="Переходы между состояниями">
              <thead>
                <tr>
                  <th scope="col">Версия</th>
                  <th scope="col">Состояние</th>
                  <th scope="col">Кто изменил</th>
                  <th scope="col">Когда</th>
                </tr>
              </thead>
              <tbody>
                {[...data.transitions]
                  .sort(
                    (a, b) =>
                      Date.parse(b.occurred_at) - Date.parse(a.occurred_at),
                  )
                  .map((event, index) => (
                    <tr key={index}>
                      <th scope="row">{event.version_no}</th>
                      <td>
                        <Label>
                          {contractLabel(
                            technicalLabels.exceptionVersionStatus,
                            event.status,
                          )}
                        </Label>
                      </td>
                      <td>{event.actor_user_id}</td>
                      <td>
                        <time dateTime={event.occurred_at}>
                          {formatExceptionDate(event.occurred_at)}
                        </time>
                      </td>
                    </tr>
                  ))}
              </tbody>
            </DataTable>
          </EventJournal>
        ) : (
          <EmptyState title="Переходов пока нет." />
        )}
      </section>
    </>
  )
}

function VersionCard({
  version,
  title,
  expired,
}: {
  version: ExceptionVersion
  title?: string
  expired?: boolean
}) {
  return (
    <div className="cp-exceptions__version">
      {title && (
        <Text as="h3" variant="subheader-2">
          {title}
        </Text>
      )}
      <div>
        <Label>
          {contractLabel(
            technicalLabels.exceptionDecisionType,
            version.decision_type,
          )}
        </Label>
      </div>
      <p>{version.reason}</p>
      <p>{describeExceptionScope(version.scope)}</p>
      <p>Автор: {version.author_user_id}</p>
      <ExceptionPeriod
        start={version.effective_from}
        end={version.expires_at}
        expired={expired ?? false}
      />
    </div>
  )
}
