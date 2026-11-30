# Ревью цепочки выпуска и восстановления профиля D

Срез ревью - [`0d0600da73d6acbc9e6e8aaa9daaac69c4ef0bc8`](https://github.com/Avtobot22/craftPulse/tree/0d0600da73d6acbc9e6e8aaa9daaac69c4ef0bc8).
Рабочая база - `a84f4aaca261999ea6138addcd3d37d40c298e71`.
На базе уже есть проверки River из #535, проверка SHA архива из #547 и
сверка digest работающих контейнеров с манифестом из #548. Миграции и
`repository.yml` между срезом и базой совпадают.
[Проверка River](../../backend/internal/app/app.go#L261), [ревью #548](review-548.md)

## От CI до запущенного выпуска

1. `repository-check` и затронутые jobs входят в `ci`. Успешный `ci` на push
   в `main` открывает OCI-выпуск. Release workflow архивирует этот же SHA и
   проверяет SHA архива перед сборкой. PR собирает свой образ для проверки.
   Выпуск собирает образ из проверенного SHA и отдельно проверяет уже
   опубликованный digest перед публикацией манифеста.
   [Гейт CI](../../.github/workflows/repository.yml#L416), [workflow выпуска](../../.github/workflows/oci-release.yml#L20)
2. В срезе и на базе smoke открывал только `/version` API. Публикация
   манифеста могла пройти при неготовом worker. Теперь smoke запускает
   API и worker из одного образа, сравнивает их ID, ждёт `/readyz` и
   сверяет оба ответа `/version` с SHA и версией Goose. Артефакт
   `server-version.json` также содержит версию River.
   [Исходная проба](https://github.com/Avtobot22/craftPulse/blob/0d0600da73d6acbc9e6e8aaa9daaac69c4ef0bc8/scripts/check_release_server.py#L87),
   [текущая проба](../../scripts/check_release_server.py#L21)
3. Манифест задаёт один `craftpulse-server@sha256:…` для API, worker и
   команды миграции. У каждого адаптера свой digest и версия схемы Goose.
   Контракт адаптеров на базе - `1`, последняя миграция адаптеров - `2`.
   Хост проверяет SHA, минимальную версию схемы, контракт и TLS для
   адаптеров, `/readyz` и digest работающих образов. Запись
   `runtime` в журнале сохраняет digest и наблюдаемую версию схемы, а
   `api install` завершает проверку нового выпуска.
   [Метаданные](../../scripts/oci_release.py#L99), [Compose](compose.yaml),
   [пробы выката](rollout_host.py#L486), [миграции адаптеров](../../backend/migrations/adapter)
4. На базе ручной откат сравнивал ключи адаптеров, а автоматический
   сразу переключал контейнеры. При сбое после смены ключей это могло
   вернуть устаревший ключ или снова открыть доступ по выведенному из
   обращения ключу. Теперь автоматический возврат проводит ту же проверку.
   При конфликте журнал сохраняет причину, а состояние оставляет
   `pending` для решения оператора.
   [Проверка ключей](rollout_host.py#L392), [восстановление](rollout_host.py#L588)

## Совместимость схемы с предыдущим образом

- `00072` добавляет nullable-колонку `ci_source_area_id` в
  `change.summary_revision`. Записи прежней версии без этой колонки
  допустимы. Возврат образа оставляет значение колонки в базе.
  Down удаляет колонку и заполненные значения.
  [Миграция 72](../../backend/migrations/core/00072_summary_ci_source_area.sql)
- `00068` создаёт отдельную таблицу сверки Wiki. `00069` и `00070`
  расширяют набор возможностей SonarQube. `00071` разрешает пустой SHA
  сборки Jenkins. Старые форматы записей остаются допустимыми. Совместимость
  прежнего кода с новыми данными требует отдельной проверки. Down для
  `00071` возвращает ограничение как `NOT VALID`, сохраняя уже собранные
  сборки без checkout.
  [68](../../backend/migrations/core/00068_wiki_collection.sql),
  [69](../../backend/migrations/core/00069_normalize_sonar.sql),
  [70](../../backend/migrations/core/00070_connect_sonar_analysis_capabilities.sql),
  [71](../../backend/migrations/core/00071_jenkins_build_without_checkout.sql)
- Автоматический возврат оставляет применённые Goose и River. Отдельное
  решение нужно при удалении или изменении формата данных, несовместимом
  изменении River, росте схемы адаптера, который старый код не читает, или
  смене ключей. `/readyz` ядра подтверждает минимальную Goose и наличие
  требуемых миграций River. Это условие запуска, а совместимость чтения,
  записи и обработки заданий проверяется на обновлённых данных.
  [Миграция ядра](../../backend/internal/app/migrate.go#L59),
  [readiness](../../backend/internal/app/app.go#L261), [откат профиля D](README.md#откат)

## Изолированный прогон

На PostgreSQL 18 проверено ядро профиля D с теми же командами миграции,
ролями, настройками probes и каталогом профилей. Для API и worker
использован один локальный образ из бинарников базы `a84f4aaca261999ea6138addcd3d37d40c298e71`.
`docker inspect` показал один ID у обоих контейнеров
`sha256:90f200beebea537c6a3153204e448c96d4a02d730b1c198032f3534ffe97c752`.
Этот ID относится к локальной сборке. Образ для возврата взят из кэша
GHCR по digest
`ghcr.io/avtobot22/craftpulse-server@sha256:c55e951823c07b5cac50c8742aa28353b67bc2cd19ad4df6a4fe280385be0aba`.
В обоих процессах он вернул SHA `df1d823148d1933f83f10ac0c9b6bd5e4b689bd0`.

| Этап | Наблюдение |
| --- | --- |
| Исходный образ | `api migrate` записал `applied=28` и `schema_version=20`. SQL показал Goose 20 и River 8. |
| Копия перед обновлением | `pg_dump --enable-row-security -Fc` под ролью копирования, шифрование и расшифровка через `age`, затем `pg_restore --exit-on-error` прошли. В отдельной БД восстановлены Goose 20 и River 8. |
| Новый образ на той же БД | `api migrate` записал `applied=52` и `schema_version=72`. River остался на 8. API и worker вернули SHA базы, Goose 72 и HTTP 200 на `/readyz`. `craftpulse_river_query_up` на worker равна 1. |
| Отказ запуска кандидата | Контейнерам передан недоступный каталог профилей. Оба завершились с ненулевым кодом, в журналах `permission denied` при чтении `CHECK_PROFILES_FILE`. |
| Возврат контейнеров | По старому digest оба процесса вернули SHA `df1d8231`, Goose 72 и HTTP 200 на `/readyz`. SQL снова показал Goose 72 и River 8. Миграции повторно не запускались. |

Автоматические действия хоста проверены симуляцией `Stand`. При сбое
`api install` журнал содержит `deploy/failed`, затем
`automatic-rollback/passed` с digest прежнего выпуска и повышенной
версией схемы. При несовместимых ключах Jira Cloud `switch` не
вызывается, журнал содержит `automatic-rollback/failed` с причиной,
а SHA кандидата сохраняется в `pending`.
[Сценарии журнала](../../tests/test_profile_d_rollout.py#L124),
[сценарий ротации](../../tests/test_profile_d_rollout.py#L664)

На базе `f87016743d8dc549926f3b35058877f5f68228ac` регрессия
воспроизвела повторный отказ автоматического отката при следующей команде.
В симуляции с исправлением `deploy` применил прежний SHA с действующим
ключом Jira Cloud, а `rollback` вернул совместимый сохранённый снимок.
Обе команды прошли проверку установки, записали выбранный SHA в `current`,
очистили `pending` и добавили запись `passed` в журнал. Старый ключ
отклонялся до переключения даже после повторного сбоя на выпуске без Jira Cloud.
Проверка использовала файловое состояние и заглушки Docker и `api install`.
Для исправления команда
`timeout -k 2s 90s python3 -B -m unittest discover -s tests -p test_profile_d_rollout.py`
прошла 29 тестов. Выкат с ротацией на стенде не повторялся.
[Восстановление](rollout_host.py#L609),
[регрессионный тест](../../tests/test_profile_d_rollout.py#L705)

Команды проверки выполнялись под `timeout -k 2s 90s`.

- Сборка `go build -p 2 -o <каталог> ./cmd/api ./cmd/worker` с SHA
  базы и локальная `docker build --pull=false --network none` прошли.
  `python3 -B scripts/check_release_server.py --image <локальный-образ> --sha <SHA-базы> --ci-image <тестовая-ссылка-по-digest> --output server-version.json`
  подтвердил обе версии, один ID и River 8. Режим `--manifest` с тестовым
  манифестом и старым digest из кэша подтвердил SHA `df1d8231`, Goose 20 и
  River 8 у выпуска до обновления.
- `python3 -B -m unittest discover -s tests -p test_oci_release.py`
  прошёл 35 тестов, включая отказ worker при недоступном `/readyz`,
  чужом ID образа или версии схемы. `python3 -B -m unittest discover
  -s tests -p test_profile_d_rollout.py` прошёл 27 сценариев.
- `go test -p 2 -parallel 2 ./internal/app -run '^(TestReadiness|TestMigrate_AppliesOnce)$' -count=1`
  прошёл на PostgreSQL. Проверена готовность при незавершённой миграции River.
  `go test -p 2 -parallel 2 ./internal/app -run '^TestAdapterProbes_ReadyNeedsDatabaseSchemaAndMasterKey$' -count=1`
  подтвердил требования readiness адаптера к схеме, БД и загруженному ключу.
  `go test -race -p 2 -parallel 2 ./internal/app -run '^TestMigrate_AppliesOnce$' -count=1`
  прошёл при двух одновременных запусках миграции.
- `python3 -B scripts/check_repository.py` и `git diff --check` прошли.

GitHub Actions для SHA базы недоступен из этой копии. Локальный smoke
использовал тестовый каталог и не сверял артефакт конкретного прогона
GitHub. SSH-выкат через SOPS со всеми адаптерами и nginx, связь с внешними
источниками и поток задач на базе с реальными данными остались за пределами
прогона. Восстановление проверено на схеме и миграционных данных чистой
установки. Проверка публикации текущего SHA остаётся за штатным GitHub CI.
