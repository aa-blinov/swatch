# Деплой на Cloudflare (free tier)

Альтернативная реализация того же приложения: один Worker (API + статика
фронта), D1 вместо PostgreSQL, R2 + Images вместо Pillow и volume.
Контракт API совпадает с FastAPI-версией, фронтенд не меняется.

## Что где лежит

- `workers/api/src/index.ts` — весь API на Hono (аутентификация, склад,
  таймер, себестоимость, проекты, подборки, медиа, статистика, CSV).
- `workers/api/schema.sql` — схема D1 (SQLite); деньги — в тиинах (целые).
- `workers/api/wrangler.toml` — биндинги DB/MEDIA/IMAGES/ASSETS.
- Фронт раздаётся из `frontend/dist` как Workers Static Assets
  (`run_worker_first = ["/api/*"]`), поэтому один origin и те же cookie.

## Лимиты free tier, о которые спроектировано

- Workers: 100k запросов/день, **10 мс CPU** на запрос. Логика специально
  лёгкая: без обработки картинок в коде (это сломало бы CPU-лимит).
- D1: 5 GB суммарно; 5M чтений строк/день, 100k записей строк/день.
  Для личного приложения запасов хватает с запасом.
- R2: 10 GB хранения, egress бесплатный.
- Images: ~5k уникальных трансформаций/мес — при загрузке фото делаем
  ровно две (full webp 1600px + thumb 480px), EXIF срезается трансформацией.

## Что нужно от владельца аккаунта Cloudflare (доступы)

Аккаунт создаёт и авторизует только владелец — агент не может зайти в чужой
аккаунт сам. Два варианта:

### Вариант A (рекомендуется): `wrangler login` на этой машине

```powershell
cd workers\api
npx wrangler login   # откроет браузер, подтвердить доступ для Wrangler
```

Логин OAuth хранится локально у Wrangler, ничего секретного мне передавать
не нужно: после этого агент сможет деплоить вашими командами ниже.

### Вариант B: API-токен

Дашборд Cloudflare → My Profile → API Tokens → Create Token (Custom):

- Account → Workers Scripts → Edit
- Account → D1 → Edit
- Account → R2 → Edit
- Account → Images → Edit (если пункт доступен в списке)
- Account → Account Settings → Read

Токен и Account ID задаются локально в env (`CLOUDFLARE_API_TOKEN`,
`CLOUDFLARE_ACCOUNT_ID`) — не в репозитории и не в чат лучше не слать;
токен, который уже засветился где-либо, потом перевыпустить.

## Деплой (после авторизации)

```powershell
cd frontend && npm run build
cd ..\workers\api
npx wrangler d1 create swatch-db        # вернёт database_id — вписать в wrangler.toml
npm run db:remote                        # применить schema.sql к облачной D1
npx wrangler r2 bucket create swatch-media
npm run deploy                           # wrangler deploy: https://swatch.<поддомен>.workers.dev
```

Первый вход в облачной версии — bootstrap владельца, как и локально.

## Локальная проверка (wrangler dev, Miniflare)

Прогнано на этой машине (локальные D1/R2, без облака):

- `npm run typecheck` в `workers/api` — чисто.
- Smoke-сценарий против `wrangler dev`: bootstrap владельца, ставка
  2 500 ₸/ч, ткань 5 м по 3 500 ₸/м, проект, резерв 2,2 м,
  сверх-резерв отклонён (400 `insufficient_free_stock`), ручная сессия
  2 ч (труд 5 000 ₸), завершение списанием 1,9 м — снимок себестоимости
  **11 650 ₸**, остаток материала 3,1 м, резерв 0, повторное завершение
  идемпотентно, аналитика: запасы 10 850 ₸. Времена запросов в логе
  wrangler: 7–62 мс. `GET /` отдаёт собранный фронт
  (`<title>Swatch — швейная мастерская</title>`).

## Свой домен вместо workers.dev

Адрес `*.workers.dev` из некоторых сетей не открывается (провайдер режет
TLS по SNI). Решение — Custom Domain на своей зоне:

1. Домен заводится зоной в аккаунте (дашборд → Add domain, план Free —
   либо зону создаёт агент по имени домена через API).
2. У регистратора (Namecheap) неймсерверы меняются на два NS Cloudflare;
   зона становится Active после распространения (минуты — часы).
   Регистрация домена при этом остаётся в Namecheap.
3. В `wrangler.toml` раскомментировать блок `[[routes]]` с
   `pattern = "swatch.<домен>"`, `custom_domain = true` и задеплоить —
   DNS-запись и сертификат Cloudflare создаст сам.

## Известные отличия от FastAPI-версии

- Деньги в D1 — целые тиины; в ответах API отдаются тенге как раньше.
- Транзакционность D1 слабее PostgreSQL: операции склада выполняются
  последовательными запросами; инварианты (неперерасход резерва и т.п.)
  проверяются в коде перед записью. Для одного владельца приемлемо,
  для публичной нагрузки понадобится сериализация (Durable Objects).
- `POST /auth/test-email` и SMTP в Worker-версии нет: почту в free tier
  удобнее отправлять внешним сервисом (например, Resend free).
- Бэкап Worker-версии: `GET /backup/export` отдаёт JSON всех таблиц;
  фотографии лежат в R2 и бэкапятся отдельно (rclone на R2 S3-доступ).
