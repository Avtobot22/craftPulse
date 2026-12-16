import { useQuery } from '@tanstack/react-query'
import { generatePath, Link } from 'react-router'
import { ApiError, getCiConfiguration } from '@/shared/api'
import type { ApiClient } from '@/shared/api'
import { routePaths } from '@/shared/config'
import {
  useInspectionSearchParams,
  SingleSelect,
  ErrorState,
  LoadingState,
  EmptyState,
  SectionTitle,
} from '@/shared/ui'
import { CopyButton } from './copy-button'
import { UploadTokens } from './upload-tokens'
import { Execution } from './execution'
import './ci-configuration.css'

const platforms = {
  gitlab_ci: {
    name: 'GitLab CI',
    file: '.gitlab-ci.yml',
    settings:
      'В проекте GitLab откройте Settings → CI/CD → Variables. Добавьте переменные из списка и включите маскирование токена.',
    install:
      'Добавьте фрагмент в .gitlab-ci.yml через merge request, сохранив действующие проверки.',
  },
  github_actions: {
    name: 'GitHub Actions',
    file: '.github/workflows/craftpulse.yml',
    settings:
      'В репозитории GitHub откройте Settings → Secrets and variables → Actions. Сохраните токен как secret, остальные значения как variables. Для частного runner укажите его метку в переменной CRAFTPULSE_RUNNER. По умолчанию используется ubuntu-latest.',
    install:
      'Создайте файл .github/workflows/craftpulse.yml с этим фрагментом и откройте pull request.',
  },
  jenkins: {
    name: 'Jenkins',
    file: 'Jenkinsfile',
    settings:
      'В Jenkins добавьте токен в Credentials как Secret text с указанным ID. Остальные переменные задайте в окружении задания.',
    install:
      'Добавьте стадию в блок stages вашего Jenkinsfile. Для запуска нужны настроенный SCM, плагин Docker Pipeline и агент с Docker.',
  },
}
type System = keyof typeof platforms
function knownSystem(value: string): value is System {
  return Object.hasOwn(platforms, value)
}

export function CiConfigurationPage({
  api,
  projectId,
  canManageTokens,
  canReadBaselines,
}: {
  api: ApiClient
  projectId: string
  canManageTokens: boolean
  canReadBaselines: boolean
}) {
  const [params, setParams] = useInspectionSearchParams()
  const system = params.get('ci_system') ?? 'gitlab_ci'

  return (
    <div className="cp-ci-setup">
      <Execution api={api} projectId={projectId}>
        <label className="cp-surface cp-ci-setup__system">
          Система CI
          <SingleSelect
            value={knownSystem(system) ? system : ''}
            onValueChange={(value) => {
              const selected = value
              setParams((previous) => {
                const next = new URLSearchParams(previous)
                next.set('ci_system', selected)
                return next
              })
            }}
            options={[
              ...(!knownSystem(system)
                ? [
                    {
                      value: '',
                      content: 'Выберите систему CI',
                      disabled: true,
                    },
                  ]
                : []),
              ...Object.entries(platforms).map(([id, platform]) => ({
                value: id,
                content: platform.name,
              })),
            ]}
          />
        </label>
        {knownSystem(system) ? (
          <Configuration
            system={system}
            api={api}
            projectId={projectId}
            canReadBaselines={canReadBaselines}
          />
        ) : (
          <EmptyState
            reason="inapplicable"
            title="Для выбранной системы CI инструкция пока недоступна."
          />
        )}
        {canManageTokens ? (
          <UploadTokens api={api} projectId={projectId} />
        ) : (
          <section
            className="cp-surface cp-section-stack"
            aria-label="Токены загрузки"
          >
            <SectionTitle>Токены загрузки</SectionTitle>
            <p>
              Для выпуска и отзыва токенов обратитесь к администратору проекта.
            </p>
          </section>
        )}
      </Execution>
    </div>
  )
}

function Configuration({
  system,
  api,
  projectId,
  canReadBaselines,
}: {
  api: ApiClient
  projectId: string
  canReadBaselines: boolean
  system: System
}) {
  const platform = platforms[system]
  const query = useQuery(
    getCiConfiguration(api, projectId, { ci_system: system }),
  )
  if (query.isPending) return <LoadingState />
  if (query.error instanceof ApiError && query.error.status === 403)
    return (
      <p role="status">
        Для настройки CI нужна роль технического руководителя проекта с правом
        управления профилями проверок.
      </p>
    )
  if (query.isError)
    return (
      <ErrorState
        reason="Не удалось загрузить конфигурацию CI"
        onRetry={() => void query.refetch()}
        retrying={query.isFetching}
      />
    )

  const configuration = query.data
  if (configuration.ci_system !== system)
    return (
      <EmptyState
        reason="inapplicable"
        title="Для выбранной системы CI инструкция пока недоступна."
      />
    )

  if (!configuration.snippet.trim()) {
    return (
      <section
        className="cp-surface cp-section-stack"
        aria-label={`Инструкция ${platform.name}`}
      >
        <EmptyState
          titleAs="h2"
          title="Пока нет заданий для CI"
          description={`В матрице версии ${String(configuration.profile_version_no)} нет активных проверок для запуска. Выберите профиль или импорт готового отчёта, затем подтвердите матрицу.`}
        />
        <Link to={generatePath(routePaths.checkProfile, { projectId })}>
          Настроить матрицу проверок
        </Link>
      </section>
    )
  }
  return (
    <section
      className="cp-surface cp-section-stack"
      aria-label={`Инструкция ${platform.name}`}
    >
      <SectionTitle>Фрагмент {platform.file}</SectionTitle>
      <p>
        Версия матрицы {configuration.profile_version_no} · Режим предупреждений
      </p>
      <pre tabIndex={0} aria-label={`Конфигурация ${platform.name}`}>
        <code>{configuration.snippet}</code>
      </pre>
      <CopyButton
        key={configuration.snippet}
        value={configuration.snippet}
        label="Скопировать конфигурацию"
      />
      <h3>Переменные CI</h3>
      <ul>
        {configuration.variables.map(({ name, masked }) => (
          <li key={name}>
            <code>{name}</code>
            {masked && ' · Маскированная'}
          </li>
        ))}
      </ul>
      <ol>
        <li>{platform.settings}</li>
        <li>{platform.install}</li>
        <li>
          После слияния дождитесь полного pipeline основной ветки и{' '}
          {canReadBaselines ? (
            <Link to={generatePath(routePaths.baselines, { projectId })}>
              откройте базовые линии проекта
            </Link>
          ) : (
            'попросите коллегу с доступом к CI проверить базовые линии проекта'
          )}
          .
        </li>
      </ol>
    </section>
  )
}
