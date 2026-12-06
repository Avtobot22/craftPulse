# Runner профилей craftPulse для GitLab

Для Go fixture используется отдельный проектный Docker runner с тегом
`craftpulse-profiles`. Запускай его на выделенном Linux/amd64 хосте с собственным
Docker daemon и постоянным адресом выхода к craftPulse. Docker socket доступен
только менеджеру runner.

[Профили и формат пакета](../../../backend/internal/ci/profiles/README.md).

## Подготовка выпуска

1. Возьми `release-manifest.json` и `check-profiles.yaml` одного опубликованного
   SHA по [инструкции выпуска](../../profile-d/README.md#получение-и-повторный-запуск). На хосте runner
   используй Docker daemon, к которому будет подключён менеджер.
2. Возьми digest Linux/amd64 helper для той же версии GitLab Runner, что
   закреплена в [Compose](compose.yaml). Для 19.6.0 бери
   `registry.gitlab.com/gitlab-org/gitlab-runner/gitlab-runner-helper:x86_64-v19.6.0`.
   После разрешения тега используй полный адрес `<repository>@sha256:<digest>`.
3. Выполни прогрев на хосте runner. Команда скачивает отсутствующие образы по
   digest и проверяет SHA-256, дату и источник базы внутри образа Trivy с
   отключённой сетью.

   ```sh
   python3 deploy/stand/craftpulse-ci/prepare_runner.py release/release-manifest.json \
     --helper-image "$HELPER_IMAGE" > runner-release.json.new &&
     mv runner-release.json.new runner-release.json
   ```

   В записи `runner-release.json` есть SHA выпуска, digest базового образа,
   профилей и helper, а также digest, дата и OCI-источник базы Trivy. После
   стендовой проверки сохрани эту запись в `deploy/stand/craftpulse-ci/`.
4. Создай runner типа Project для Go fixture. Сделай его защищённым, закрепи
   за проектом и отключи jobs без тега. Заполни
   [config.toml.example](config.toml.example) по записи runner. Вставь токен
   аутентификации runner в локальный `config.toml` с правами
   `0600` в `/etc/craftpulse-profile-runner/`. Установи `compose.yaml`
   в каталог менеджера и выполни `docker compose up -d`. При частном CA
   установи цепочку доверия для GitLab checkout и HTTPS к craftPulse до
   запуска jobs. Менеджеру и jobs нужен DNS для обоих адресов.
5. В `.env` действующего [профиля D](../../profile-d/README.md) задай
   `RUNNER_NETWORK` по адресу выхода runner, который видит доверенный
   пограничный прокси craftPulse. Для одного IPv4-адреса используй `/32`,
   для одного IPv6-адреса - `/128`. Примени конфигурацию штатным выкатом
   профиля D с выпуском, использованным для прогрева. Сохрани протокол
   из `GET /api/v1/installation/protocols/latest` с исходом `passed`
   для проверки `runner_network`.

## Подключение fixture

1. Свяжи репозиторий GitLab с проектом craftPulse. Для компонента Go подтверди
   матрицу builtin с `go-default` (код), `opengrep-default` (SAST),
   `trivy-default` (SCA), `gitleaks-default` (секреты) и
   `git-markdown-openapi` (документация). Привяжи корень документации
   fixture к области репозитория.
2. В защищённой сессии администратора выпусти токен проекта через
   `createUploadToken` (`POST /api/v1/upload-tokens`). Передай значение
   владельцу секретов по закрытому каналу. В GitLab задай
   `CRAFTPULSE_UPLOAD_TOKEN` как Masked and hidden и Protected с выключенным
   Expand variable reference. Задай `CRAFTPULSE_URL` адресом стенда по HTTPS
   и тоже ограничь защищёнными refs. Оба значения хранятся только в переменных
   этого проекта.
3. Получи JSON через `getCiConfiguration`
   (`GET /api/v1/projects/{project_id}/ci-configuration?ci_system=gitlab_ci`).
   Сохрани `.snippet` как `craftpulse.gitlab-ci.yml`
   (`jq -er .snippet ci-configuration.json > craftpulse.gitlab-ci.yml`).
   Сверь пять job-образов с `images` записи runner. В каждой job генератор
   добавляет `craftpulse-ci upload` после команды профиля. Подключи include,
   тег runner и правила для каждой job из [fixture.gitlab-ci.yml](fixture.gitlab-ci.yml)
   в корневом `.gitlab-ci.yml`. Проверь итог через GitLab CI Lint и внеси
   изменение обычным MR в Go fixture. Если ключ экземпляра GitLab в craftPulse
   отличается от нормализованного базового URL GitLab, задай `CRAFTPULSE_INSTANCE_KEY` в YAML
   по настройке подключения.
4. Pipeline после merge стартует в защищённой основной ветке. Для приёмки
   лёгкого MR-профиля разреши MR pipelines доступ к защищённым переменным
   и runner в настройках fixture. Используй защищённую исходную ветку
   этого же проекта и пользователя с правом записи в целевую ветку. Доступ
   на запись в обе ветки оставь доверенным участникам fixture.

## Стендовая приёмка

Полный прогон профилей, приёма отчётов и замера MR описан в
[протоколе приёмки MVP-06](../../tracker-acceptance/check-profiles.md).

- Проверь исход каждой профильной job отдельно. Сгенерированный фрагмент
  допускает ошибки отдельных jobs в общем исходе pipeline. Сохрани ID
  pipeline, jobs и квитанций. В логе завершённой передачи должны быть
  итог квитанции и ссылка на неё. Сверь адреса образов с
  `runner-release.json`, проверь отсутствие скачивания образов и обновления
  базы Trivy.
- От лица владельца GitLab проверь все страницы `GET /api/v4/projects/:id/variables`
  и `GET /api/v4/groups/:id/variables` для каждой родительской группы. В
  локальный вывод направляй только ключи и флаги `protected` и `masked`.
  Ожидаются две переменные проекта и пустые списки групп. Проверь
  отсутствие открытого значения токена в журнале.
- С действующим токеном fixture отправь тестовый пакет через
  `POST /api/v1/ingest/packages` с хоста вне `RUNNER_NETWORK`.
  Ожидай HTTP 403 без `Location` и новой квитанции.
- Отзови токен через `DELETE /api/v1/upload-tokens/{upload_token_id}` и
  повтори job на runner. Запрос профиля с отозванным токеном должен вернуть
  HTTP 401. Нового пакета и квитанции быть не должно. Выпусти новый токен,
  обнови защищённую переменную и запусти pipeline ещё раз. Сверь квитанции
  и исходы jobs с первым успешным прогоном.

## Обновление

Приостанови runner и дождись завершения текущих jobs. Подготовь новый manifest,
каталог и запись runner по процедуре прогрева. Примени новый каталог при выкате
профиля D, обнови базовый образ в `config.toml` и получи фрагмент заново.
Перезапусти менеджер, возобнови runner после синхронизации каталога и фрагмента
и прогони приёмку. Сохрани прежние образы и запись до успешного прогона, чтобы
можно было вернуть прежний каталог и фрагмент. База Trivy меняется вместе с
образом профиля.
