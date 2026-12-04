import { Button } from '@gravity-ui/uikit'
import { useQueryClient } from '@tanstack/react-query'
import { useRef, useState } from 'react'
import { generatePath, useSearchParams } from 'react-router'
import { ActivityTime, SourceLink } from '@/entities/activity'
import { confirmFinding, getFinding, readFindingById } from '@/shared/api'
import type { ApiClient } from '@/shared/api'
import { contractLabel, routePaths, technicalLabels } from '@/shared/config'
import { ChangeConfirmationDialog, InspectionLink } from '@/shared/ui'
import type { FindingDetail } from '../model/finding-links'

const triageStates = {
  open: 'Открыта',
  resolved: 'Исправлена',
  accepted_risk: 'Принят риск',
  false_positive: 'Ложное срабатывание',
  not_applicable: 'Не применимо',
  accepted: 'Принято',
  rejected: 'Отклонено',
  underReview: 'На рассмотрении',
  suppressed: 'Подавлено',
}

export function FindingDecisions({
  finding,
  api,
}: {
  finding: FindingDetail
  api: ApiClient
}) {
  const { external_triage, exceptions, confirmation } = finding
  const [search] = useSearchParams()
  const historySearch = new URLSearchParams(search)
  historySearch.set('origin_finding', finding.id)
  return (
    <>
      <section>
        <h2>Решения craftPulse</h2>
        {confirmation && (
          <p>
            Находка подтверждена ·{' '}
            <ActivityTime instant={confirmation.occurred_at} />
          </p>
        )}
        {finding.actions.includes('confirm_finding') && (
          <ConfirmAction key={finding.report.id} api={api} finding={finding} />
        )}
        {exceptions.length ? (
          <ul>
            {exceptions.map(({ exception_id, state, expires_at }) => (
              <li key={exception_id}>
                {contractLabel(technicalLabels.exceptionState, state)}
                {' · Срок: '}
                <ActivityTime instant={expires_at} />
                {' · '}
                <InspectionLink
                  id={`finding-exception-${exception_id}`}
                  to={{
                    pathname: generatePath(routePaths.exceptions, {
                      exceptionId: exception_id,
                    }),
                    search: historySearch.toString(),
                  }}
                >
                  История решения
                </InspectionLink>
              </li>
            ))}
          </ul>
        ) : !confirmation ? (
          <p>Решений пока нет.</p>
        ) : null}
      </section>
      <section>
        <h2>Внешний триаж</h2>
        {external_triage.length ? (
          <ul>
            {external_triage.map(({ authority, state, source_url }, index) => (
              <li key={`${authority}-${String(index)}`}>
                <SourceLink url={source_url}>{authority}</SourceLink>
                {' · '}
                {contractLabel(triageStates, state)}
              </li>
            ))}
          </ul>
        ) : (
          <p>Данные внешнего триажа отсутствуют.</p>
        )}
      </section>
    </>
  )
}

function ConfirmAction({
  api,
  finding,
}: {
  api: ApiClient
  finding: FindingDetail
}) {
  const client = useQueryClient()
  const opener = useRef<HTMLButtonElement>(null)
  const [dialog, setDialog] = useState(false)
  const [invalid, setInvalid] = useState(false)
  return (
    <>
      <Button
        ref={opener}
        onClick={() => {
          setInvalid(false)
          setDialog(true)
        }}
      >
        Подтвердить находку
      </Button>
      {invalid && (
        <p role="alert">Обновите карточку и проверьте текущий отчёт.</p>
      )}
      {dialog && (
        <ChangeConfirmationDialog
          title="Подтвердить находку"
          scope={finding.rule_id}
          consequences="Подтверждение появится в истории триажа. Находка останется открытой."
          initialWrite
          openerRef={opener}
          proposal={{
            etag: '',
            baseline: { label: 'Отчёт', value: finding.report.id },
            changes: [
              {
                label: 'Решение',
                before: 'Нет подтверждения',
                after: 'Находка подтверждена',
              },
            ],
            draft: finding.report.id,
          }}
          submit={async (attempt, signal) =>
            (
              await confirmFinding(
                api,
                finding.id,
                attempt.draft,
                attempt.idempotencyKey,
                signal,
              )
            ).data
          }
          recheck={async (attempt, reason, signal) => {
            const { data } = await readFindingById(api, finding.id, signal)
            if (data.confirmation?.report_id === attempt.draft)
              return { kind: 'applied', result: data.confirmation }
            return reason === 'uncertain' && data.report.id === attempt.draft
              ? { kind: 'retryable' }
              : { kind: 'unknown' }
          }}
          onSaved={(confirmation) => {
            setDialog(false)
            client.setQueryData(
              getFinding(api, finding.id).queryKey,
              (previous) =>
                previous && {
                  ...previous,
                  confirmation,
                  actions: previous.actions.filter(
                    (action) => action !== 'confirm_finding',
                  ),
                },
            )
            void client.invalidateQueries({ queryKey: ['findings', 'pages'] })
            void client.invalidateQueries({ queryKey: ['findings', 'list'] })
          }}
          onValidation={() => {
            setInvalid(true)
          }}
          onClose={() => {
            setDialog(false)
          }}
        />
      )}
    </>
  )
}
