import { Button } from '@gravity-ui/uikit'
import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import type { SubmitEvent } from 'react'
import { generatePath, useNavigate } from 'react-router'
import { getConnection, isStrongETag } from '@/shared/api'
import type { ApiClient, ApiResponse } from '@/shared/api'
import { routePaths } from '@/shared/config'
import { PendingStatus, UnsavedChangesDialog, EmptyState } from '@/shared/ui'
import {
  canActivateConnection,
  useConnectionProbe,
} from '../api/use-connection-probe'
import { useSaveConnection } from '../api/use-save-connection'
import type { ConnectionWrite } from '../api/use-save-connection'
import {
  connectionChanges,
  connectionDraft,
  newScope,
  scopeInputs,
  scopeKinds,
} from '../model/connection-draft'
import type {
  Adapter,
  Connection,
  ConnectionDraft,
  Credentials,
} from '../model/connection-draft'
import { editablePaths, formIssues } from '../model/connection-issues'
import type { Issue } from '../model/connection-issues'
import { ActivationDialog } from './activation-dialog'
import { ConnectionProbePanel } from './connection-probe-panel'
import { ConnectionDialog } from './connection-dialog'
import { ConnectionErrorSummary } from './connection-error-summary'
import {
  CredentialFields,
  InputField,
  SourceAdapter,
} from './connection-fields'
import { ScopeSection } from './scope-fields'

export function ConnectionEditor({
  api,
  adapters,
  initial,
}: {
  api: ApiClient
  adapters: Adapter[]
  initial: ApiResponse<Connection> | undefined
}) {
  const cache = useQueryClient()
  const navigate = useNavigate()
  const [emptyDraft] = useState(() => connectionDraft())
  const [baseline, setBaseline] = useState(initial)
  const [draft, setDraft] = useState(() => connectionDraft(initial?.data))
  const [credentials, setCredentials] = useState<Credentials>({})
  const [replacing, setReplacing] = useState(false)
  const [issues, setIssues] = useState<readonly Issue[]>([])
  const [dialog, setDialog] = useState<'draft' | 'conflict' | 'activation'>()
  const [reloading, setReloading] = useState(false)
  const [reloadFailed, setReloadFailed] = useState(false)
  const [uncertainWrite, setUncertainWrite] = useState<'create' | 'rotation'>()
  const createUncertain = uncertainWrite === 'create'
  const rotationUncertain = uncertainWrite === 'rotation'
  const [createdId, setCreatedId] = useState<string>()
  const [saved, setSaved] = useState(false)
  const form = useRef<HTMLFormElement>(null)
  const sending = useRef(false)
  const probe = useConnectionProbe(api, baseline)
  const mutation = useSaveConnection(api)

  const connection = baseline?.data
  const adapter = adapters.find(({ provider }) => provider === draft.provider)
  const kinds = scopeKinds(adapter)
  const changes = connectionChanges(
    draft,
    connection ? connectionDraft(connection) : emptyDraft,
  )
  const pendingCredentials = Object.keys(credentials).length > 0
  const dirty =
    !createdId &&
    (Object.values(changes).some(Boolean) ||
      (!connection && Boolean(draft.provider)) ||
      pendingCredentials)
  const editingCredentials = !connection || replacing
  const busy = mutation.isPending || reloading || Boolean(probe.pending)
  const readonly = Boolean(
    connection && (connection.adapter_kind !== 'builtin' || !adapter),
  )

  useEffect(() => {
    if (createdId)
      void navigate(
        generatePath(routePaths.connectionDetail, { connectionId: createdId }),
        { replace: true },
      )
  }, [createdId, navigate])

  function edit(next: ConnectionDraft) {
    probe.invalidate()
    setDraft(next)
    setIssues([])
    setSaved(false)
  }

  function reset(response: ApiResponse<Connection> | undefined) {
    setBaseline(response)
    edit(connectionDraft(response?.data))
    setReplacing(false)
    setCredentials({})
  }

  function showConflict() {
    setDialog('conflict')
  }

  function prepareWrite(): ConnectionWrite | undefined {
    const errors = formIssues(
      draft,
      adapter,
      editingCredentials ? credentials : undefined,
    )
    if (connection && replacing && !pendingCredentials && !errors.length)
      errors.push({
        field: '/credentials',
        message: 'Введите новые учётные данные',
      })
    setIssues(errors)
    if (errors.length || !adapter) return undefined

    const scopes = scopeInputs(draft.scopes, adapter)
    const fields = editablePaths(draft, adapter, editingCredentials)
    if (!baseline)
      return {
        kind: 'create',
        body: {
          provider: adapter.provider,
          name: draft.name,
          base_url: draft.base_url,
          ...(adapter.provider === 'jira_cloud' &&
          draft.pull_request_field.trim()
            ? { pull_request_field: draft.pull_request_field.trim() }
            : {}),
          scopes,
          adapter_kind: 'builtin',
          adapter_url: null,
          adapter_key: null,
        },
        fields,
      }
    if (!isStrongETag(baseline.etag)) {
      showConflict()
      return undefined
    }
    return {
      kind: 'update',
      id: baseline.data.id,
      etag: baseline.etag,
      body: {
        ...(changes.name ? { name: draft.name } : {}),
        ...(changes.base_url ? { base_url: draft.base_url } : {}),
        ...(changes.scopes ? { scopes } : {}),
        ...(changes.pull_request_field
          ? { pull_request_field: draft.pull_request_field.trim() }
          : {}),
      },
      fields,
    }
  }

  async function send(write: ConnectionWrite) {
    if (sending.current) return
    sending.current = true
    try {
      const result = await mutation.save(
        write,
        editingCredentials ? credentials : undefined,
      )
      if (result.kind === 'conflict') {
        if (write.kind === 'update') showConflict()
        else setIssues([{ message: 'Не удалось сохранить подключение' }])
        return
      }
      setDialog(undefined)
      if (result.kind === 'create-uncertain') {
        setUncertainWrite('create')
        return
      }
      if (result.kind === 'rotation-uncertain') {
        setReplacing(false)
        setCredentials({})
        setUncertainWrite('rotation')
        probe.invalidate()
        return
      }
      if (result.kind === 'issues') {
        setIssues(result.issues)
        return
      }
      const { response } = result
      const queryKey = getConnection(api, response.data.id).queryKey
      // An older GET already in flight must not replace the saved snapshot.
      await cache.cancelQueries({ queryKey })
      cache.setQueryData(queryKey, response)
      void cache.invalidateQueries({ queryKey: ['connections', 'list'] })
      reset(response)
      if (editingCredentials) setUncertainWrite(undefined)
      setSaved(true)
      if (write.kind === 'create') setCreatedId(response.data.id)
    } catch {
      setDialog(undefined)
      setIssues([{ message: 'Не удалось сохранить подключение' }])
    } finally {
      const nonSecretFields = new Set(
        adapter?.credential_fields
          .filter(({ secret }) => !secret)
          .map(({ name }) => name),
      )
      setCredentials((previous) =>
        Object.fromEntries(
          Object.entries(previous).filter(([name]) =>
            nonSecretFields.has(name),
          ),
        ),
      )
      sending.current = false
    }
  }

  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!createUncertain) saveDraft()
  }

  function saveDraft() {
    if (busy || readonly || dialog || sending.current) return
    if (baseline && !dirty && !replacing) return
    const write = prepareWrite()
    if (!write) return
    if (createUncertain) setUncertainWrite(undefined)
    if (
      connection?.status === 'active' &&
      (changes.base_url || changes.scopes || changes.pull_request_field)
    ) {
      setDialog('draft')
      return
    }
    void send(write)
  }

  async function reload() {
    if (!connection || sending.current) return
    sending.current = true
    setReloading(true)
    setReloadFailed(false)
    try {
      const latest = await cache.query({
        ...getConnection(api, connection.id),
        staleTime: 0,
      })
      if (!isStrongETag(latest.etag) || latest.etag === baseline.etag) {
        setReloadFailed(true)
        return
      }
      reset(latest)
      setDialog(undefined)
    } catch {
      setReloadFailed(true)
    } finally {
      sending.current = false
      setReloading(false)
    }
  }

  function accept() {
    if (dialog === 'conflict') {
      void reload()
      return
    }
    const write = prepareWrite()
    if (write) void send(write)
  }

  return (
    <>
      <form
        className="cp-connection__form"
        ref={form}
        onSubmit={submit}
        autoComplete="off"
        noValidate
      >
        <div className="cp-connection__settings">
          {readonly && (
            <p role="status">
              Встроенный адаптер этого подключения недоступен для
              редактирования.
            </p>
          )}
          {!connection && !adapters.length && (
            <EmptyState title="В этой установке нет доступных встроенных адаптеров." />
          )}
          <fieldset
            className="cp-surface cp-connection__section"
            disabled={busy || readonly}
          >
            <legend>Источник</legend>
            <SourceAdapter
              adapters={adapters}
              adapter={adapter}
              connection={connection}
              provider={draft.provider}
              select={(provider) => {
                const nextKinds = scopeKinds(
                  adapters.find((item) => item.provider === provider),
                )
                setCredentials({})
                edit({
                  ...draft,
                  provider,
                  pull_request_field: '',
                  scopes: draft.scopes.length
                    ? draft.scopes.map((row) => ({
                        ...row,
                        kind:
                          nextKinds.find((kind) => kind === row.kind) ??
                          nextKinds[0] ??
                          '',
                      }))
                    : [newScope(nextKinds[0])],
                })
              }}
              issues={issues}
              disabled={busy || readonly}
            />
            <InputField
              path="/name"
              label="Имя подключения"
              issues={issues}
              value={draft.name}
              change={(name) => {
                edit({ ...draft, name })
              }}
              maxLength={200}
              disabled={busy || readonly}
            />
            <InputField
              path="/base_url"
              label="Базовый адрес источника"
              issues={issues}
              value={draft.base_url}
              change={(base_url) => {
                edit({ ...draft, base_url })
              }}
              maxLength={2048}
              type="url"
              disabled={busy || readonly}
            />
            {draft.provider === 'jira_cloud' && (
              <InputField
                path="/pull_request_field"
                label="Дополнительное поле Jira со ссылками на PR (имя или ID)"
                issues={issues}
                value={draft.pull_request_field}
                change={(pull_request_field) => {
                  edit({ ...draft, pull_request_field })
                }}
                placeholder="GitHub Pull Requests"
                maxLength={255}
                required={false}
                disabled={busy || readonly}
              />
            )}
          </fieldset>
          <CredentialFields
            adapter={adapter}
            connection={connection}
            editing={editingCredentials}
            values={credentials}
            issues={issues}
            start={() => {
              probe.invalidate()
              setReplacing(true)
              setSaved(false)
            }}
            cancel={() => {
              setReplacing(false)
              setCredentials({})
              setIssues([])
            }}
            change={(name, value) => {
              probe.invalidate()
              setCredentials((previous) =>
                value
                  ? { ...previous, [name]: value }
                  : Object.fromEntries(
                      Object.entries(previous).filter(([key]) => key !== name),
                    ),
              )
              setIssues([])
            }}
            disabled={busy || readonly}
          />
          <ScopeSection
            rows={draft.scopes}
            kinds={kinds}
            issues={issues}
            disabled={busy || readonly}
            change={(scopes) => {
              edit({ ...draft, scopes })
            }}
          />
          <footer className="cp-surface cp-connection__actions">
            <Button
              type={createUncertain ? 'button' : 'submit'}
              onClick={createUncertain ? saveDraft : undefined}
              size="xl"
              view={replacing ? 'outlined' : 'normal'}
              loading={mutation.isPending}
              disabled={
                busy ||
                readonly ||
                !adapters.length ||
                Boolean(connection && !dirty && !replacing)
              }
            >
              {createUncertain
                ? 'Создать после проверки списка'
                : connection?.status === 'active'
                  ? 'Сохранить'
                  : 'Сохранить черновик'}
            </Button>
            <Button
              type="button"
              size="xl"
              view="outlined"
              disabled={busy}
              onClick={() => {
                void navigate(routePaths.connections)
              }}
            >
              Отмена
            </Button>
            <div className="cp-connection__action-status">
              <PendingStatus
                pending={mutation.isPending}
                message="Сохраняем подключение…"
              />
              {saved && <span role="status">Подключение сохранено</span>}
            </div>
          </footer>
          <div className="cp-connection__feedback">
            <ConnectionErrorSummary
              issues={issues}
              uncertainWrite={uncertainWrite}
            />
          </div>
        </div>
        {connection && connection.status !== 'deleted' && !readonly && (
          <ConnectionProbePanel
            probe={probe}
            blocked={
              busy ||
              (dirty && !rotationUncertain) ||
              replacing ||
              Boolean(dialog)
            }
            saveFirst={(dirty && !rotationUncertain) || replacing}
            canActivate={
              canActivateConnection(connection.status) &&
              !(rotationUncertain && dirty)
            }
            restoring={connection.status === 'access_lost'}
            check={() => {
              if (!isStrongETag(baseline.etag) || probe.versionChanged)
                showConflict()
              else void probe.start()
            }}
            open={() => {
              probe.clearActivationError()
              setDialog('activation')
            }}
          />
        )}
      </form>
      <UnsavedChangesDialog
        formName="Настройки подключения"
        dirty={dirty}
        confirmationOpen={Boolean(dialog) || busy}
        hasSensitiveInput={pendingCredentials}
        onDiscard={() => {
          reset(baseline)
        }}
      />
      {dialog === 'activation' && connection && probe.data && (
        <ActivationDialog
          connection={connection}
          probe={probe.data}
          busy={busy}
          error={probe.activationError}
          close={() => {
            setDialog(undefined)
          }}
          confirm={() => {
            if (
              dirty ||
              replacing ||
              busy ||
              !canActivateConnection(connection.status)
            )
              return
            void probe.activate({
              onActivated: async (response) => {
                const { queryKey } = getConnection(api, connection.id)
                await cache.cancelQueries({ queryKey })
                cache.setQueryData(queryKey, response)
                void cache.invalidateQueries({
                  queryKey: ['connections', 'list'],
                })
                void cache.invalidateQueries({
                  queryKey: ['connections', 'sync-status', connection.id],
                })
                void navigate(
                  generatePath(routePaths.syncStatus, {
                    connectionId: connection.id,
                  }),
                  { replace: true },
                )
              },
              onVersionConflict: () => {
                showConflict()
              },
              onStateConflict: () => {
                setDialog(undefined)
              },
            })
          }}
        />
      )}
      {(dialog === 'draft' || dialog === 'conflict') && (
        <ConnectionDialog
          key={dialog}
          kind={dialog}
          busy={busy}
          reloadFailed={reloadFailed}
          accept={accept}
          close={() => {
            setDialog(undefined)
            setReloadFailed(false)
          }}
        />
      )}
    </>
  )
}
