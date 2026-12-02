# Вход и привязка учётной записи GitHub

## Регистрация приложения

Для входа нужен отдельный OAuth-клиент GitHub.com. На стенде адрес возврата — `https://craftpulse.defects.team/auth/github/callback`. Оператор открывает подготовленную форму в браузере под владельцем приложения и нажимает **Create GitHub App**. В настройках созданного приложения он выбирает **Generate a new client secret**. Параметры формы включают адрес сайта, callback и доступность для пользователей GitHub. Webhook выключен. Для чтения числового ID пользователя подходят стандартные разрешения формы. [Открыть заполненную форму GitHub](https://github.com/settings/apps/new?name=craftPulse%20defects.team%20login&description=Sign%20in%20to%20craftPulse&url=https%3A%2F%2Fcraftpulse.defects.team&callback_urls%5B%5D=https%3A%2F%2Fcraftpulse.defects.team%2Fauth%2Fgithub%2Fcallback&public=true&webhook_active=false) · [Настройки регистрации](https://docs.github.com/en/apps/sharing-github-apps/registering-a-github-app-using-url-parameters) · [Вход от имени пользователя](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-a-user-access-token-for-a-github-app)

Публичный Client ID задаётся через `GITHUB_OAUTH_CLIENT_ID`. Значение Client secret сохраняется в закрытом файле, доступном процессу API, путь к нему задаётся через `GITHUB_OAUTH_CLIENT_SECRET_FILE`. Пара параметров необязательна. При отсутствии обоих вход через GitHub выключен. Приложение использует полученный пользовательский токен для одного вызова `GET https://api.github.com/user` и сохраняет в учётной записи строковое представление числового `id`. [Ответ GitHub](https://docs.github.com/en/rest/users/users#get-the-authenticated-user)

Подходит также отдельный **OAuth App** с тем же callback и домашней страницей для этой установки. Регистрация OAuth App выполняется в браузерных настройках разработчика. Регистрация GitHub App через manifest тоже включает подтверждение владельцем в браузере, после которого GitHub выдаёт одноразовый код в `redirect_url`. Этот адрес обмена manifest и пользовательский OAuth callback выполняют разные операции. [Регистрация OAuth App](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/creating-an-oauth-app) · [Регистрация с manifest](https://docs.github.com/en/apps/sharing-github-apps/registering-a-github-app-from-a-manifest)

## Браузерный контракт

На общем экране `/login` пользователь входит по почте. Вход через GitHub доступен на `/login/{slug}`, если организация активна, у неё есть активное подключение GitHub и в установке настроен OAuth-клиент. Страница получает список через `GET /api/v1/session/methods/{slug}`. Ответ общего `GET /api/v1/session/account/options` содержит `github: false`.

| Действие | Запрос | Результат |
| --- | --- | --- |
| Начать вход | `POST /api/v1/session/github/start`, JSON `{"intent":"login","slug":"demo"}`, тот же Origin | 200 и JSON `{"url":"…"}` с адресом GitHub |
| Привязать GitHub | Тот же POST с `{"intent":"link"}` и cookie текущей сессии | 200 с адресом GitHub. Сервер берёт организацию из сессии |
| Завершить вход | `GET /auth/github/callback` с `code`, `state` и cookie попытки | 302 на `/` с организационной сессией `__Host-cp_session` |
| Завершить привязку | Тот же callback из исходной действующей сессии | 302 на `/account/security?linked=github` |
| Обработать ошибку | Callback для известной попытки | 302 на `/login/{slug}` либо `/account/security` с `github_error=cancelled\|expired\|conflict\|unavailable\|unlinked`. Для неизвестной или просроченной попытки используется `/login?github_error=expired` |

При старте привязки требуется подтверждённая сессия участника (401). Проверка Origin и доступности организации с активным GitHub-коннектором может вернуть 403. Неподдерживаемый тип запроса даёт 415, неизвестный intent или отсутствующий slug для login — 422, выключенный OAuth-клиент — 503.

Попытка живёт 10 минут. Сервер записывает ID организации вместе с хешами cookie и state, PKCE verifier и, для привязки, ID текущей сессии. Cookie `__Host-cp_github` использует Secure, HttpOnly и SameSite=Lax. После одноразового погашения попытки приложение обменивает код с PKCE S256, читает числовой GitHub ID и повторно проверяет активность коннектора внутри транзакции создания сессии или привязки.

Подтверждённая почта, явная привязка числового GitHub ID и действующее членство в указанной организации обязательны для выдачи сессии. Ответ `unlinked` на странице организации охватывает как отсутствующую привязку, так и отсутствие активного членства. Чтобы добавить GitHub, участник входит по почте или старым способом и открывает «Способы входа». Там можно подтвердить почту и привязать профиль в контексте своей организации. Регистрация организации, приглашения и выбор организации используют почтовый вход.

Миграция 78 погашает короткоживущие незавершённые попытки, добавляет обязательную ссылку на организацию и при откате также сбрасывает попытки. Браузер начинает прерванный вход заново. Ключ поиска попытки новой версии отделён от ключей старого обработчика, поэтому при параллельной работе версий погасить её может только обработчик организационного входа. Постоянные связи GitHub и существующие организационные сессии сохраняются. Пока в инсталляции работает предыдущая версия API со схемой 78, она не может записать новую попытку с пустой организацией.
