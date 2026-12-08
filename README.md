# craftPulse

## Запуск приложения

На Linux с Docker Compose используй [профиль D](deploy/profile-d/README.md#локальный-запуск).

## Запуск frontend

Установи Node.js и npm по версиям из [package.json](frontend/package.json). Выполни команды из корня репозитория.

```sh
npm --prefix frontend ci --no-audit --no-fund
npm --prefix frontend run dev
```

Открой адрес из вывода Vite. Для API используется `http://localhost:8080`. Другой адрес задай через `API_PROXY_TARGET`.
