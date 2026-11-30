# Сводка MR после повтора GitLab CI

Замечание [#551](https://github.com/Avtobot22/craftPulse/issues/551) к срезу `0d0600da73d6acbc9e6e8aaa9daaac69c4ef0bc8` воспроизведено на базе PR `fc046c67baa0fc1c19fb5583097903a120636c76`. В фикстуре проект GitLab `42`, MR `9001` (IID `7`), база `bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb`. Квитанция привязана к SHA загрузки, комментарий ссылается на конкретную ревизию сводки. [Интеграционный сценарий](../../backend/internal/app/change_summary_test.go)

| Head SHA | Pipeline и попытка | Отчёт в сводке | Результат публикации |
| --- | --- | --- | --- |
| `aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa` | `5001`, выполняется | Готов отчёт Go, в первой ревизии ожидается SAST | Квитанция открывает этот head. После смены head ссылка сохраняется и показывает историческую сводку |
| `cccccccccccccccccccccccccccccccccccccccc` | `58101`, №1, job `70101`, ошибка | После импорта полный SARIF с шестью новыми находками | Создан комментарий `101` со ссылкой на ревизию текущего head |
| `cccccccccccccccccccccccccccccccccccccccc` | `58101`, №2, job `70102`, успех | Полный SARIF с пятью новыми находками, время файла на минуту раньше отчёта №1 | Комментарий `101` обновлён. В комментарии виден переход fail → pass для 1 из 1 проверок. По ссылке видны пять находок при наличии прав. В прежней ревизии остаются шесть |

Импорт берёт время отчёта из `mtime` файла. До исправления повтор менял состояние CI и номер ревизии в комментарии, но сводка этой ревизии выбирала шесть находок из `70101`. Теперь для одного SHA, pipeline, задания, конфигурации и потока отчётов приоритет имеет попытка с большим номером. Сводка сохраняет время из отчёта и выбирает полный отчёт, соответствующий профилю. Комментарий скрывает детали закрытых результатов. [Импорт](../../backend/internal/ci/imports.go) · [Порядок отчётов](../../backend/internal/repo/persistent/normalize/summary.go) · [Выбор полного отчёта](../../backend/internal/usecase/change/summary_reports.go) · [Текст комментария](../../backend/internal/usecase/outbound/markdown.go)

## Результаты команд

- `go test ./internal/app -run '^TestChangeSummary_ExactHeadAndReportLifecycle$'` до исправления воспроизвёл выбор шести находок вместо пяти и отсутствие ссылки на отчёт №2 в данных ревизии.
- `go test ./internal/app -run '^(TestChangeSummary_ExactHeadAndReportLifecycle|TestGitLabAdapterCIRetryReportsAndManifest|TestNormalizeCI_RetryAfterTheRunFinished|TestJenkinsSummary_RepositoryBindingAndAccess|TestCodeAPI_MRLinksAndHiddenTask)$'` после исправления прошёл на PostgreSQL 18 в Testcontainers. Сценарий сводки проверяет ID отчёта, обе ревизии, ссылку из комментария и выбор более свежего импорта без привязки к CI.
  `TestCodeAPI_MRLinksAndHiddenTask` проверяет связь на отдельной фикстуре. Задача Jira `PA-7` (ID `1`) связана с MR `9001`. API возвращает кандидата, затем подтверждённую связь, и скрывает ID задачи от пользователя без доступа к её области. [Фикстура связи](../../backend/internal/app/code_detail_test.go)
- `go test -race ./internal/app -run '^TestChangeSummary_ExactHeadAndReportLifecycle$'` прошёл, включая одновременную постановку задания на публикацию.
- `go test ./internal/app -run '^(TestNormalizeSonar_AnalysisReports|TestReport_TechnicalCrossScopesAndCohort)$'` прошёл. Проверены отчёты SonarQube и выборки технических отчётов с ограничением по pipeline.
- `go test ./internal/repo/persistent/normalize ./internal/usecase/change ./internal/usecase/outbound ./internal/ci ./cmd/craftpulse-ci` прошёл.
- `golangci-lint fmt --diff` для изменённых Go-файлов и `golangci-lint run --concurrency=2` для затронутых пакетов и их потребителей прошли.
- `npm test -- src/app/router/routes.test.tsx --maxWorkers=2` прошёл, 120 тестов. Среди них открытие исторического head из квитанции и показ двух попыток с одним повтором в ревизии по ссылке из комментария. [Тесты маршрутов](../../frontend/src/app/router/routes.test.tsx)

Публикацию проверили через тестовый адаптер, переходы сайта - на фронтенд-фикстурах. Живой трекер, публикацию в живом GitLab и сквозной сценарий в браузере не проверяли.
