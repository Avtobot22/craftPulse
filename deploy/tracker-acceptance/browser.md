# Браузерная приёмка AC-11

Сценарии проверяют UI-09, UI-10 и UI-11 на отдельной установке профиля D с
PostgreSQL, API, worker, nginx и записанным набором задач Jira Cloud. Адаптер
`adapter-test` собирается отдельно и подставляется как встроенный `jira_cloud`.
Его конфигурация и журнал доступны оператору локально. Браузер обращается к
обычному API приложения.

## Установка

Выполняй команды из корня репозитория. Используй отдельный Docker-хост или
запускай установку без другой копии профиля D на этом хосте. Профиль использует
фиксированную подсеть. Подготовь тестовую организацию `ac11` и отдельное приложение
OIDC с callback `https://localhost:18443/o/ac11/callback`.

1. Возьми один [OCI-выпуск](../profile-d/README.md#получение-и-повторный-запуск) для API, worker и frontend.
   Для проверки изменений до выпуска собери оба образа из одной ревизии
   с `COMMIT_SHA` в аргументах сборки. Задай ссылки образов в
   `CRAFTPULSE_SERVER_IMAGE` и `CRAFTPULSE_FRONTEND_IMAGE`, каталог проверок
   выбранной ревизии в `CHECK_PROFILES_PATH`, SHA в `AC11_RELEASE_SHA`.
2. Подготовь новый `SECRETS_DIR` и TLS для localhost по инструкции
   [локального профиля D](../profile-d/README.md#локальный-запуск).
   До команд сборки и запуска из той инструкции подготовь тестовый адаптер.
3. Задай переменные установки. Пути должны быть абсолютными и находиться вне
   checkout. `AC11_SCENARIO_DIR` должен быть доступен оператору для записи и
   контейнеру адаптера (UID 65532) для чтения. Используй отдельный пустой каталог
   `AC11_EVIDENCE_DIR` с режимом 0700.

   ```sh
   AC11_WORK=$(mktemp -d)
   export COMPOSE_PROJECT_NAME=craftpulse-ac11-local
   export SITE_URL=https://localhost:18443
   export BIND_IP=127.0.0.1
   export AC11_ORGANIZATION=ac11
   export AC11_EVIDENCE_DIR="$AC11_WORK/evidence"
   mkdir -m 0700 "$AC11_EVIDENCE_DIR"
   export AC11_ADAPTER_DIR="$AC11_WORK/adapter"
   export AC11_SCENARIO_DIR="$AC11_WORK/scenario"
   export AC11_ADAPTER_BINARY="$AC11_WORK/adapter-test"
   mkdir -m 0755 "$AC11_ADAPTER_DIR" "$AC11_SCENARIO_DIR"
   printf '{}\n' > "$AC11_SCENARIO_DIR/scenario.json"
   chmod 0644 "$AC11_SCENARIO_DIR/scenario.json"
   (cd backend && CGO_ENABLED=0 go build -p=2 -o "$AC11_ADAPTER_BINARY" ./cmd/adapter-test)
   ```

   `AC11_WORK` - новый локальный каталог оператора. Положи в `AC11_ADAPTER_DIR`
   следующие файлы. Пароли и ключи генерируй для этой установки.

   | Файл | Содержимое | UID и режим |
   | --- | --- | --- |
   | `owner-password`, `db-owner-password` | Пароль владельца базы, один на оба файла | 65532 и 70 соответственно, 0400 |
   | `app-password`, `db-app-password` | Пароль адаптера, один на оба файла | 65532 и 70 соответственно, 0400 |
   | `master-key` | 32 случайных байта в Base64 | 65532, 0400 |
   | `service-key` | Случайный ключ API адаптера, общий с API и worker | 65532, 0400 |
   | `tls-key.pem` | TLS-ключ адаптера | 65532, 0400 |
   | `tls-cert.pem` | Самоподписанный TLS-сертификат с SAN `DNS:adapter-test` и назначением доверенного CA | 65532, 0444 |

4. Создай отдельную базу адаптера. Compose подхватит миграции и дождётся адаптера
   перед запуском ядра. Определи функцию `ac11` в текущей оболочке.

   ```sh
   ac11() {
     docker compose -f deploy/profile-d/compose.yaml \
       -f deploy/tracker-acceptance/browser.compose.yaml "$@"
   }
   ac11 up --wait postgres
   ac11 exec -T -u postgres postgres sh /usr/local/bin/adapter-db ac11
   ac11 up -d --wait nginx worker
   ```

5. Установи организацию в своей копии по [схеме профиля D](../profile-d/README.md).
   Одноразовый процесс `api install` запускай с настройками организации
   `INSTALL_ORGANIZATIONS=ac11`, `ORG_AC11_NAME`, `ORG_AC11_OIDC_ISSUER`,
   `ORG_AC11_OIDC_CLIENT_ID`, `ORG_AC11_ADMIN_SUBJECT` и привязанным файлом для
   `ORG_AC11_OIDC_CLIENT_SECRET_FILE`. Основное подключение к PostgreSQL и бакету
   процесс наследует от API.

   ```sh
   ac11 run --rm --no-deps -T -e INSTALL_ORGANIZATIONS=ac11 \
     -e ORG_AC11_NAME -e ORG_AC11_OIDC_ISSUER -e ORG_AC11_OIDC_CLIENT_ID \
     -e ORG_AC11_ADMIN_SUBJECT \
     -e ORG_AC11_OIDC_CLIENT_SECRET_FILE=/run/secrets/install-oidc-ac11 \
     -v "$AC11_OIDC_SECRET_FILE:/run/secrets/install-oidc-ac11:ro" \
     api /usr/local/bin/api install
   ```

   `AC11_OIDC_SECRET_FILE` содержит секрет тестового OIDC-приложения и доступен
   процессу с UID 65532.

## Прогон

1. Установи Chromium и Firefox из закреплённого Playwright, как описано в
   [матрице AC-01](../stand/browser-testing.md#матрица-окружения). Запиши полные
   версии из команды запуска движков в `AC11_CHROMIUM_VERSION` и
   `AC11_FIREFOX_VERSION`.
2. Для `AC11_STORAGE_STATE` задай абсолютный путь к закрытому файлу сессии вне
   checkout. Сохрани сессию администратора организации `ac11` в этом
   состоянии. Например, в `frontend/e2e` запусти:

   ```sh
   umask 077
   npm exec --no -- playwright codegen --ignore-https-errors \
     --save-storage="$AC11_STORAGE_STATE" "$SITE_URL/o/ac11"
   ```

   Войди, дождись страницы организации и закрой сеанс записи. Сессия нужна
   обоим браузерам. В артефакты прогона положи только каталог доказательств.
3. Запусти из корня репозитория:

   ```sh
   umask 077
   npm --prefix frontend/e2e test -- --config ac11.config.mjs
   ```

Для каждого сценария создаётся новое подключение, которое отключается после
проверки. Прогон последовательно проходит обе репетиции в каждом браузере в
окне 1280 × 800. Для отказов на второй странице после контрольной сверки
ограничение размера страницы уменьшается до пяти записей. При восстановлении
адаптер задерживает успешный ответ сверки, чтобы браузер успел проверить
прежний last success и частичную полноту во время сверки.

В `run.json` сохраняются SHA выпуска, версии браузеров, конфигурации адаптера,
исходы сценариев, обезличенный журнал запросов и пути к PNG в оттенках серого.
Для 429 тест сверяет время каждого запроса между отказом и первым повтором
с показанным в интерфейсе сроком. Между репетициями сравниваются исходы и
порядок шагов диагностики. Соседние одинаковые автоматические повторы считаются
одним шагом, а полный список запросов остаётся в отчёте. Прогон завершается
ошибкой при расхождении или недостающем сценарии.

По окончании останови только тестовый Compose-проект командой `ac11 down`.
