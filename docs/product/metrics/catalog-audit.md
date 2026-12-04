# Использование каталога метрик

Срез на 4 декабря 2026 года до следующей интеграции. Версия стенда и рабочей ветки — `ac61f45`. В знаменателе шесть предметных каталогов. X01–X06 посчитаны отдельно, документ MVP повторяет позиции из каталогов.

«Реестр» означает действующий паспорт в API, подтверждённый кодом расчёта. «Экран» — тот же показатель доступен в предметном представлении или через явный alias. «Часть» — найден связанный расчёт или данные, но отдельные условия формулы, знаменатель или представление ещё нужны. «Не найден» — самостоятельная реализация формулы не обнаружена в проверенной версии. Наличие сырых событий, одного поля либо описанного в OpenAPI маршрута само по себе не считается готовой метрикой.

Статус относится к доступности функции в продукте. Наличие числового значения зависит от входных данных, периода и прав пользователя. Для части показателей расчёт происходит при открытии сборки, MR или компонента.

| Каталог | Всего | Реестр | Экран | Часть | Не найден |
|---|---:|---:|---:|---:|---:|
| Код | 36 | 18 | 0 | 3 | 15 |
| Безопасность | 40 | 19 | 0 | 4 | 17 |
| CI/CD | 46 | 13 | 2 | 8 | 23 |
| Активность | 30 | 12 | 0 | 5 | 13 |
| Документация | 34 | 6 | 0 | 4 | 24 |
| Задачи | 42 | 18 | 0 | 8 | 16 |
| **Всего** | **228** | 86 | 2 | 32 | 108 |

Внешняя проверка: `GET /version`, все страницы `GET /api/v1/metric-definitions` под участником org-a и отдельная сверка с `calc.definition`. API вернул 93 записи, включая две версии D27 и шесть сквозных X. Знаменатель — 228 различных строк каталога. I27 и C28 считаются двумя запланированными строками, хотя используют один расчёт.

Для проверки использования на данных org-a отбирались различные `metric_id` в `calc.point` с непустым `value`, по всем сохранённым ревизиям организации. Найдено 54 предметных ID и ещё шесть X. Эти значения включают исторические ревизии и нули. Расчёты на запросе не попадают в эту таблицу.

## Реализация после исходного среза

В рабочую ветку добавлены восемь показателей из трёх выбранных направлений. У всех восьми есть паспорта и пользовательское представление. Это доводит число доступных позиций в коде до 96 из 228 (94 с собственным ID и две в других представлениях). Таблица выше и подробные строки ниже фиксируют состояние **до** изменений.

| Показатели | Где открыть | Формула и ограничения |
|---|---|---|
| T01, T02, T03, T09 | Отчёт команды → «Баланс потока и незавершённая работа» | Созданные в источнике за период, очередь до первого старта на дату, p50/p85 её возраста и время от создания до первого принятого завершения. Срез команды использует структуру отчёта. Неполная сверка очереди даёт нижнюю границу, конфликты истории видны отдельно. |
| A09 | Очередь MR → отчёт по ревью, а также график в отчёте команды | p50/p85 от первого подтверждённого внешнего ревью человека до merge, по MR, слитым в выбранном интервале. Комментарии и ревью автора исключены. Рядом впервые выведены p50/p85 возраста открытой очереди без ответа по уже существующему A06. |
| I21, I22, I30 | Месячный отчёт команды, проекта или сервиса → «Надёжность и скорость тестов» | Доля fail/error среди выполнений без skipped, p50/p95/max по измеренным длительностям и доля различных кейсов с доказанной картой строк. Рядом показываются число сборок и число замеров. Карта требует совпадения сборки, попытки, SHA, загрузки и однозначного тест-кейса. |

Проверка месячной формулы на данных репозитория `payments-reliability` в org-a, запрос только для чтения с исключением закрытых объектов: за ноябрь тест `payment.route::primary-ready` в одной конфигурации дал 18 падений в 74 выполнениях из 74 сборок (24,3%). В другой конфигурации тот же кейс дал 0 из 56. За ноябрь ни у одного из четырёх различных кейсов не было построчного измерения; за декабрь на дату проверки оно было у двух из пяти.

## Показатели в расширенной версии

После версии с 96 позициями добавлены 53 отдельных показателя. Из 228 запланированных доступны 149, остаются 79. Шесть сквозных X по-прежнему учитываются отдельно. I13 раньше открывался в представлении CI и теперь имеет собственный паспорт. I27 использует расчёт C28. Повторно эти позиции в прирост не включены. Подробные строки после этой сводки сохраняют историческую оценку на `ac61f45`.

| Каталог | Доступно | Всего | Что добавилось после 96 |
|---|---:|---:|---|
| Поток задач | 27 | 42 | T16, T17, T24, T34, T36 |
| Активность и ревью | 26 | 30 | A01–A04, A08, A11–A17, A25 |
| CI и доставка | 31 | 46 | I11, I12, I15–I17, I37–I43, I46 |
| Качество кода | 26 | 36 | C07, C18–C21, C23–C25 |
| Безопасность | 24 | 40 | S31–S33, S36, S37 |
| Документация | 15 | 34 | D02, D04, D08, D09, D12–D14, D17, D18 |

### Что открыть в продукте

| Вопрос | Где посмотреть | На каком факте основан ответ |
|---|---|---|
| Почему MR стоит? | Очередь ревью → карточка MR | Время явного запроса и ответа, повторный запрос, результат обязательной проверки на текущем SHA, когда источник их передал. |
| Что удлиняет CI? | Обзор проекта → «На что уходит время CI» → сборка | Измерения очереди и выполнения, отдельные попытки задания на одном SHA. Конкретный упавший тест раскрывается в JUnit соответствующей попытки. |
| Что стало с откатом? | Обзор компонента → «История изменений Git» → «Явные откаты за 90 дней» | Полный SHA из стандартного сообщения Git revert, исходное изменение и явная ссылка последующего исправления. Область ограничена файлами компонента в снимке и доступной историей. |
| Что ещё открыто у завершённой задачи? | Задачи → завершённая задача → связанные изменения | Подтверждённая связь с MR, состояние изменения и доступные свидетельства доставки. Когда их недостаточно, карточка объясняет, что именно известно. |
| У каких участков кода мало подстраховки? | Отчёт команды → ревью → зона CODEOWNERS → состав | Открытые и закрытые MR за период, разные подтверждённые ревьюеры в каждой зоне. Сравнение с формальными владельцами доступно при полной привязке аккаунтов. |
| Какую инструкцию проверить после изменения? | Документация сервиса → изменения и проверки | Явная пара «исходный файл или операция API → инструкция» в `.craftpulse/docs-quality.json`, версии до и после изменения, владелец, подтверждение проверки. |
| Что вышло перед инцидентом? | Обзор проекта → «Деплои и воздействие на production» → источник деплоя | Наблюдение production, сервис, окружение, интервал 48 часов и состав выпуска. Для подтверждённой связи с инцидентом и расчёта I39/I40 требуется явное указание источника. |

Штатный Go-профиль на истории самого CraftPulse в ревизии `9b3153d` выдал 32 ряда наблюдений для четырёх выбранных файлов расчёта. За последние 30 дней было 22 изменения файлов по первой родительской линии и 1 640 добавленных и удалённых строк суммарно. Это измерение ограниченной выборки. [Измерения CI и два эксперимента на десяти прогонах](ci-week-observation.md).

Для Git-метрик новый профиль должен прочитать историю репозитория в проверяемой ревизии. Для ревью нужны события и явные настройки цели или зоны там, где их требует формула. Для production нужны наблюдения CD и инцидентов через доверенный импорт. Старые отчёты без этих полей сохраняют состояние «недостаточно данных».

## Расчёт спринтов

После проверки `ac61f45` расчёт T19–T22 появился в представлении спринтов проекта. Исторический импорт фиксирует исходный состав, изменения, оценки и датированные состояния. План, результат и остаток раскрываются до доступных задач. Jira Agile даёт метаданные и наблюдаемый состав. История расчёта требует подтверждённых фактов на старт и дату результата. [Код расчёта](../../../backend/internal/usecase/calc/sprint.go)

## Выбранные направления и продолжение

| Вопрос пользователя | Метрики | Что нужно проверить |
|---|---|---|
| Сколько задач приходит, сколько ждёт старта и как долго? | T01, T02, T03, T09 | Создание в источнике, состояние на дату, первое принятое завершение. |
| Какие тесты замедляют сборки и каким чаще нельзя доверять? | I21, I22, I30 | Независимые сборки рядом с повторами, стабильная идентичность и конфигурация, измеренные строки. |
| Где изменение ждёт до и после человеческого ревью? | A09, затем A08 и A13 | Для A08 требуется согласованный target; для A13 — надёжный сигнал повторного запроса. |
| Где у документации и кода накапливается долг? | D09, C24, S31, C14 | Версии содержимого, жизненный цикл находки, сопоставимый охват NLOC. |

## Код

| ID | Показатель | Состояние | Основание |
|---|---|---|---|
| [C01](code.md#L102) | Production NLOC | Реестр | [Паспорт](../../../backend/internal/usecase/calc/definition_code.go) |
| [C02](code.md#L103) | Поддержка языков | Реестр | [Паспорт](../../../backend/internal/usecase/calc/definition_analysis.go) |
| [C03](code.md#L104) | Успех анализа | Реестр | [Паспорт](../../../backend/internal/usecase/calc/definition_analysis.go) |
| [C04](code.md#L105) | CC функции | Реестр | [Паспорт](../../../backend/internal/usecase/calc/definition_code.go) |
| [C05](code.md#L106) | Функции выше CC-порога | Реестр | [Паспорт](../../../backend/internal/usecase/calc/definition_code.go) |
| [C06](code.md#L107) | Длина функции | Реестр | [Паспорт](../../../backend/internal/usecase/calc/definition_code.go) |
| [C07](code.md#L108) | Параметры функции | Не найден | — |
| [C08](code.md#L109) | Дублированные строки | Реестр | [Паспорт](../../../backend/internal/usecase/calc/definition_code.go) |
| [C09](code.md#L110) | Clone groups и их распределение между компонентами | Реестр | [Паспорт](../../../backend/internal/usecase/calc/definition_code.go) |
| [C10](code.md#L111) | Cognitive complexity | Не найден | — |
| [C11](code.md#L117) | Открытые actionable findings | Реестр | [Паспорт](../../../backend/internal/usecase/calc/definition_findings.go) |
| [C12](code.md#L118) | Новые findings MR | Реестр | [Паспорт](../../../backend/internal/usecase/calc/definition_findings.go) |
| [C13](code.md#L119) | Устранённые findings | Реестр | [Паспорт](../../../backend/internal/usecase/calc/definition_findings.go) |
| [C14](code.md#L120) | Findings density | Не найден | — |
| [C15](code.md#L121) | Размер MR | Реестр | [Паспорт](../../../backend/internal/usecase/calc/definition_mr_structure.go) |
| [C16](code.md#L122) | Изменение сложности | Реестр | [Паспорт](../../../backend/internal/usecase/calc/definition_mr_structure.go) |
| [C17](code.md#L123) | Новые копии в MR | Реестр | [Паспорт](../../../backend/internal/usecase/calc/definition_mr_structure.go) |
| [C18](code.md#L124) | Давление изменений | Не найден | — |
| [C19](code.md#L125) | Change concentration | Не найден | — |
| [C20](code.md#L126) | Hotspot shortlist | Не найден | — |
| [C21](code.md#L127) | Temporal coupling A↔B | Не найден | — |
| [C22](code.md#L128) | Межкомпонентные совместные изменения | Не найден | — |
| [C23](code.md#L129) | Концентрация знаний | Не найден | — |
| [C24](code.md#L135) | Возраст открытой находки | Часть | Даты доступны у находки; нет требуемого распределения возрастов по открытой когорте. [Код](../../../frontend/src/pages/technical/finding-detail/ui/finding-details.tsx) |
| [C25](code.md#L136) | Net backlog | Часть | Виден результат сравнения base/head; изменения общего backlog за окно отдельно не посчитаны. [Код](../../../backend/internal/usecase/calc/finding_metrics.go) |
| [C26](code.md#L137) | Принятые исключения | Реестр | [Паспорт](../../../backend/internal/usecase/calc/definition_findings.go) |
| [C27](code.md#L138) | TODO/FIXME/HACK | Не найден | — |
| [C28](code.md#L139) | Patch line coverage | Реестр | [Паспорт](../../../backend/internal/usecase/calc/definition_mr_structure.go) |
| [C29](code.md#L140) | Изменённые функции без доступного покрытия | Не найден | — |
| [C30](code.md#L141) | Review latency и first review | Часть | A07 допускает первый внешний комментарий при отсутствии review events и время открытия при неизвестной дате ready. [Код](../../../backend/internal/usecase/calc/review.go) |
| [C31](code.md#L142) | Findings со связанной задачей | Не найден | — |
| [C32](code.md#L143) | Проверяемость рекомендаций | Не найден | — |
| [C33](code.md#L144) | Действия по предупреждениям | Не найден | — |
| [C34](code.md#L145) | Оценка effort внешнего инструмента | Не найден | — |
| [C35](code.md#L146) | Freshness | Реестр | [Паспорт](../../../backend/internal/usecase/calc/definition_analysis.go) |
| [C36](code.md#L147) | Latency/overhead анализатора | Реестр | [Паспорт](../../../backend/internal/usecase/calc/definition_analysis.go) |

## Безопасность

| ID | Показатель | Состояние | Основание |
|---|---|---|---|
| [S01](security.md#L103) | Матрица проверок | Реестр | [Паспорт](../../../backend/internal/usecase/calc/definition_analysis.go) |
| [S02](security.md#L104) | SAST file coverage | Реестр | [Паспорт](../../../backend/internal/usecase/calc/definition_analysis.go) |
| [S03](security.md#L105) | Dependency resolution | Реестр | [Паспорт](../../../backend/internal/usecase/calc/definition_analysis.go) |
| [S04](security.md#L106) | История secrets | Реестр | [Паспорт](../../../backend/internal/usecase/calc/definition_analysis.go) |
| [S05](security.md#L107) | Свежесть DB | Реестр | [Паспорт](../../../backend/internal/usecase/calc/definition_analysis.go) |
| [S06](security.md#L108) | Доля актуально просканированных artifacts | Не найден | — |
| [S07](security.md#L109) | Успешность security jobs | Реестр | [Паспорт](../../../backend/internal/usecase/calc/definition_analysis.go) |
| [S08](security.md#L110) | Scan freshness per scope | Реестр | [Паспорт](../../../backend/internal/usecase/calc/definition_analysis.go) |
| [S09](security.md#L118) | Открытые actionable security occurrences по kind/native severity | Реестр | [Паспорт](../../../backend/internal/usecase/calc/definition_security.go) |
| [S10](security.md#L119) | Новые code/dependency findings MR относительно comparable base | Реестр | [Паспорт](../../../backend/internal/usecase/calc/definition_findings.go) |
| [S11](security.md#L120) | Устранённые находки | Реестр | [Паспорт](../../../backend/internal/usecase/calc/definition_findings.go) |
| [S12](security.md#L121) | SAST findings по CWE/rule с native confidence | Реестр | [Паспорт](../../../backend/internal/usecase/calc/definition_security.go) |
| [S13](security.md#L122) | Affected package instances | Реестр | [Паспорт](../../../backend/internal/usecase/calc/definition_security.go) |
| [S14](security.md#L123) | Уникальные advisories | Реестр | [Паспорт](../../../backend/internal/usecase/calc/definition_security.go) |
| [S15](security.md#L124) | Fixable findings | Реестр | [Паспорт](../../../backend/internal/usecase/calc/definition_security.go) |
| [S16](security.md#L125) | Проблемы новых зависимостей | Реестр | [Паспорт](../../../backend/internal/usecase/calc/definition_security.go) |
| [S17](security.md#L126) | Уязвимости образа по immutable digest | Часть | Парсер принимает состав отчёта сканера; отдельный срез по неизменяемому digest требует проверки связи с артефактом. [Код](../../../backend/internal/usecase/normalize/report_trivy.go) |
| [S18](security.md#L127) | Небезопасные конфигурации | Реестр | [Паспорт](../../../backend/internal/usecase/calc/definition_security.go) |
| [S19](security.md#L128) | Потенциальные секреты | Реестр | [Паспорт](../../../backend/internal/usecase/calc/definition_security.go) |
| [S20](security.md#L129) | Подтверждённые/отозванные секреты | Не найден | — |
| [S21](security.md#L135) | KEV-affected occurrences | Не найден | — |
| [S22](security.md#L136) | EPSS distribution и count выше threshold в текущем snapshot | Не найден | — |
| [S23](security.md#L137) | Reachability states | Не найден | — |
| [S24](security.md#L138) | Exposure states | Не найден | — |
| [S25](security.md#L139) | Affected services | Не найден | — |
| [S26](security.md#L140) | SBOM coverage | Не найден | — |
| [S27](security.md#L141) | Unknown licenses | Не найден | — |
| [S28](security.md#L142) | License policy violations | Не найден | — |
| [S29](security.md#L143) | Signature verification coverage | Не найден | — |
| [S30](security.md#L144) | Provenance verification coverage | Не найден | — |
| [S31](security.md#L150) | Возраст открытых actionable findings | Часть | Даты доступны у находки; нет требуемого распределения возрастов по открытой когорте. [Код](../../../frontend/src/pages/technical/finding-detail/ui/finding-details.tsx) |
| [S32](security.md#L151) | Время исправления | Не найден | — |
| [S33](security.md#L152) | Время триажа | Часть | Есть отдельное решение об исключении; нет агрегата по всем обработанным находкам. [Код](../../../frontend/src/pages/technical/exception-form/ui/exception-form-page.tsx) |
| [S34](security.md#L153) | Просрочка SLA | Не найден | — |
| [S35](security.md#L154) | Active exceptions | Реестр | [Паспорт](../../../backend/internal/usecase/calc/definition_findings.go) |
| [S36](security.md#L155) | Reopened findings | Не найден | — |
| [S37](security.md#L156) | Triage disposition | Часть | Есть отдельное решение об исключении; нет агрегата по всем обработанным находкам. [Код](../../../frontend/src/pages/technical/exception-form/ui/exception-form-page.tsx) |
| [S38](security.md#L157) | Новые находки из новых данных | Реестр | [Паспорт](../../../backend/internal/usecase/calc/definition_findings.go) |
| [S39](security.md#L158) | Неполнота приоритизации | Не найден | — |
| [S40](security.md#L159) | Security gate bypass | Не найден | — |

## CI/CD

| ID | Показатель | Состояние | Основание |
|---|---|---|---|
| [I01](ci-cd.md#L142) | Финальная успешность | Реестр | [Паспорт](../../../backend/internal/usecase/calc/definition_ci.go) |
| [I02](ci-cd.md#L143) | First-pass success | Реестр | [Паспорт](../../../backend/internal/usecase/calc/definition_ci.go) |
| [I03](ci-cd.md#L144) | Проверки со сменой fail→pass | Реестр | [Паспорт](../../../backend/internal/usecase/calc/definition_ci.go) |
| [I04](ci-cd.md#L145) | Retry overhead | Реестр | [Паспорт](../../../backend/internal/usecase/calc/definition_ci.go) |
| [I05](ci-cd.md#L146) | Success с разрешёнными падениями | Реестр | [Паспорт](../../../backend/internal/usecase/calc/definition_ci.go) |
| [I06](ci-cd.md#L147) | Распределение исходов | Реестр | [Паспорт](../../../backend/internal/usecase/calc/definition_ci.go) |
| [I07](ci-cd.md#L148) | Причины failure | Реестр | [Паспорт](../../../backend/internal/usecase/calc/definition_ci.go) |
| [I08](ci-cd.md#L149) | Missing required checks | Реестр | [Паспорт](../../../backend/internal/usecase/calc/definition_findings.go) |
| [I09](ci-cd.md#L150) | Missing/invalid reports | Реестр | [Паспорт](../../../backend/internal/usecase/calc/definition_findings.go) |
| [I10](ci-cd.md#L151) | Completeness источника | Реестр | [Паспорт](../../../backend/internal/usecase/calc/definition_ci.go) |
| [I11](ci-cd.md#L157) | Wall duration run | Часть | Длительность отдельной сборки; нет двух распределений wall/end-to-end по когорте. [Код](../../../frontend/src/pages/ci-result/ui/pipeline-overview.tsx) |
| [I12](ci-cd.md#L158) | Runner queue | Не найден | — |
| [I13](ci-cd.md#L159) | Execution consumption | Экран | Сумма измеренного времени попыток по job и источнику, включая отдельный расход повторов. [Код](../../../frontend/src/pages/home/ui/project-ci-time.tsx) |
| [I14](ci-cd.md#L160) | Critical path | Не найден | — |
| [I15](ci-cd.md#L161) | Time to first actionable failure | Не найден | — |
| [I16](ci-cd.md#L162) | Time to green | Не найден | — |
| [I17](ci-cd.md#L163) | Nightly duration/outcomes по suite/config cohort | Не найден | — |
| [I18](ci-cd.md#L164) | Расчётная стоимость | Не найден | — |
| [I19](ci-cd.md#L170) | Outcomes tests | Реестр | [Паспорт](../../../backend/internal/usecase/calc/definition_test_coverage.go) |
| [I20](ci-cd.md#L171) | Test instability | Часть | Число сборок с падением и смешанный исход на том же SHA; нет доли по полному знаменателю каталога. [Код](../../../frontend/src/pages/home/ui/test-attention.tsx) |
| [I21](ci-cd.md#L172) | Test fail rate | Часть | Число сборок с падением и смешанный исход на том же SHA; нет доли по полному знаменателю каталога. [Код](../../../frontend/src/pages/home/ui/test-attention.tsx) |
| [I22](ci-cd.md#L173) | Test duration tail | Часть | Длительность, skipped и измеренные строки видны у исполнения; нет соответствующего агрегата каталога. [Код](../../../frontend/src/pages/ci-result/ui/pipeline-tests.tsx) |
| [I23](ci-cd.md#L174) | Stable-suite progress | Не найден | — |
| [I24](ci-cd.md#L175) | Quarantined/skipped debt | Часть | Длительность, skipped и измеренные строки видны у исполнения; нет соответствующего агрегата каталога. [Код](../../../frontend/src/pages/ci-result/ui/pipeline-tests.tsx) |
| [I25](ci-cd.md#L176) | Line coverage | Реестр | [Паспорт](../../../backend/internal/usecase/calc/definition_test_coverage.go) |
| [I26](ci-cd.md#L177) | Branch coverage | Реестр | [Паспорт](../../../backend/internal/usecase/calc/definition_test_coverage.go) |
| [I27](ci-cd.md#L178) | Patch coverage | Экран | Явный alias к C28 в карточке MR. [Код](../../../backend/internal/usecase/calc/definition_mr_structure.go) |
| [I28](ci-cd.md#L179) | Coverage data reach | Часть | Сравнение покрытия относится к полученным измерениям; нет реестра всех ожидаемых областей. [Код](../../../frontend/src/pages/home/ui/test-history.tsx) |
| [I29](ci-cd.md#L180) | Ресурс перезапусков из-за test failures | Не найден | — |
| [I30](ci-cd.md#L181) | Test-to-code map availability | Часть | Длительность, skipped и измеренные строки видны у исполнения; нет соответствующего агрегата каталога. [Код](../../../frontend/src/pages/ci-result/ui/pipeline-tests.tsx) |
| [I31](ci-cd.md#L187) | Валидность конфигурации | Не найден | — |
| [I32](ci-cd.md#L188) | Потенциально опасные CI patterns | Не найден | — |
| [I33](ci-cd.md#L189) | Неизменяемость внешних steps/images | Не найден | — |
| [I34](ci-cd.md#L190) | Соответствие required policy | Не найден | — |
| [I35](ci-cd.md#L191) | Overhead CraftPulse | Часть | Время известно по job, но нет классификации собственных jobs craftPulse и требуемого p95. [Код](../../../frontend/src/pages/home/ui/project-ci-time.tsx) |
| [I36](ci-cd.md#L192) | Artifact linkage | Не найден | — |
| [I37](ci-cd.md#L200) | Deployment frequency | Не найден | — |
| [I38](ci-cd.md#L201) | Change lead time | Не найден | — |
| [I39](ci-cd.md#L202) | Change fail rate | Не найден | — |
| [I40](ci-cd.md#L203) | Failed deployment recovery time | Не найден | — |
| [I41](ci-cd.md#L204) | Deployment rework rate | Не найден | — |
| [I42](ci-cd.md#L205) | Rollback rate | Не найден | — |
| [I43](ci-cd.md#L206) | Verified delivery evidence | Не найден | — |
| [I44](ci-cd.md#L207) | Проверки до production | Не найден | — |
| [I45](ci-cd.md#L208) | Waivers/bypasses при релизе | Не найден | — |
| [I46](ci-cd.md#L209) | CD observation completeness | Не найден | — |

## Активность

| ID | Показатель | Состояние | Основание |
|---|---|---|---|
| [A01](activity.md#L56) | Коммиты | Не найден | — |
| [A02](activity.md#L57) | Изменённые файлы | Часть | C15 даёт файлы, добавления и удаления в итоговом diff MR; область и разрезы каталога шире. [Код](../../../backend/internal/usecase/calc/mr_structure.go) |
| [A03](activity.md#L58) | Объём diff | Часть | C15 даёт файлы, добавления и удаления в итоговом diff MR; область и разрезы каталога шире. [Код](../../../backend/internal/usecase/calc/mr_structure.go) |
| [A04](activity.md#L59) | Регулярность недель | Не найден | — |
| [A05](activity.md#L60) | Готовые MR в ожидании | Реестр | [Паспорт](../../../backend/internal/usecase/calc/definition_review.go) |
| [A06](activity.md#L61) | Возраст очереди | Реестр | [Паспорт](../../../backend/internal/usecase/calc/definition_review.go) |
| [A07](activity.md#L62) | Время до первого ревью | Реестр | [Паспорт](../../../backend/internal/usecase/calc/definition_review.go) |
| [A08](activity.md#L63) | Доля MR с первым ответом в срок | Не найден | — |
| [A09](activity.md#L64) | Ревью→merge | Часть | Есть расчёт времени до ответа и событие merge; длительность после первого ревью ещё не опубликована. [Код](../../../backend/internal/usecase/calc/review_points.go) |
| [A10](activity.md#L65) | MR без назначенного reviewer | Реестр | [Паспорт](../../../backend/internal/usecase/calc/definition_review.go) |
| [A11](activity.md#L66) | Раунды ревью | Не найден | — |
| [A12](activity.md#L67) | Неразрешённые обсуждения | Не найден | — |
| [A13](activity.md#L68) | Повторное ожидание reviewer | Не найден | — |
| [A14](activity.md#L69) | Время ожидания автора | Не найден | — |
| [A15](activity.md#L70) | Концентрация ревью | Не найден | — |
| [A16](activity.md#L71) | Очередь по зоне владения | Часть | Есть очередь и отдельные MR; нет полного расчёта по зонам владения или политике обязательной связи. [Код](../../../frontend/src/pages/home/ui/review-attention.tsx) |
| [A17](activity.md#L72) | Концентрация изменений | Не найден | — |
| [A18](activity.md#L73) | MR с подтверждённой задачей | Реестр | [Паспорт](../../../backend/internal/usecase/calc/links.go) |
| [A19](activity.md#L74) | Изменения с документационным контекстом | Не найден | — |
| [A20](activity.md#L75) | Покрытие цепочки | Реестр | [Паспорт](../../../backend/internal/usecase/calc/links.go) |
| [A21](activity.md#L76) | Непривязанные изменения | Часть | Есть очередь и отдельные MR; нет полного расчёта по зонам владения или политике обязательной связи. [Код](../../../frontend/src/pages/home/ui/review-attention.tsx) |
| [A22](activity.md#L77) | События по дням/типам | Реестр | [Паспорт](../../../backend/internal/usecase/calc/definition_review.go) |
| [A23](activity.md#L78) | Задержка доставки событий | Реестр | [Паспорт](../../../backend/internal/usecase/calc/definition_activity.go) |
| [A24](activity.md#L79) | Полнота истории | Реестр | [Паспорт](../../../backend/internal/usecase/calc/definition_activity.go) |
| [A25](activity.md#L80) | Межкомандные передачи | Не найден | — |
| [A26](activity.md#L81) | Опыт команды | Не найден | — |
| [A27](activity.md#L82) | Обновлённость | Реестр | [Паспорт](../../../backend/internal/usecase/calc/definition_activity.go) |
| [A28](activity.md#L83) | Покрытие actor-kind | Реестр | [Паспорт](../../../backend/internal/usecase/calc/definition_activity.go) |
| [A29](activity.md#L84) | Покрытие структуры | Не найден | — |
| [A30](activity.md#L85) | Качество связей | Реестр | [Паспорт](../../../backend/internal/usecase/calc/definition_activity.go) |

## Документация

| ID | Показатель | Состояние | Основание |
|---|---|---|---|
| [D01](documentation.md#L73) | Охват | Реестр | [Паспорт](../../../backend/internal/usecase/calc/definition_documentation.go) |
| [D02](documentation.md#L74) | Покрытие форматов | Не найден | — |
| [D03](documentation.md#L75) | Явный владелец Git-корня и доля Markdown-документов с владельцем при полном инвентаре и заданном ключе front matter | Реестр | [Паспорт](../../../backend/internal/usecase/calc/definition_documentation.go) |
| [D04](documentation.md#L76) | Назначение/аудитория | Не найден | — |
| [D05](documentation.md#L77) | Service coverage | Не найден | — |
| [D06](documentation.md#L78) | Onboarding coverage | Не найден | — |
| [D07](documentation.md#L79) | Runbook coverage | Не найден | — |
| [D08](documentation.md#L80) | Просроченный review | Не найден | — |
| [D09](documentation.md#L81) | Возраст изменения | Часть | Список и даты изменений документов; нет p50/p85 по последней содержательной версии. [Код](../../../frontend/src/pages/home/ui/project-documents.tsx) |
| [D10](documentation.md#L82) | Локальные broken links | Реестр | [Паспорт](../../../backend/internal/usecase/calc/definition_documentation.go) |
| [D11](documentation.md#L83) | Внешние link failures | Не найден | — |
| [D12](documentation.md#L84) | Orphan docs | Не найден | — |
| [D13](documentation.md#L85) | Структурные нарушения | Часть | Видны findings правил документов; нет доли уникальных затронутых документов по полному охвату. [Код](../../../backend/internal/usecase/normalize/report_docs_sarif.go) |
| [D14](documentation.md#L86) | API description coverage | Не найден | — |
| [D15](documentation.md#L87) | Example coverage | Не найден | — |
| [D16](documentation.md#L88) | Проверяемость примеров | Не найден | — |
| [D17](documentation.md#L89) | API/doc drift | Не найден | — |
| [D18](documentation.md#L90) | Подтверждённость review | Не найден | — |
| [D19](documentation.md#L91) | Время восстановления docs | Не найден | — |
| [D20](documentation.md#L92) | Task/doc traceability | Часть | Есть отдельные связи; отсутствует знаменатель по типам задач с обязательными документами. [Код](../../../backend/internal/usecase/view/task_related.go) |
| [D21](documentation.md#L93) | Готовность к передаче | Не найден | — |
| [D22](documentation.md#L94) | ADR coverage | Не найден | — |
| [D23](documentation.md#L95) | Publication parity | Не найден | — |
| [D24](documentation.md#L96) | Spec validation | Реестр | [Паспорт](../../../backend/internal/usecase/calc/definition_documentation.go) |
| [D25](documentation.md#L97) | Breaking API changes с migration guide | Не найден | — |
| [D26](documentation.md#L98) | Runbook exercise success | Не найден | — |
| [D27](documentation.md#L99) | Полнота/свежесть сбора | Реестр | [Паспорт](../../../backend/internal/usecase/calc/definition_analysis.go) |
| [D28](documentation.md#L100) | Исключения | Часть | Есть решения об исключениях; нет отдельной доли по всем подавленным нарушениям документации. [Код](../../../frontend/src/pages/technical/exceptions/ui/exception-list.tsx) |
| [D29](documentation.md#L101) | Дубли/противоречия | Не найден | — |
| [D30](documentation.md#L102) | Открытые подтверждённые нарушения по правилу, критичности и возрасту. Возраст отсчитывается от самого раннего отчёта области с тем же отпечатком находки | Реестр | [Паспорт](../../../backend/internal/usecase/calc/definition_documentation.go) |
| [D31](documentation.md#L103) | Поиск без результата | Не найден | — |
| [D32](documentation.md#L104) | Успешность поиска | Не найден | — |
| [D33](documentation.md#L105) | Полезность | Не найден | — |
| [D34](documentation.md#L106) | Повторные обращения | Не найден | — |

## Задачи

| ID | Показатель | Состояние | Основание |
|---|---|---|---|
| [T01](tasks.md#L84) | Создано | Часть | Карточка эпика показывает состав, события и прогресс; это ограниченная когорта, без полной формулы каталога. [Код](../../../backend/internal/usecase/view/epic_flow.go) |
| [T02](tasks.md#L85) | Backlog на дату | Не найден | — |
| [T03](tasks.md#L86) | Возраст backlog | Не найден | — |
| [T04](tasks.md#L87) | Начато | Реестр | [Паспорт](../../../backend/internal/usecase/calc/definition.go) |
| [T05](tasks.md#L88) | Завершено | Реестр | [Паспорт](../../../backend/internal/usecase/calc/definition.go) |
| [T06](tasks.md#L89) | Доставлено | Не найден | — |
| [T07](tasks.md#L90) | Отменено/дубликаты | Реестр | [Паспорт](../../../backend/internal/usecase/calc/definition.go) |
| [T08](tasks.md#L91) | Cycle time | Реестр | [Паспорт](../../../backend/internal/usecase/calc/definition.go) |
| [T09](tasks.md#L92) | Lead time | Часть | Когорта первого завершения и дата создания известны; T08 использует дату старта. [Код](../../../backend/internal/usecase/calc/points.go) |
| [T10](tasks.md#L93) | В пределах target | Реестр | [Паспорт](../../../backend/internal/usecase/calc/definition.go) |
| [T11](tasks.md#L94) | Aging vs target | Реестр | [Паспорт](../../../backend/internal/usecase/calc/definition.go) |
| [T12](tasks.md#L95) | Полный WIP | Реестр | [Паспорт](../../../backend/internal/usecase/calc/definition.go) |
| [T13](tasks.md#L96) | Blocked WIP | Реестр | [Паспорт](../../../backend/internal/usecase/calc/definition.go) |
| [T14](tasks.md#L97) | Возраст WIP | Реестр | [Паспорт](../../../backend/internal/usecase/calc/definition.go) |
| [T15](tasks.md#L98) | Blocked duration | Реестр | [Паспорт](../../../backend/internal/usecase/calc/definition.go) |
| [T16](tasks.md#L99) | Время по состояниям | Часть | Движок строит эпизоды работы и интервалы. Самостоятельный агрегат из каталога отсутствует. [Код](../../../backend/internal/usecase/calc/timeline.go) |
| [T17](tasks.md#L100) | Доля active-state time | Часть | Движок строит эпизоды работы и интервалы. Самостоятельный агрегат из каталога отсутствует. [Код](../../../backend/internal/usecase/calc/timeline.go) |
| [T18](tasks.md#L101) | Баланс потока | Реестр | [Паспорт](../../../backend/internal/usecase/calc/definition.go) |
| [T19](tasks.md#L102) | Исходный план | Не найден | — |
| [T20](tasks.md#L103) | Выполнение плана | Не найден | — |
| [T21](tasks.md#L104) | Scope changes | Не найден | — |
| [T22](tasks.md#L105) | Carry-over | Не найден | — |
| [T23](tasks.md#L106) | Reopen | Реестр | [Паспорт](../../../backend/internal/usecase/calc/definition.go) |
| [T24](tasks.md#L107) | Возвраты из приёмки/регресса | Не найден | — |
| [T25](tasks.md#L108) | Escaped defects | Не найден | — |
| [T26](tasks.md#L109) | DoD coverage | Не найден | — |
| [T27](tasks.md#L110) | DoD verified | Не найден | — |
| [T28](tasks.md#L111) | Task↔MR traceability | Реестр | [Паспорт](../../../backend/internal/usecase/calc/links.go) |
| [T29](tasks.md#L112) | Дубликаты/конфликты трекеров | Не найден | — |
| [T30](tasks.md#L113) | Бизнес-покрытие | Часть | Карточка эпика показывает состав, события и прогресс; это ограниченная когорта, без полной формулы каталога. [Код](../../../backend/internal/usecase/view/epic_flow.go) |
| [T31](tasks.md#L114) | Mix работ | Часть | Задачи распределены по типу источника; нет подтверждённой классификации business/maintenance/security/support. [Код](../../../frontend/src/pages/home/ui/work-distribution.tsx) |
| [T32](tasks.md#L115) | Срок бизнес-эпика | Часть | Карточка эпика показывает состав, события и прогресс; это ограниченная когорта, без полной формулы каталога. [Код](../../../backend/internal/usecase/view/epic_flow.go) |
| [T33](tasks.md#L116) | Зависимости | Не найден | — |
| [T34](tasks.md#L117) | Время передачи | Не найден | — |
| [T35](tasks.md#L118) | Completed→delivered lag | Не найден | — |
| [T36](tasks.md#L119) | Rework episodes | Часть | Движок строит эпизоды работы и интервалы. Самостоятельный агрегат из каталога отсутствует. [Код](../../../backend/internal/usecase/calc/timeline.go) |
| [T37](tasks.md#L120) | Прогноз | Не найден | — |
| [T38](tasks.md#L121) | Полнота полей | Реестр | [Паспорт](../../../backend/internal/usecase/calc/definition.go) |
| [T39](tasks.md#L122) | Полнота истории | Реестр | [Паспорт](../../../backend/internal/usecase/calc/definition.go) |
| [T40](tasks.md#L123) | Свежесть и lag | Реестр | [Паспорт](../../../backend/internal/usecase/calc/definition.go) |
| [T41](tasks.md#L124) | Mapping coverage | Реестр | [Паспорт](../../../backend/internal/usecase/calc/definition.go) |
| [T42](tasks.md#L125) | Reconciliation variance | Реестр | [Паспорт](../../../backend/internal/usecase/calc/definition.go) |
