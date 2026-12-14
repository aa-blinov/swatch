# Как выпустить Swatch

Короткий практический гайд: что прогнать перед выкладкой, как поднять стек
на сервере и как откатиться. Два варианта — Docker Compose и Cloudflare.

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

4. Создайте единственного владельца — через форму первого входа или CLI:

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

## 2. Cloudflare (free tier)

Готовый пошаговый гайд — [`cloudflare.md`](cloudflare.md). Кратко:

- один Worker держит API и статику, D1 вместо PostgreSQL, R2 + Images вместо
  дисковых фото; контракт API тот же, фронтенд не меняется;
- Доступ: `npx wrangler login` в `workers/api` или API-токен с правами
  Workers/D1/R2/Images и `CLOUDFLARE_ACCOUNT_ID`;
- первый деплой: `npm run build` в `frontend`, затем в `workers/api` —
  `npx wrangler d1 create swatch-db`, записать `database_id` в `wrangler.toml`,
  `npm run db:remote`, `npx wrangler r2 bucket create swatch-media`,
  `npm run deploy`;
- дальше выкладка идёт сама: pushes в `main` прогоняют тесты и деплоят
  через `.github/workflows/deploy-cloudflare.yml`. Секреты репозитория —
  `CLOUDFLARE_API_TOKEN` и `CLOUDFLARE_ACCOUNT_ID`.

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

Откат Cloudflare: `npx wrangler rollback` в `workers/api` возвращает предыдущий
деплой Worker; данные D1 при этом не откатываются — используйте экспорт D1.

## 5. Чек-лист после релиза

- [ ] Вход создаёт/принимает владельца, интерфейс на нужном языке.
- [ ] Таймер: старт → пауза → повторное нажатие завершает сессию.
- [ ] Офлайн-действие уходит в outbox и синхронизируется после сети.
- [ ] PWA показывает «Приложение готово к работе офлайн», обновление — тостом.
- [ ] Сетка карточек и онбординг выглядят как на скринах из
      `.playwright-mcp/review/index.html`.
- [ ] Бэкап скачивается из Профиля и проходит `verify-backup.sh`.
