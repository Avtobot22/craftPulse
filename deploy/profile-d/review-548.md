# Ревью выката и диагностики профиля D

Срез ревью - [`0d0600da73d6acbc9e6e8aaa9daaac69c4ef0bc8`](https://github.com/Avtobot22/craftPulse/tree/0d0600da73d6acbc9e6e8aaa9daaac69c4ef0bc8).
Исправления и тесты проверены поверх `766658ef29b6feb5e912cef8107f72e2d2a60e65`.
На этой базе readiness API и worker уже требует миграций River. В исходном
срезе проверялась только схема Goose. [Проверка БД в app.go](../../backend/internal/app/app.go#L261)

## Находки

| Наблюдение | Исправление |
| --- | --- |
| При равной версии Goose выкат запускал миграцию ядра без копии. Команда могла применить новые миграции River. [Выкат в срезе](https://github.com/Avtobot22/craftPulse/blob/0d0600da73d6acbc9e6e8aaa9daaac69c4ef0bc8/deploy/profile-d/rollout_host.py#L432) | Перед каждым запуском миграции ядра создаётся зашифрованный дамп. Ошибка копирования останавливает выкат до запуска миграции. [Миграции ядра](../../backend/internal/app/migrate.go), [выкат](rollout_host.py) |
| Выкат проверял SHA бинарника и версию схемы, а матрица приёмки сверяла копию OCI-манифеста. Расхождение с образом запущенного контейнера могло остаться незамеченным. [Выкат в срезе](https://github.com/Avtobot22/craftPulse/blob/0d0600da73d6acbc9e6e8aaa9daaac69c4ef0bc8/deploy/profile-d/rollout_host.py#L466), [матрица в срезе](https://github.com/Avtobot22/craftPulse/blob/0d0600da73d6acbc9e6e8aaa9daaac69c4ef0bc8/deploy/acceptance/check_matrix.py#L147) | Выкат сверяет digest по ID работающего образа, включая nginx, и записывает подтверждённые digest и наблюдаемые версии схем в журнал. Матрица требует `runtime_images` и проверяет их отдельно. Причина отказа пробы видна в выводе команды и сохраняется в журнале. При сбое отката журнал сохраняет причины обеих ошибок. [Выкат](rollout_host.py), [матрица](../acceptance/check_matrix.py) |
| VictoriaLogs запускалась после миграций первого выпуска. Часть файлов Grafana монтировалась из checkout и могла поменяться при возврате к сохранённой конфигурации. Пропажа метрик очереди была видна на панели, но отдельного уведомления о потере SQL-пробы не было. [Выкат в срезе](https://github.com/Avtobot22/craftPulse/blob/0d0600da73d6acbc9e6e8aaa9daaac69c4ef0bc8/deploy/profile-d/rollout_host.py#L20) | Приёмник логов запускается до миграций. Конфигурация Grafana сохраняется целиком для новых выкладок. Алерт ядра показывает недоступность сбора метрик API/worker или SQL-пробы worker. [Выкат](rollout_host.py), [алерт](observability/grafana-alerts.yaml#L8) |

## Поведение при отказе и откате

- После резервной копии миграции идут под ролями-владельцами, затем выкат
  переключает worker, API и адаптеры. До фиксации выпуска сверяются образ,
  SHA, нижний порог схемы, контракт адаптеров, readiness и протокол установки.
  Docker healthcheck worker обращается к `/livez` и зависит от watchdog.
  `/readyz` отдельно проверяет Goose и River. [Compose](compose.yaml),
  [watchdog](../../backend/internal/app/jobs.go), [exec-проба](../../backend/pkg/health/probe.go)
- При потере БД ядра записи очередей пропадают с панели и `River SQL` падает
  до 0. Цикл сбора заданий и SQL-проба измеряют разные вещи. Запись нового
  протокола установки требует БД. При потере связи с адаптером ядро может
  оставаться готовым. Ошибка сбора, время последнего успеха и watermark видны
  в `getSyncStatus`. При отказах адаптера отслеживается класс
  `adapter_unavailable`, при 401/403 - `auth`. Протокол установки проверяет
  TLS, версию и хранилище адаптера. Доступ к внешнему источнику проверяется отдельным сценарием сбора.
  [Протокол установки](../../backend/internal/usecase/install/install.go),
  [проверка источников](../source-checks/mvp09_acceptance.py#L196),
  [наблюдение трекеров](../tracker-acceptance/observe.py#L67),
  [сигналы Grafana](observability/README.md)
- Сбой после начала переключения запускает возврат предыдущих образов и
  проверку готовности. При неуспешном возврате остаётся `pending`.
  Возможен и частично применённый набор миграций при прежнем активном выпуске.
  Понижение версии схемы и восстановление данных требуют отдельной операции.
  При автоматическом возврате повторяются пробы выпуска, поэтому последний протокол
  может описывать неудачную попытку установки кандидата. При ручном откате
  `api install` запускается снова. [Состояние выката](rollout_host.py),
  [процедура отката](README.md#откат)

## Проверки

- `python3 -m unittest discover -s tests -p 'test_profile_d_rollout.py' -v` -
  27 тестов прошли. В симуляции переход 1 → 2 → 3, автоматический возврат
  на образ второго выпуска и ручной возврат на первый сохранили схему 3.
  Готовность проверена отдельно от digest. При несовпадении digest образ
  отклонён. При двойном сбое тест проверил причины обеих ошибок и восстановление из `pending`.
- `python3 -m unittest discover -s deploy/acceptance -v` и
  `python3 -m unittest discover -s deploy/tracker-acceptance -v` -
  прошли 6 и 42 теста. В матрице проверены неполный состав контейнеров,
  чужой digest адаптера и отсутствие `runtime_images`.
- `go test -p 2 -race ./pkg/health ./internal/app -run <фильтр> -count=1`
  с Docker и лимитом 90 секунд - оба пакета прошли. Сценарии покрыли неполные
  миграции Goose/River, отказ БД, watchdog, SQL-метрики очереди, проверку
  протокола установки, TLS и сохранение курсора и журнала при сбое следующей
  страницы источника. В фильтр вошли `TestReadiness`, `TestMigrate_AppliesOnce`,
  `TestBackupRole`, оба `TestJobs_Watchdog*`, `TestQueueMetrics`,
  `TestAdapterCertificateTelemetry`, `TestInstall_CheckWritesProtocol`,
  `TestInstall_CheckRecordsJiraCloudContract`, `TestSync_NextPageFailureKeepsTheCursorAndJournal`,
  `TestSync_UnavailableSourceIsRepeatedWithBackoff` и три теста пакета `health`.
- `python3 -m unittest discover -s tests` - 212 тестов прошли, включая
  проверки AC-01, снимка стенда и сценариев отказа источников.
  `python3 scripts/check_repository.py` и `git diff --check` прошли.

## Изолированный прогон Docker

Docker 29.1.3, Compose 2.40.3 и PostgreSQL 18.7. `docker compose config --quiet`
прошла с локальным и стендовым override. `docker compose up` на этом раннере
завершилась ошибкой `invalid filter` от Docker API. Для прогона БД и ядра
использованы отдельная сеть и контейнеры `docker run --pull never`.

`docker inspect --format '{{.Image}}'` и `docker image inspect --format '{{json .RepoDigests}}'`
показали опубликованный образ
`ghcr.io/avtobot22/craftpulse-server@sha256:c55e951823c07b5cac50c8742aa28353b67bc2cd19ad4df6a4fe280385be0aba`.
Его `/version` вернул SHA `df1d823148d1933f83f10ac0c9b6bd5e4b689bd0`.
На пустом PostgreSQL `api migrate` применил Goose до 20 и River до 8.
Перед обновлением `pg_dump --enable-row-security -Fc` под ролью копирования
прошёл через `age`. После расшифровки `pg_restore --list` выдал 674 строки.
Проверка архива ограничилась чтением оглавления.

Через `go build -p 2` собраны API и worker с SHA текущей базы. Бинарники
подмонтированы в контейнеры для проверки кода без публикации второго образа.
На той же БД миграция довела Goose до 72. River остался на 8.

| Фаза | `/version` API и worker | `/readyz` API и worker | Exec healthcheck worker | `craftpulse_river_query_up` на worker |
| --- | --- | --- | --- | --- |
| После миграции | Текущая база, Goose 72 | 200 | 0 | 1 |
| После `docker stop` PostgreSQL | Тот же SHA, схема недоступна | 503 | 0 | 0 |
| После `docker start` PostgreSQL | Тот же SHA, Goose 72 | 200 | 0 | 1 |
| Возврат опубликованного образа без подмонтированных бинарников | `df1d8231`, Goose 72 | 200 | Выпуск до exec-пробы | Выпуск до SQL-метрики |

Выражение алерта `cp-core-unavailable` проверено через `/api/v1/query` VictoriaMetrics
после загрузки трёх контрольных наборов через `/api/v1/import/prometheus`.
Пары API/worker составили 1/1 при здоровых сервисах, 1/0 при отказе SQL-пробы
и 0/0 при потере сбора метрик, даже если последняя SQL-проба была успешной.

Полный выкат по SSH/SOPS с двумя опубликованными SHA, nginx и реальными адаптерами
на стенде остался без прогона. Автоматический откат, TLS и отказы источников
проверены симуляциями и локальными тестами. Фактическую доставку уведомления
Grafana и восстановление данных из зашифрованного архива предстоит подтвердить
при стендовой приёмке.
