# Запуск профиля D

## Локальный запуск

Для первого запуска на Linux понадобятся Docker с Compose v2, Python 3.9+, OpenSSL и curl. Выполни команды из корня репозитория.

```sh
cd deploy/profile-d
export SECRETS_DIR=/var/lib/craftpulse-profile-d-local
sudo python3 prepare.py init-local "$SECRETS_DIR"
sudo openssl req -x509 -newkey ed25519 -nodes -days 7 -subj /CN=localhost \
  -addext subjectAltName=DNS:localhost,IP:127.0.0.1 \
  -keyout "$SECRETS_DIR/tls-key.pem" -out "$SECRETS_DIR/tls-cert.pem"
sudo chmod 0400 "$SECRETS_DIR/tls-key.pem"
docker compose -f compose.yaml -f compose.local.yaml build migrate nginx
docker compose -f compose.yaml -f compose.local.yaml up -d --wait
sudo curl --fail --cacert "$SECRETS_DIR/tls-cert.pem" https://localhost:18443/readyz
```

Интерфейс доступен на https://localhost:18443. Для повторного запуска используй тот же `SECRETS_DIR` и повтори команды Compose.

## Выкат на стенд

На хосте подготовь [.env](.env.example) и [rollout.json](rollout.example.json) по образцам. Для выката нужны TLS, каталог профилей проверок, параметры входа и комплект SOPS. На машине оператора установи Python, ORAS, SOPS, age и OpenSSL, настрой доступ к стенду по SSH и к образам в GHCR. Запусти выкат из корня репозитория.

```sh
export SOPS_AGE_KEY_FILE=/secure/operator.age.txt
python3 deploy/profile-d/rollout.py deploy --bundle /secure/stand.sops.json "$RELEASE_SHA"
```

Укажи полный SHA опубликованного выпуска в `RELEASE_SHA`. Для другого хоста передай `--host` перед `deploy`. Для возврата к ранее установленному совместимому выпуску выполни `python3 deploy/profile-d/rollout.py rollback "$PREVIOUS_SHA"`.

## Срок хранения расчётов

Переменная окружения worker `CALC_SUPERSEDED_RETENTION_DAYS` задаёт срок хранения заменённых ревизий в сутках для всех активных организаций. По умолчанию переменная отсутствует или равна `0`, автоматическое удаление ревизий выключено. Допустимые положительные значения от 1 до 36500.

До включения согласуйте срок и проверьте восстановление свежей резервной копии на отдельной БД. Задание `calc.gc` запускается при старте лидера worker и затем ежедневно. Срок отсчитывается от момента замены ревизии. Задание пропускает текущие ревизии, закрепления и ссылки сохранённых срезов. Незакреплённые старые ревизии после очистки перестанут открываться по идентификатору.

Одна транзакция удаляет до 500 устаревших ревизий и до пяти неиспользуемых блоков старше суток. Сверяйте записи `SUPERSEDED_REVISIONS` в `audit.deletion`, статус `calc.gc` в River, объём WAL и свободное место. Возврат значения к `0` с перезапуском worker останавливает дальнейшее удаление ревизий. Штатная сборка неиспользуемых блоков продолжается. Удалённую историю можно вернуть из резервной копии.
