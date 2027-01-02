# Как выпустить «Лапку»

Короткий практический гайд: что прогнать перед выкладкой, как поднять стек
на сервере (Docker Compose / Dokploy) и как откатиться.

## 0. Перед релизом

На своей машине в чистом дереве:

```bash
cd backend && uv sync && uv run pytest -q && uv run ruff check app tests
cd ../frontend && npm ci && npm run typecheck && npm test && npm run build
```

`npm run build` собирает `frontend/dist` вместе с service worker — без него
PWA не обновится. Минимальный smoke-набор после выкладки: вход, добавление
ткани, старт/пауза/завершение таймера, список покупок, выгрузка бэкапа.

## 1. Docker Compose (свой сервер)

1. Скопируйте `.env.example` в `.env` и замените `POSTGRES_PASSWORD` на сильный.
2. Для публичного доступа включите `COOKIE_SECURE=true` и откройте только
   порт фронтенда; nginx проксирует `/api/` на бэкенд в том же origin.
3. Поднимите стек:

   ```bash
   docker compose up --build -d
   ```

   Приложение: `http://<сервер>:8080` (`HTTP_PORT` в `.env`).
   Миграции применяются при старте бэкенда (`alembic upgrade head`).

4. Создайте первый аккаунт через форму регистрации или CLI. Если чужие
   регистрации не нужны, потом поставьте `ALLOW_REGISTRATION=false`:

   ```bash
   docker compose exec backend python -m app.cli create-owner --username owner
   ```

5. Для локального HTTPS с самоподписанным сертификатом:

   ```bash
   bash scripts/gen-cert.sh
   bash -c "docker compose -f docker-compose.yml -f docker-compose.https.yml up -d"
   ```

   На Windows выполняйте compose из Git Bash/WSL: PowerShell ломает относительные
   пути в volume оверлея. В продакшене берите сертификат доверенного CA.

## 2. Продакшен на Dokploy (`lapka.blinov.monster`)

Стек описан в `docker-compose.dokploy.yml` и деплоится через Dokploy при пуше в
`main`. Выкатка идёт без простоя, поэтому вместо стандартной команды Dokploy в
настройках приложения (Advanced → Command) стоит цепочка. Dokploy пропускает только
`docker compose … && docker compose …`, свой скрипт туда не подставить.

```text
compose -p APP -f F build backend release
docker compose -p APP -f F up -d --wait --wait-timeout 180 backend-next
docker compose -p APP -f F up -d --no-deps --wait --wait-timeout 180 backend
docker compose -p APP -f F run --rm --no-deps -T release
docker compose -p APP -f F up -d --no-deps --wait frontend
docker compose -p APP -f F exec -T frontend nginx -s reload
docker compose -p APP -f F rm -sf backend-next
docker compose -p APP -f F up -d --remove-orphans
```

Строки соединены через `&&`, `APP` это appName в Dokploy, `F` это
`docker-compose.dokploy.yml`. Что происходит:

1. `backend-next` с новой версией применяет миграции и проходит проверку, пока
   старая версия отвечает. Не поднялся: цепочка обрывается, сайт остаётся на старой.
2. Пересоздаётся `backend`, запросы в это время обслуживает `backend-next`.
3. `release` кладёт фронт в том `swatch_web` и переключает ссылку `current`
   (`infrastructure/publish.sh`). Старые чанки живут ещё 30 дней для открытых вкладок.
4. nginx перечитывает конфиг, `backend-next` уходит.

Ограничения:

- Пока идёт выкатка, старый код работает на уже обновлённой базе. Удалять или
  переименовывать колонку надо в два релиза: сначала код перестаёт её использовать,
  потом миграция удаляет.
- Смена тега `swatch-web:N` (обновление самого nginx) и настроек `db` пересоздаёт
  контейнер, это секунды простоя.
- Откат: `git revert` и пуш. Коммиты до появления этой схемы с цепочкой не соберутся.
- На пустом сервере в первый раз nginx нужен опубликованный фронт, порядок тот же.

База данных (PostgreSQL 17) и том медиа `swatch_media` ежедневно
бэкапятся в Backblaze B2 (хранилище задаётся в Dokploy).

## 3. Особенность PWA-релиза

Обновление включено в prompt-режиме: новая версия **не перезагружает страницу
сама**. Пользователь видит snackbar «Доступно обновление — перезагрузите
страницу» и обновляется, когда закончил работу. Проверяйте после релиза, что
свежий `sw.js` отдаётся без кеша, иначе тост не появится.

## 4. Бэкап и откат

Перед выкладкой снимите копию:

```bash
scripts/backup.sh                       # backups/swatch-<дата>/
scripts/verify-backup.sh backups/swatch-<дата>
```

Откат Docker Compose:

```bash
docker compose down
scripts/restore.sh backups/swatch-<дата> --yes
docker compose up -d
```

Скрипт останавливает контейнеры, переливает дамп и медиа, затем поднимает
стек обратно. Он перезаписывает данные — перед запуском убедитесь, что
выбрали правильный каталог и стек (`COMPOSE_PROJECT_NAME` для тестового).

## 5. Чек-лист после релиза

- [ ] Вход создаёт/принимает владельца, интерфейс на нужном языке.
- [ ] Таймер: старт → пауза → повторное нажатие завершает сессию.
- [ ] Офлайн-действие уходит в outbox и синхронизируется после сети.
- [ ] PWA показывает «Приложение готово к работе офлайн», обновление — тостом.
- [ ] Экраны выглядят как на кадрах в `docs/screenshots/`.
- [ ] Бэкап скачивается из Профиля и проходит `verify-backup.sh`.
