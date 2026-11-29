# Приёмка штатных проверок и отчётов

Прогоны #181 сохраняются рядом с результатами [сбора GitLab](gitlab.md) и [импорта](README.md). Для каждого прогона создай закрытый каталог вне Git. Сохрани SHA выпуска, версию GitLab и runner, `runner-release.json`, контрольную сумму снимка MVP-02, manifest набора и его `as_of`. Каждый результат должен ссылаться на вход, ожидание, полученное значение и SHA-256 свидетельства. Общая [матрица приёмки](../acceptance/README.md) собирается по результатам всего выпуска.

## Подготовка

1. Восстанови [начальный снимок](../stand/snapshot/README.md#восстановление-сверка-и-вход) и [сверь загруженный набор](../../demo-dataset/README.md#шаг-0-загруженный-набор-перед-показом). Сохрани протокол восстановления и сверки в каталоге прогона.
2. Подготовь [проектный runner](../stand/craftpulse-ci/README.md) и прогрей у него все профильные образы одного выпуска. Проверь `RUNNER_NETWORK` и опубликуй матрицы проверок в fixture-проектах. Проекты для Python и JS/TS используют свои компоненты, штатные профили и токены загрузки. Подключи только те jobs из Go-шаблона, которые есть в сгенерированном фрагменте проекта. Добавь те же условия защищённых refs к `craftpulse-python-default` и `craftpulse-js-default` в соответствующих проектах.
3. Зафиксируй полный base и head SHA каждого fixture. Для Go, документации и head-фактов используй Git-репозиторий и документы из восстановленного набора. Для Python и JS/TS возьми `base`, `head` и `expected.json` из `backend/internal/ci/testdata/code-projects`, как в `scripts/check_code_profile.py`. Создай два коммита с соответствующими деревьями в тестовых проектах. Подключай задания в защищённых ветках через проверку GitLab CI Lint.

## AC-07 и AC-09. Профили и места находок

Сгенерируй GitLab include для шести rule suites из манифеста выпуска. Передай digest того же helper image, что записан в `runner-release.json`.

```sh
python3 deploy/stand/craftpulse-ci/acceptance.py fixture-jobs \
  --release "$release" --helper-image "$helper_image" > "$out/cp181-rules.yml"
```

Подключи `/cp181-rules.yml` в `include:local` [fixture pipeline](../stand/craftpulse-ci/fixture.gitlab-ci.yml). Jobs запускают suites из неизменяемых образов. Проверь исход каждой job и список случаев `fixture …: ok`. В корректном прогоне CLI сравнивает полный список `rule path:line` и факты с `expected.txt`, поэтому лишняя находка в безопасном примере тоже проваливает job. Для Gitleaks используй штатную job на base без маркера и head с учебным маркером из набора. На хосте runner запусти также `scripts/check_secrets_profile.py --image "$gitleaks_image" --platform linux/amd64` для head, diff, clean и очистки пакета.

На base и head каждого языкового проекта запусти профильный шаг из сгенерированной конфигурации. Сохрани квитанцию, log job и пакет через `craftpulse-ci upload --save`. Сверь `scan-manifest.json` с SHA коммита, digest образа, версией инструмента и хэшем правил в manifest выпуска. В craftPulse собери страницы `GET /api/v1/findings` с фильтром компонента и проверь карточки через `getFinding`. Сравни правило, путь, строку и provenance с fixture и пакетом. Для сломанного якоря ожидается путь документа и точный якорь, для ошибки OpenAPI - путь спецификации. Включи в отчёт исход безопасного случая и отсутствие лишних находок.

Для второго head-прогона переведи `sast` выбранного компонента в `import`, сохрани `secrets` и `sca` в `builtin` и заново получи CI-конфигурацию. Импортируй существующий положительный SARIF fixture `opengrep.sarif` из `backend/internal/usecase/normalize/testdata/reports` командой `craftpulse-ci import --report sast:sarif:reports/sast.sarif --producer opengrep --producer-version "$opengrep_version"`. Собери пакеты всех jobs этого pipeline. Для пары компонент/SHA ожидается один источник покрытия SAST в режиме import, ни одного встроенного SAST, принятый SARIF и выполненные `secrets` и `sca`.

## AC-08 и AC-10. Приём отчётов

Создай две GitLab matrix jobs, которые загружают один case с одинаковыми suite, classname и name. В первой конфигурации case падает, во второй проходит. Каждый шаг выполняет `craftpulse-ci import --report junit:junit_xml:reports/tests.xml --producer gotestsum --producer-version "$gotestsum_version" --producer-job "$CI_JOB_ID"`, затем `craftpulse-ci upload --save`. В одной job приложи LCOV с разными долями строк и ветвей. Используй `coverage:lcov:reports/coverage.info` с `--producer lcov`. Положительные входы есть рядом с `opengrep.sarif`. Передай одинаковые байты входов обоими каналами.

- Через `getPipeline` и все страницы `listTestExecutions` проверь SHA, один уникальный case, два выполнения и две конфигурации. Проверь раздельные числитель и знаменатель I25 и I26 для строк и ветвей. Запусти отдельно те же jobs без каждого вида отчёта. Ожидай отсутствие pass rate без JUnit и долей покрытия без coverage. Сохрани результаты вместе с SHA и состояниями отчётов.
- Для отказов на том же SHA сохрани снимок принятых нормализованных фактов по квитанциям. Передай JUnit с содержимым `<testsuite>` и отдельно копию положительного SARIF с изменённой версией с 2.1.0 на 2.0.0. Сохрани квитанцию, страницу записей и trace каждого шага. Ожидай `partial` и причину `invalid_report` или `unsupported_report_version`, а также прежние принятые факты без изменений. Повторно выгрузи тот же набор фактов после обработки нового пакета.

```sh
python3 deploy/stand/craftpulse-ci/acceptance.py verify-rejection \
  --reason invalid_report --receipt "$out/bad-junit-receipt.json" \
  --records "$out/bad-junit-records.json" --trace "$out/bad-junit-trace.txt" \
  --before "$out/before-facts.json" --after "$out/after-facts.json" \
  > "$out/rejection-junit.json"
```

Повтори команду с файлами SARIF и `--reason unsupported_report_version`. Укажи страницу всех записей отдельного отрицательного пакета, без курсора продолжения.

## Универсальный импорт

В отдельной области проекта с тем же компонентом или после восстановления снимка загрузи необработанные SARIF, JUnit и LCOV через `createImport` (`POST /api/v1/imports`) с сессией оператора, CSRF и организацией. Передай `project_id`, `source_provider=gitlab`, `source_instance_key`, `schema_version=1`, точный `commit_sha` и следующие поля формы.

| Файл | `schema_id` | `report_format` | `report_kind` | MIME |
| --- | --- | --- | --- | --- |
| `opengrep.sarif` | `findings` | `sarif` | `sast` | `application/sarif+json` |
| JUnit | `junit` | `junit_xml` | Пропусти | `application/xml` |
| LCOV | `coverage` | `lcov` | Пропусти | `text/plain` |

Без `report_kind` сервер присваивает SARIF вид `code`, и сверка с загрузкой `sast` из CI покажет расхождение.

Сверь хэши входов и дождись нормализации всех принятых квитанций. Из нормализованных данных ядра выгрузи строки по квитанциям каждого канала в объект `{sha, channel, findings, executions, coverage}`. В списках сохрани:

- правило, вид, серьёзность, пути, координаты, пакет и advisory;
- ключ case, исход и длительность;
- путь, измерение, числитель, знаменатель и данные построчного покрытия.

Оставь служебные ID, ссылку на CI-попытку, конфигурацию запуска, времена приёма и ключи объектов вне сравнения. Эти поля зависят от канала. Для проверки покрытия построчно выгрузи декодированный line map. Сравни и сохрани результат.

```sh
python3 deploy/stand/craftpulse-ci/acceptance.py compare-reports --sha "$head" \
  --ci "$out/ci-facts.json" --universal "$out/import-facts.json" > "$out/import-parity.json"
```

## NFR-06. Факты head

Выгрузи фактические показатели C, S, I и D в [формат MVP-02](../../demo-dataset/README.md#сверка-ожиданий), включая область, SHA, версию определения, числитель, знаменатель, состояние и когорту. Для готовых ожиданий используй сверенные с manifest файлы снимка. Если в них отсутствуют C02/C03/C35, S01-S08 или D27, добавь независимые ожидания для этих метрик из перечня проверенных файлов, правил и документов, до выгрузки actual. В каждом случае полнота опирается на область из fixture и scan manifest. Снимок actual должен содержать только строки данного набора ожиданий.

```sh
(cd demo-dataset && go build -o "$out/dataset" ./cmd/dataset)
python3 deploy/stand/craftpulse-ci/acceptance.py compare-metrics --dataset "$out/dataset" \
  --pair "$expected_ci" "$actual_ci" --pair "$expected_docs" "$actual_docs" \
  --pair "$expected_code" "$actual_code" --pair "$expected_security" "$actual_security" \
  > "$out/metrics.json"
```

Сверка требует нуля расхождений и печатает отсутствующие обязательные метрики. Ожидания и факты из файлов двух повторов сравнивай при одинаковом `as_of`.

## NFR-07. Учебный маркер и полномочия job

Собери в закрытой области ответы API с данными профиля и импорта, выгрузку VictoriaLogs и trace jobs, текстовые отчёты, копии всех сохранённых tar.gz этого прогона из объектного хранилища и логическую выгрузку ядра в plain SQL. Сохрани исходные файлы вне каталога публикуемых свидетельств. Для API и VictoriaLogs используй декодированный текст, отчёты с экранированием проверь также в декодированном виде. Укажи все файлы повторением параметров.

```sh
python3 deploy/stand/craftpulse-ci/acceptance.py scan-marker \
  --api "$api_export" --victorialogs "$logs_export" --victorialogs "$runner_trace" \
  --reports "$report_file" --packages "$saved_package" --core "$core_dump" \
  > "$out/marker-scan.json"
```

В протокол попадают только счётчики совпадений и хэши, ожидаются нули для всех источников. По [процедуре runner](../stand/craftpulse-ci/README.md#стендовая-приёмка) проверь настройки проекта, всех групп и ограничение токена проектом. С сохранившимся токеном fixture A на runner запроси квитанцию fixture B и ожидай `404`. Зафиксируй имена и флаги переменных, исход запроса и отсутствие доступных секретов интеграций. Не печатай окружение job целиком.

## NFR-03. Лёгкий MR-профиль

Для каждого языка используй защищённый MR с одним компонентом и 19 000–20 000 отслеживаемых строк исходников. Сохрани результат подсчёта на head SHA. На прогретом runner запусти три одинаковые jobs профиля кода и контрольную job с `craftpulse-ci code --timeout 1ms`. Используй `--save` у upload и сохрани manifest каждого пакета. Возьми JSON pipeline, JSON jobs и traces из GitLab API. Параметр `--normal` повтори для каждого замера.

```sh
python3 deploy/stand/craftpulse-ci/acceptance.py timing \
  --release "$release" --pipeline "$pipeline_json" --runner "$runner_id" \
  --sha "$head" --lines "$tracked_lines" --profile go-default \
  --normal "$job1" "$manifest1" "$trace1" --normal "$job2" "$manifest2" "$trace2" \
  --normal "$job3" "$manifest3" "$trace3" --short "$short_job" "$short_manifest" "$short_trace" \
  > "$out/timing-go.json"
```

Бюджет применяется к GitLab `duration`. Очередь из `queued_duration` записывается отдельно. Trace должен подтвердить политику `never`. В каждом manifest должны быть ровно три запуска на head с версиями из выпуска: линтер языка, Lizard и jscpd. Для обычной job ожидаются три полных результата, для контрольной - три исхода `timeout/partial` без отчётов. В craftPulse проверь отсутствие clean для контрольной job.

Восстанови исходный снимок и повтори весь протокол в новом каталоге. Сравни нормализованные факты, результаты проверок и хэши одинаковых входов. У новых pipelines, квитанций и логов будут свои ID, времена и хэши, их сохраняй в каждом прогоне.
