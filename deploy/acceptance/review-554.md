# Сквозная проверка после ревью #522

Исходный срез ревью - [`0d0600da73d6acbc9e6e8aaa9daaac69c4ef0bc8`](https://github.com/Avtobot22/craftPulse/tree/0d0600da73d6acbc9e6e8aaa9daaac69c4ef0bc8).
SHA main после исправлений - [`31eadf3bd9df25c36beca4291c377ca4194fbb30`](https://github.com/Avtobot22/craftPulse/tree/31eadf3bd9df25c36beca4291c377ca4194fbb30).
Исходный срез входит в его историю. Локальные результаты получены на этом SHA 30 ноября 2026 года. Отчёты отдельных PR описывают исправления и прогоны на своих сборках.

Локально подтверждены цепочки на уровне HTTP API, БД, обработчика заданий и маршрутов React. Ядро стартовало из одного образа и повторно вышло в готовность после восстановления PostgreSQL. Отчёт завершает локальную проверку #554. Результаты GitHub Actions и проверки опубликованного выпуска указаны отдельно в границах прогона. [#522](https://github.com/Avtobot22/craftPulse/issues/522) · [#554](https://github.com/Avtobot22/craftPulse/issues/554)

## Исправления и наблюдаемый результат

| Раздел ревью | Что исправлено в базе | Результат на выбранном SHA |
| --- | --- | --- |
| Вход и доступ, #549 | `6516785` ограничивает срок разрешения временем проверки в источнике. После смены прав активная сессия очищает кэш и перепроверяет защищённый экран. [PR #573](https://github.com/Avtobot22/craftPulse/pull/573) · [Проверка доступа](../../backend/internal/usecase/access/check.go#L109) · [Маршрут](../../frontend/src/app/router/protected-route.tsx#L60) | Первый заявленный администратор получает сессию, неизвестная организация обрабатывается как недоступный провайдер. Интеграционные тесты проверили изоляцию подключений и импорта между организациями. При отзыве доступа API исключает вклад из отчёта и когорты. В тесте маршрута открытая карточка скрывается до перепроверки, при запрете отображается сообщение о недоступности. [Вход](../../backend/internal/app/login_test.go#L305) · [Изоляция](../../backend/internal/app/connect_test.go#L675) · [Отчёт](../../backend/internal/app/report_test.go#L496) · [Интерфейс](../../frontend/src/app/router/routes.test.tsx#L938) |
| Сбор, повтор и детализация, #550 | `3974e00` запускает пересчёт отчёта при изменении полноты или фазы сбора в той же транзакции. До исправления отчёт мог сохранять прежнюю полноту после ошибки страницы. [PR #570](https://github.com/Avtobot22/craftPulse/pull/570) · [Фиксация сбоя](../../backend/internal/usecase/sync/sync.go#L414) | В фикстуре Jira V-03 повтор имеет `duplicate_of` и принимает 0 новых записей. T05 в закреплённой ревизии остаётся равным 1 после повтора. Задача `31001` остаётся в когорте, детализация сохраняет исходные события `70001/status`, `70002/status` и `70002/resolution`. После отказа страницы новый отчёт показывает T39=0 и `partial` с прежним watermark, старая ревизия сохраняет T39=1. [Повтор](../../backend/internal/app/report_test.go#L275) · [Полнота сбора](../../backend/internal/app/quality_test.go#L136) |
| Задача, MR и CI, #551 | `31eadf3` сверяет координаты пакета с попыткой и сохраняет исходы выбранной ревизии сводки. Группировка CI учитывает ID pipeline. До исправления пакет мог попасть в чужую попытку на том же SHA, а сводка смешивала текущие и сохранённые результаты. [PR #574](https://github.com/Avtobot22/craftPulse/pull/574) · [Пакет](../../backend/internal/ci/pack.go#L146) · [Сводка](../../frontend/src/pages/merge-request-summary/ui/merge-request-summary-page.tsx#L215) · [Попытки](../../frontend/src/pages/merge-request-summary/ui/summary-attempts.tsx#L13) | В фикстуре обработка решения о связи сопоставляет задачу PA-4 (`20004`) с MR `9001`. Отчёт связывает MR и CI внутри одной ревизии. После смены head первый пакет остаётся в истории, а повтор на новом head даёт две попытки в новой ревизии и одну в прежней. Тест маршрута открывает исторический head из квитанции и ведёт на pipeline. [Связь задачи](../../backend/internal/app/calc_task_observation_test.go#L25) · [Отчёт](../../backend/internal/app/report_cross_test.go#L30) · [Жизненный цикл сводки](../../backend/internal/app/change_summary_test.go#L142) · [Переход из квитанции](../../frontend/src/app/router/routes.test.tsx#L239) |
| Командный отчёт и целевые сроки, #552 | `5be89a8` сбрасывает кэш сроков выбранной команды после записи и `412`. Прежняя версия могла оставаться видимой при ошибке перечитывания. [PR #572](https://github.com/Avtobot22/craftPulse/pull/572) · [Редактор](../../frontend/src/pages/target-settings/ui/target-editor.tsx#L132) | С подменённым API проверены возврат к отчёту, прямой URL и история браузера. Актуальный срок меняется на v2, закреплённая ревизия сохраняет T10 «1 из 4», новая показывает «3 из 4». Конфликт требует повторного подтверждения с актуальным ETag. [Тесты переходов и конфликта](../../frontend/src/app/router/target-settings.test.tsx#L500) |
| Запуск и восстановление, #553 | `743caa6` добавляет проверку API и worker в smoke и проверку совместимости ключей при автоматическом откате. Конфликт ключей оставляет `pending` и фиксируется в журнале. [PR #571](https://github.com/Avtobot22/craftPulse/pull/571) · [Smoke](../../scripts/check_release_server.py#L21) · [Откат](../../deploy/profile-d/rollout_host.py#L588) | В Docker API и worker вернули SHA прогона и Goose 72, SQL подтвердил River 8. После остановки обоих процессов, `pg_dump` и `pg_restore` в чистую БД оба процесса снова ответили `200` на `/readyz`. Восстановилась контрольная строка с ID 554. Автоматический откат образа и конфликт ключей проверены симуляцией. [Тесты отката](../../tests/test_profile_d_rollout.py#L201) · [Тест конфликта](../../tests/test_profile_d_rollout.py#L664) |

Повторяющиеся наблюдения сведены по пользовательскому эффекту. Списки, карточка и отчёт при отзыве прав относятся к одному сценарию #549. Квитанция повтора и сохранённое число относятся к #550. Пакет, ревизия MR и отображение попыток относятся к #551. В переданных пяти отчётах отдельные PR рефакторинга отсутствуют. В истории от среза до базы также есть принятые исправления источников, импорта, метрик, переходов, API и выпуска. Их squash-коммиты видны по диапазону [`0d0600da…31eadf3`](https://github.com/Avtobot22/craftPulse/compare/0d0600da73d6acbc9e6e8aaa9daaac69c4ef0bc8...31eadf3bd9df25c36beca4291c377ca4194fbb30). Состояние SPA в README отставало от реализации. Вводный раздел теперь перечисляет доступные сценарии входа, администрирования, отчёта, задач, MR и CI. [README](../../README.md#L7)

В журнале прогона Jira V-03 записаны исходная квитанция `01a22d32-cb0c-7d63-bb6b-1f3bf1ead8a7`, повтор `01a22d32-cef2-7c11-b740-f36e0db03fcc` и ревизия `01a22d32-cb6e-7a70-b553-9d333d70cb09` с `as_of=2026-11-30T16:04:23Z` и `knowledge_seq=12`. Повтор оставил тот же ID ревизии и те же события в истории задачи. [Утверждения теста](../../backend/internal/app/report_test.go#L306)

## Среда и команды

Linux amd64, Docker Engine 29.1.3, Go 1.27.4, Node.js 26.3.0, npm 11.16.0. Интеграционные тесты поднимали одноразовые контейнеры PostgreSQL 18 и SeaweedFS 4.53. Внешние провайдеры в проверках представлены тестовыми HTTP-серверами. React проверен в jsdom. Установка Playwright 1.65.0 из локального npm-кэша завершилась `ENOTCACHED`, а для штатного набора `frontend/e2e` нужен подготовленный HTTPS-стенд с двумя организациями и снимком БД. [AC-01](../stand/ac01-browser.md) · [Приёмка отчёта](../stand/report-browser.md)

| Команда или проверка | Результат |
| --- | --- |
| `python3 scripts/check_repository.py` | Прошла для 2197 файлов базы и повторно для 2198 файлов с отчётом. |
| `python3 -m unittest discover -s tests -v` | 217 тестов прошли, включая симуляции выката и автоматического отката профиля D. |
| `python3 -m unittest discover -s deploy/acceptance -v` | 7 тестов прошли. Проверены манифесты, digest запущенных образов и целостность файлов пакета. |
| `timeout -k 2s 90s go test -p 2 -parallel 2 -count=1 -v ./internal/app -run "^($scenarios)$"` из `backend/` | 11 сценариев прошли за 38,344 с. |
| `timeout -k 2s 90s go test -p 2 -parallel 2 -count=1 -v ./internal/app -run '^(TestTaskObservations_FromAdapterTaskAndLinkDecision\|TestCalc_TargetDefinitionKeepsFollowUp\|TestQuality_TwoTargetVersionsAndStoppedCollection)$'` из `backend/` | 3 сценария прошли за 22,567 с. |
| `timeout -k 2s 90s go test -p 2 -parallel 2 -count=1 -v ./internal/app -run '^(TestSync_InterruptedPageIsReadAgainWithoutDuplicates\|TestSync_NextPageFailureKeepsTheCursorAndJournal)$'` из `backend/` | 2 сценария прошли за 23,188 с. Сбой следующей страницы сохраняет курсор и журнал. Повтор обработки прерванной страницы обходится без дублей. |
| `timeout -k 2s 90s go test -p 2 -parallel 2 -race -count=1 ./internal/app -run '^(TestChangeSummary_ExactHeadAndReportLifecycle\|TestCIUpload_WorkerTransactionRetry)$'` из `backend/` | Оба конкурентных сценария прошли. Повтор занял 40,585 с, гонок не обнаружено. |
| `timeout -k 2s 90s go test -p 2 -parallel 2 -count=1 ./internal/ci` из `backend/` | Тесты пакета подготовки отчётов CI прошли. |
| `npm ci --offline --no-audit --no-fund` и `npm test -- --maxWorkers=2 src/app/router/routes.test.tsx src/app/router/target-settings.test.tsx` из `frontend/` | 139 тестов прошли, в том числе при повторном запуске. jsdom не реализует `window.scrollTo`, фактическая прокрутка в браузере не проверена. |
| `node --check` для каждого файла `frontend/e2e/*.mjs` | Синтаксис сценариев и конфигураций проверен. |
| `npm run typecheck` из `frontend/` | Сборка типов приложения и строгая проверка типов API прошли. |
| `go build -p 2 -trimpath -buildvcs=false` с SHA в `health._commitSHA` для `./cmd/api ./cmd/worker`, затем `docker build --network none` | Создан локальный образ `craftpulse-review-554:31eadf3bd9df`, ID `sha256:1cbfb9324a0a3330d43086248b67f37694219ac392101f2ef85a2b4d9a1dc231`. |
| `scripts/check_release_server.py --image` с этим образом и проверкой восстановления после старта worker | PostgreSQL 18.7. `api migrate`, штатные проверки ID образа, `/readyz` и `/version` обоих процессов прошли. Выполнены `pg_dump --enable-row-security -Fc` под ролью копирования и `pg_restore --exit-on-error` в новую БД. `server-version.json` зафиксировал SHA, Goose 72 и River 8. |

Для прогона из 11 сценариев из каталога `backend/` использован следующий фильтр:

```bash
tests=(
  TestGitLabAdapterCIRetryReportsAndManifest
  TestWaitReady_DoesNotStartWhileUnready
  TestChangeSummary_ExactHeadAndReportLifecycle
  TestReport_ReviewAndCIContextOnSameRevision
  TestReport_AccessNarrowsAggregateAndCohort
  TestLogin_FirstAdministrator
  TestLogin_UnknownOrganizationLooksLikeUnavailableProvider
  TestImports_RightsAndOrganizations
  TestReport_V03ValuesCohortFiltersAndPassport
  TestConnect_TablesAreIsolatedByOrganization
  TestReport_ImportReplayKeepsPinnedValueAndEvents
)
scenarios=$(IFS='|'; printf '%s' "${tests[*]}")
timeout -k 2s 90s go test -p 2 -parallel 2 -count=1 -v ./internal/app -run "^($scenarios)$"
```

## GitHub Actions и границы прогона

| Проверка для `31eadf3bd9df25c36beca4291c377ca4194fbb30` | Свидетельство |
| --- | --- |
| `repository-check` | Обе команды прошли локально. Проверка метаданных события выполняется в Actions, результат job для этого SHA недоступен. |
| `ci`, полный `Repository` с `target=all` | Подтверждённых результатов jobs для этого SHA нет. Доступ на чтение запусков целевого репозитория отклонён, `gh run list --commit` завершился с кодом 4 из-за отсутствия настроенной авторизации. Локальный прогон охватывает выбранные сценарии. [Гейт](../../.github/workflows/repository.yml#L416) · [Запуски Repository](https://github.com/Avtobot22/craftPulse/actions/workflows/repository.yml) |
| Внешний профиль D | Локальный образ подтверждает запуск и восстановление ядра на выбранном SHA. Не воспроизведены OCI-выпуск, выкат через SSH/SOPS, фактический digest полного стенда, восстановление S3 и зашифрованного архива, браузеры Chromium и Firefox с живыми источниками. [Протокол приёмки](README.md) · [Исходное ревью профиля D](../profile-d/review-553.md) |

Риски из предыдущих разделов требуют отдельного воспроизведения.

- Историческая когорта может сохранить вклад удалённой задачи по роли проекта. Нужна проверка правил видимости закреплённых отчётов в модуле `calc`. [Расчёт когорты](../../backend/internal/usecase/calc/report.go#L340)
- Временная ошибка обновления OAuth может удалить сохранённый токен. Классификация таких ошибок относится к контракту SDK адаптеров. [Хранилище SDK](../../backend/pkg/adaptersdk/store.go#L254)
- При откате записи журнала объект пакета может остаться без квитанции. Удаление таких объектов относится к жизненному циклу хранилища. [Импорт](../../backend/internal/usecase/ingest/journal.go#L104) · [Сбор](../../backend/internal/usecase/sync/sync.go#L327)
- Совместимость предыдущего образа с новыми данными и схемой надо проверять на паре опубликованных выпусков. Возврат контейнеров оставляет применённые миграции. [Откат профиля D](../profile-d/README.md#откат)

Согласованные исправления #549–#553 входят в проверенный SHA. По решению владельца итог #554 передаётся в #522 с результатами локального прогона. Ссылку на попытку `Repository` с этим `head_sha`, итоги `repository-check` и `ci`, манифест стенда и браузерные протоколы можно приложить к #522 при их появлении. [#554](https://github.com/Avtobot22/craftPulse/issues/554)
