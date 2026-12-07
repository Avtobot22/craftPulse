import { Alert, Button } from '@gravity-ui/uikit'
import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import {
  describeExceptionScope,
  invalidateExceptionViews,
} from '@/entities/exception'
import {
  ApiError,
  decideException,
  getException,
  readExceptionById,
} from '@/shared/api'
import type {
  ApiClient,
  ExceptionDecision,
  ExceptionDetail,
} from '@/shared/api'
import { contractLabel, technicalLabels } from '@/shared/config'
import { SingleSelect, ChangeConfirmationDialog } from '@/shared/ui'
import type { ChangeProposal } from '@/shared/ui'

type ReviewOutcome =
  { kind: 'saved'; data: ExceptionDetail } | { kind: 'stale' | 'conflict' }

export function ExceptionReview({
  api,
  exception,
  etag,
  refreshing,
  approve,
  reject,
  withdraw,
}: {
  api: ApiClient
  exception: ExceptionDetail
  etag: string | null
  refreshing: boolean
  approve: boolean
  reject: boolean
  withdraw: boolean
}) {
  const queries = useQueryClient()
  const [proposal, setProposal] = useState<
    ChangeProposal<ExceptionDecision> & { scope: string }
  >()
  const [notice, setNotice] = useState('')
  const [choice, setChoice] = useState<'approve' | 'reject' | ''>('')
  const [comment, setComment] = useState('')
  const version = exception.current_version

  function confirm(decision: ExceptionDecision['decision']) {
    if (!etag || refreshing) return
    setNotice('')
    const text = decision === 'withdraw' ? '' : comment.trim()
    setProposal({
      etag,
      scope: describeExceptionScope(version.scope),
      draft: { decision, ...(text ? { comment: text } : {}) },
      changes: [
        {
          label: `Версия ${String(version.version_no)}`,
          before: contractLabel(
            technicalLabels.exceptionVersionStatus,
            version.status,
          ),
          after: technicalLabels.reviewerDecision[decision],
        },
        ...(text
          ? [{ label: 'Комментарий', before: 'Не задан', after: text }]
          : []),
      ],
    })
  }

  const canReview = approve || reject
  const canSubmit = Boolean(etag && !refreshing)
  return (
    <>
      {notice && (
        <div role="alert">
          <Alert theme="warning" message={notice} />
        </div>
      )}
      {canReview && (
        <form
          className="cp-exceptions__review"
          onSubmit={(event) => {
            event.preventDefault()
            if (
              (choice === 'approve' && approve) ||
              (choice === 'reject' && reject)
            )
              confirm(choice)
            else setNotice('Выберите решение.')
          }}
        >
          <label>
            Решение ревьюера
            <SingleSelect
              value={choice}
              onValueChange={(selectedValue) => {
                const value = selectedValue
                setChoice(
                  value === 'approve' || value === 'reject' ? value : '',
                )
              }}
              options={[
                { value: '', content: 'Выберите решение' },
                ...(approve
                  ? [{ value: 'approve', content: 'Подтвердить' }]
                  : []),
                ...(reject ? [{ value: 'reject', content: 'Отклонить' }] : []),
              ]}
            />
          </label>
          <label>
            Комментарий (необязательно)
            <textarea
              rows={2}
              value={comment}
              maxLength={2000}
              onChange={(event) => {
                setComment(event.target.value)
              }}
            />
          </label>
          <Button
            type="submit"
            view="action"
            disabled={!canSubmit}
            onFocus={() => {}}
          >
            Проверить решение
          </Button>
        </form>
      )}
      {withdraw && (
        <Button
          view="outlined"
          disabled={!canSubmit}
          onClick={() => {
            confirm('withdraw')
          }}
        >
          Отозвать
        </Button>
      )}
      {(canReview || withdraw) && !etag && !refreshing && (
        <p role="status">Версия недоступна. Обновите карточку решения.</p>
      )}
      {proposal && (
        <ChangeConfirmationDialog
          title={`${technicalLabels.reviewerDecision[proposal.draft.decision]} версию решения`}
          scope={proposal.scope}
          consequences="Действие появится в истории решения."
          proposal={proposal}
          submit={async (attempt, signal): Promise<ReviewOutcome> => {
            try {
              const { data } = await decideException(
                api,
                exception.id,
                attempt.draft,
                attempt.etag,
                attempt.idempotencyKey,
                signal,
              )
              return { kind: 'saved', data }
            } catch (error) {
              if (error instanceof ApiError && error.problem?.status === 409)
                return { kind: 'conflict' }
              if (error instanceof ApiError && error.problem?.status === 412)
                return { kind: 'stale' }
              throw error
            }
          }}
          recheck={async (_attempt, reason, signal) => {
            await readExceptionById(api, exception.id, signal)
            return reason === 'uncertain'
              ? { kind: 'retryable' }
              : { kind: 'unknown' }
          }}
          onSaved={(outcome) => {
            if (outcome.kind === 'saved') {
              queries.setQueryData(getException(api, exception.id).queryKey, {
                data: outcome.data,
                etag: null,
              })
              setChoice('')
              setComment('')
            } else {
              setNotice(
                outcome.kind === 'conflict'
                  ? 'Решение уже в конечном состоянии.'
                  : 'Версия изменилась. Загружаем актуальное решение.',
              )
            }
            invalidateExceptionViews(queries)
          }}
          onValidation={() => {
            setNotice('Проверьте выбор решения и комментарий.')
          }}
          onRejected={(error) => {
            if (error.problem?.status !== 403) return false
            setNotice(
              'У вас нет права выполнить это действие в области решения.',
            )
            invalidateExceptionViews(queries)
            return true
          }}
          onClose={() => {
            setProposal(undefined)
          }}
        />
      )}
    </>
  )
}
