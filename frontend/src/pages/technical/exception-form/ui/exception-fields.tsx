import { Text, TextArea } from '@gravity-ui/uikit'
import { describeExceptionScope } from '@/entities/exception'
import { technicalLabels } from '@/shared/config'
import { FormField, SingleSelect } from '@/shared/ui'
import {
  decisionTypes,
  fieldNames,
  maxReasonLength,
} from '../model/exception-draft'
import type {
  ExceptionFields as Fields,
  FormIssues,
  ScopeOption,
} from '../model/exception-draft'

export function ExceptionFields({
  fields,
  scopes,
  issues,
  edit,
}: {
  fields: Fields
  scopes: ScopeOption[]
  issues: FormIssues
  edit: (patch: Partial<Fields>) => void
}) {
  const selected = scopes[fields.scopeIndex]
  const acceptedRisk = fields.type === 'accepted_risk'

  return (
    <>
      <div className="cp-exception-form__fields">
        <FormField
          id="decision_type"
          label={fieldNames.decision_type}
          error={issues.decision_type}
        >
          {(id, error) => (
            <>
              <SingleSelect
                id={id}
                value={fields.type}
                aria-invalid={Boolean(error)}
                aria-describedby={
                  [acceptedRisk && 'decision-help', error]
                    .filter(Boolean)
                    .join(' ') || undefined
                }
                onValueChange={(type) => {
                  edit({ type })
                }}
                options={[
                  { value: '', content: 'Выберите тип' },
                  ...decisionTypes.map((type) => ({
                    value: type,
                    content: technicalLabels.exceptionDecisionType[type],
                  })),
                ]}
              />
              {acceptedRisk && (
                <Text
                  as="p"
                  variant="caption-2"
                  color="secondary"
                  id="decision-help"
                >
                  Находка останется в истории с отметкой о принятии риска.
                </Text>
              )}
            </>
          )}
        </FormField>
        <FormField id="scope" label={fieldNames.scope} error={issues.scope}>
          {(id, error) => (
            <SingleSelect
              id={id}
              value={fields.scopeIndex}
              aria-invalid={Boolean(error)}
              aria-describedby={error}
              onValueChange={(value) => {
                edit({ scopeIndex: Number(value) })
              }}
              options={scopes.map(({ label }, index) => ({
                value: index,
                content: label,
              }))}
            />
          )}
        </FormField>
        {selected && (
          <details className="cp-exception-form__scope">
            <summary>Состав области</summary>
            <Text as="p" color="secondary">
              {describeExceptionScope(selected.value)}
            </Text>
          </details>
        )}
      </div>
      <FormField id="reason" label={fieldNames.reason} error={issues.reason}>
        {(id, error) => (
          <>
            <TextArea
              id={id}
              size="xl"
              value={fields.reason}
              rows={4}
              {...(error ? { validationState: 'invalid' } : {})}
              controlProps={{
                'aria-invalid': Boolean(error),
                'aria-describedby': error
                  ? 'reason-length ' + error
                  : 'reason-length',
              }}
              onUpdate={(reason) => {
                edit({ reason })
              }}
            />
            <Text
              id="reason-length"
              variant="caption-2"
              color="secondary"
              className="cp-exception-form__counter"
            >
              {Array.from(fields.reason).length} / {maxReasonLength}
            </Text>
          </>
        )}
      </FormField>
      <fieldset className="cp-exception-form__period">
        <Text as="legend" variant="subheader-2">
          Срок действия
        </Text>
        <Text as="p" color="secondary" id="exception-timezone">
          Даты указаны в вашем часовом поясе.
        </Text>
        <div className="cp-exception-form__fields">
          <FormField
            id="effective_from"
            label={fieldNames.effective_from}
            error={issues.effective_from}
          >
            {(id, error) => (
              <input
                className="cp-form-field__calendar"
                id={id}
                type="datetime-local"
                value={fields.start}
                aria-invalid={Boolean(error)}
                aria-describedby={
                  error ? 'exception-timezone ' + error : 'exception-timezone'
                }
                onChange={(event) => {
                  edit({ start: event.currentTarget.value })
                }}
              />
            )}
          </FormField>
          <FormField
            id="expires_at"
            label={fieldNames.expires_at}
            error={issues.expires_at}
          >
            {(id, error) => (
              <input
                className="cp-form-field__calendar"
                id={id}
                type="datetime-local"
                value={fields.end}
                aria-invalid={Boolean(error)}
                aria-describedby={
                  error ? 'exception-timezone ' + error : 'exception-timezone'
                }
                onChange={(event) => {
                  edit({ end: event.currentTarget.value })
                }}
              />
            )}
          </FormField>
        </div>
      </fieldset>
    </>
  )
}
