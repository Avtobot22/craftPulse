# craftPulse

craftPulse собирает данные о задачах, изменениях кода и проверках CI. Руководитель, менеджер и техлид могут открыть отчёт, разобраться в задержке или находке и перейти к исходным событиям в пределах своих прав.

## Функциональность

- Командные отчёты и история проекта показывают поток задач, блокировки, ревью и результаты проверок.
- Карточка задачи связывает историю трекера с MR и запусками CI. Сводка MR показывает состояние изменения, тестов и отчётов анализаторов.
- Команда подключает поддержанные источники и может загрузить готовые отчёты или выполнить штатные проверки на своём runner.

## Запуск

Для полного запуска нужны Docker и параметры подключения стенда. Используй [локальный профиль D](deploy/profile-d/README.md#локальный-запуск) или [инструкцию стенда](deploy/profile-d/README.md#выкат-на-стенд). Профиль поднимает PostgreSQL, SeaweedFS, API, worker и frontend.

Для разработки frontend с уже запущенным API выполни команды из корня репозитория.

```sh
npm --prefix frontend ci --no-audit --no-fund
npm --prefix frontend run dev
```

Vite выводит адрес страницы. По умолчанию запросы API идут на `http://localhost:8080`. Для другого адреса задай `API_PROXY_TARGET` перед запуском. Версии Node.js и npm указаны в [манифесте frontend](frontend/package.json), версия Go - в [go.mod](backend/go.mod).

## Стек

Go и Gin для API, React и TypeScript для браузера, PostgreSQL и River для данных и фоновых задач, S3-совместимый SeaweedFS для файлов. [Контракт API](api/openapi.yaml) используется при генерации серверных и клиентских типов.

## Проверки

```sh
python3 scripts/check_repository.py
python3 -m unittest discover -s tests -v
npm --prefix frontend run check
```

Порядок Go, браузерных и нагрузочных проверок описан в [документе тестирования](docs/testing.md). Для локальной проверки заголовка коммита подключи общий hook командой `git config --local core.hooksPath .githooks`. Изменения проходят через PR и проверку CI.

## Документы

- [Видение](docs/vision.md)
- [SRS](docs/srs.md)
- [Бизнес-план](docs/business-plan.md)
- [SAD](docs/sad.md)
- [Риски](docs/risks.md)
- [Тестирование](docs/testing.md)
