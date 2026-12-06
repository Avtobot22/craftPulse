# Профили проверок craftPulse CI

Профиль определяет закреплённый набор инструментов, форматы отчётов и допустимый ресурс запуска. Для первичной настройки runner и тестового проекта используй [инструкцию стенда](../../../../deploy/stand/craftpulse-ci/README.md). Пакет принимает API, нормализация и расчёт выполняются в фоне.

| Профиль | Что запускает | Проверки |
|---|---|---|
| `gitleaks-default` | Gitleaks и очистка найденных фрагментов | Учебные маркеры и безопасные строки. |
| `go-default`, `python-default`, `js-ts-default` | Линтер языка, метрики структуры и дублирование | Fixtures из каталога соответствующего профиля. |
| `opengrep-default` | Opengrep и закреплённый набор правил | Положительный и безопасный вход для каждого штатного правила. |
| `trivy-default` | SCA и IaC на закреплённом снимке базы | Проверки базы, области файлов и состава результатов. |
| `git-markdown-openapi` | Проверка Markdown и OpenAPI | Ссылки, заголовки и ошибки контракта из fixtures. |

## Манифесты пакетов CI

Схемы `ScanManifestV1` и `JenkinsExecutionManifestV1` находятся в [envelope.yaml](../../../../api/envelope.yaml). После первого `manifest.json` архив с отчётами содержит `scan-manifest.json`, `records.jsonl` и файлы под `files/`; порядок этих последующих записей произвольный. Для Jenkins `execution-manifest.json` необязателен: без него внутренние повторы остаются неизвестными.

Готовые примеры: [GitLab builtin](../../../../backend/pkg/envelope/testdata/ci/gitlab-builtin/manifest.json), [внешний SARIF](../../../../backend/pkg/envelope/testdata/ci/external-sarif/manifest.json), [таймаут с частичным результатом](../../../../backend/pkg/envelope/testdata/ci/timeout/manifest.json), [Jenkins fail→pass и matrix](../../../../backend/pkg/envelope/testdata/ci/jenkins-retry/execution-manifest.json). Из корня репозитория:

```sh
tar -czf /tmp/ci-example.tar.gz \
  -C backend/pkg/envelope/testdata/ci/jenkins-retry \
  manifest.json scan-manifest.json execution-manifest.json records.jsonl files
cd backend
go run ./cmd/envelope check /tmp/ci-example.tar.gz
```

Команда возвращает `0`, если пакет принят, `1` при отклонении всего пакета и `2`, если отклонены отдельные записи. Отчёт без scan manifest даёт `missing_scan_manifest`, неизвестная версия любого CI-манифеста - `unsupported_manifest_version`; нарушение схемы или provenance - `invalid_scan_manifest` либо `invalid_execution_manifest`. При отклонении `Clean` ничего не пишет. Очистка сохраняет оба манифеста и файлы, на которые они ссылаются; `ReadCleaned` передаёт их нормализатору.

Scan manifest описывает каждый запуск инструмента: producer и версию, профиль и image digest, режим, вид отчёта, компонент и путь, язык, rules/config/scope hashes, базу и время её публикации, parser version, SHA/digest, координаты CI, времена, exit class, полноту, counts, пропущенные цели с кодом причины, диапазон истории и список файлов с форматом и версией. `null` означает неизвестность или неприменимость. `failed`, `timeout`, `unknown`, пропуски и усечение истории исключают `complete`. Значения секретов, фрагменты находок и свободные evidence-объекты в схеме отсутствуют.

Формат Jenkins совпадает с набором показа. Ключ попытки `JenkinsAttemptKey` - SHA-256 JSON-массива `[job, build_number, stage, name, configuration_hash, attempt]`; организация и instance задаются внешней identity. `dataset_attempt_id`, агент и времена в ключ не входят. Fingerprint конфигурации - SHA-256 JSON объекта строковых axes, с ключами в лексикографическом порядке и стандартным JSON-экранированием Go. Файл отчёта сохраняет класс `file`: namespace - идентичность попытки (без неё SHA/digest), native ID - `report_kind:path`, content hash включает hash файла.

Поддержана версия `1`. Новые поля внутри неё добавляются необязательными, существующие поля и их смысл сохраняются; несовместимое изменение требует новой версии. Пакеты задач и остальных фактов сохраняют прежний формат. Производителей пакетов с отчётами нужно обновить вместе с валидатором: теперь они обязаны передавать scan manifest. Очистка не добавляет происхождение от имени производителя. Дублируемые поля provenance в `report_file` должны совпадать со scan manifest, если переданы; времена сравниваются как моменты времени. Ссылки execution manifest дополнительно сверяются с форматом отчёта и координатами Jenkins: job, build, ключом попытки и её номером.

## Загрузка пакета из CI

`POST /api/v1/ingest/packages` принимает tar.gz потоком с `Content-Type: application/gzip` и Bearer-токеном проекта. Ответ `202` содержит `receipt_id` и `Location`; пока работает задание `ingest.package` в очереди `interactive`, квитанция возвращает `quarantined` и `retry_after_seconds`. Итог и построчные причины доступны через `GET /api/v1/receipts/{id}` и `/records` тем же токеном или вторым токеном этого проекта.

В процессе `api` задай `RUNNER_NETWORK` как список IPv4/IPv6 CIDR через запятую, а `TRUSTED_PROXIES` - адреса или CIDR доверенного nginx. Пустая область runner запрещает загрузку. Заголовки `X-Forwarded-For` и `X-Real-IP` учитываются только от доверенных прокси; запрос вне области получает `403` до чтения тела и создания объекта или квитанции. Пример для одного пограничного nginx:

```nginx
location /api/v1/ingest/packages {
    client_max_body_size 25m;
    proxy_pass http://api:8080;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_set_header X-Real-IP $remote_addr;
}
```

`manifest.source` задаёт провайдера и ключ экземпляра. В `manifest.area` GitLab и GitHub указывают `repository` и его native ID, а Jenkins указывает `ci_project` и полное имя job. Область должна быть связана с проектом токена через `org.project_area`. Приём разрешает CI-записи, находки и файлы отчётов; записи другой области или вида отклоняются с причиной, остальные принимаются. Повтор пакета определяется внутри проекта, в том числе до окончания первого разбора; повторное задание не добавляет записи журнала.

Размер свыше 25 MiB даёт `413`, другой тип тела - `415`, невалидный конверт или CI-манифест - `422`. После отказа карантин удаляется. При недоступном хранилище ответ `503`, квитанция не создаётся. Аудит `uploadPackage` хранит ID токена и область проекта. Метрика `craftpulse_ingest_ci_packages_total{outcome,reason}` считает окончательные исходы и ошибки хранилища; значения токенов в журнал не попадают.

### GitHub Actions и Jenkins

Получить workflow или стадию Jenkins можно через `getCiConfiguration` с
`ci_system=github_actions` или `ci_system=jenkins`. Задай адрес сайта в
`CRAFTPULSE_URL`, а токен загрузки сохрани как секрет репозитория GitHub или
Secret text в Jenkins с ID `CRAFTPULSE_UPLOAD_TOKEN`. Если ключ экземпляра
адаптера отличается от нормализованного базового URL CI, задай `CRAFTPULSE_INSTANCE_KEY`.
Workflow GitHub использует `github.token` с правом `actions: read` для
поиска числового ID job в текущей попытке run. Для своего workflow с
переименованным job передай его display name в `CRAFTPULSE_ACTIONS_JOB_NAME`
и токен Actions в `CRAFTPULSE_ACTIONS_TOKEN`.

В Jenkins стадия требует узел с Docker Pipeline и настроенным SCM. В своём
pipeline вызывай `craftpulse-ci jenkins record` после каждого выполнения шага
с логическим именем стадии и шага, номером повтора, исходом и временем начала
в RFC3339. Для matrix передавай оси через `--axes os=linux,arch=arm64`.
Укажи общий для сборки каталог `--attempts-dir` всем ветвям и команде
`jenkins finish`. После завершения ветвей архивируй полученный
`execution-manifest.json` и передай его в `upload --execution-manifest`.
Чтобы связать отчёты текущего сканирования с конкретным повтором, передай
ключ из вывода `jenkins record` в `upload --jenkins-attempt-id`.

Контейнерная проверка обеих сред на Linux с локальным тестовым HTTP-сервером:

```sh
docker build --target ci-runtime -f backend/ci.Dockerfile -t craftpulse-ci:local backend
cd backend
CRAFTPULSE_TEST_IMAGE=craftpulse-ci:local go test ./cmd/craftpulse-ci -run '^TestUpload_AdditionalCIProviders$'
```
