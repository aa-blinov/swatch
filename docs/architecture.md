# «Лапка»: архитектура

PWA для швейной мастерской и небольшого ателье (исходное ТЗ: `tz.txt`). Модульный монолит:
FastAPI backend + PostgreSQL, React/Vite frontend, один origin за reverse proxy.

## Слои backend

- `backend/app/core/` — конфиг, ошибки, безопасность (Argon2id, сессии, CSRF).
- `backend/app/database/` — SQLAlchemy-модели и сессия.
- `backend/app/services/` — бизнес-логика: склад (`inventory`), таймер (`timer`),
  себестоимость (`costing`), проекты (`projects`). Роутеры бизнес-логику не содержат.
- `backend/app/mcp/` — MCP-сервер (`/mcp`): 41 инструмент поверх тех же маршрутов API,
  OAuth 2.1 и личные токены.
- `backend/app/api/` — HTTP-слой `/api/v1`, Pydantic-схемы, единый формат ошибок.

## Ключевые решения

- Главная для гостя это лендинг `frontend/public/welcome.html`. nginx выбирает его по
  отсутствию cookie `swatch_csrf`, остальным сразу отдаёт приложение.
- Деньги — `Decimal`/`NUMERIC`, округление HALF_UP до тиына только в итогах.
  Неизвестная цена = `NULL` + флаг неполного расчёта, не ноль.
- Количество ткани — миллиметры (`int`) в отрезах; прочие количества — `Decimal`
  в базовой единице материала. Неявные преобразования запрещены: единица операции
  должна совпадать с базовой единицей материала (`material_unit_mismatch`).
- Остатки не хранятся агрегатом: фактический остаток выводится из журнала
  `StockMovement`, свободный = фактический − активные резервы. Исторические
  операции не правятся — только компенсирующие.
- Таймер: источник истины — сервер (`accumulated_seconds + now − started_at`),
  `setInterval` на фронте только рисует. Офлайн-действия таймера — outbox в
  IndexedDB (Dexie), идемпотентные ключи, синхронизация при online/visible.
- Завершение проекта — одна транзакция: списания → освобождение резервов →
  снимок себестоимости (`ProjectCostSnapshot`). Повторный вызов идемпотентен.
- Авторизация: регистрация с логином и паролем (`ALLOW_REGISTRATION`), данные
  каждого аккаунта изолированы. Argon2id, серверные сессии (хеш токена в БД),
  cookie HttpOnly+SameSite, CSRF-токен в заголовке для изменяющих запросов.
- Лимиты попыток (`core/ratelimit.py`): вход, регистрация, сброс и смена пароля,
  по адресу клиента и логину. Адрес nginx берёт из `X-Forwarded-For` от Traefik.
- Удаление аккаунта (`POST /auth/delete-account`, только с паролем и из приложения)
  стирает все строки с `user_id`, помощников и папку с файлами.
- Помощники (`core/staff.py`): отдельный вход в мастерскую владельца, доступ
  к заказам, клиентам и оплатам, без себестоимости, прибыли, склада и настроек.
- Медиа: проверка MIME через Pillow, лимит пикселей (decompression bomb),
  пересохранение в WebP без EXIF/GPS, миниатюры, размеры в БД для masonry.
  Квота на мастерскую `MEDIA_QUOTA_BYTES` (1 ГБ), считается по диску.

## ER-диаграмма

```mermaid
erDiagram
  User ||--|| UserSettings : has
  User ||--o{ Category : owns
  Category ||--o{ Category : parent
  User ||--o{ Material : owns
  Category ||--o{ Material : categorizes
  Material ||--o{ MaterialBatch : batches
  MaterialBatch ||--o{ FabricCut : cuts
  Material ||--o{ StockMovement : movements
  MaterialBatch ||--o{ StockMovement : movements
  FabricCut ||--o{ StockMovement : movements
  Project ||--o{ StockReservation : reserves
  Material ||--o{ StockReservation : reserves
  User ||--o{ Project : owns
  Project ||--o{ ProjectMaterial : planned
  Project ||--o{ MaterialConsumption : consumes
  Project ||--o{ WorkSession : sessions
  WorkStage ||--o{ WorkSession : stage
  Project ||--o{ ProjectExpense : expenses
  Project ||--|| ProjectCostSnapshot : snapshot
  Project ||--o{ JournalEntry : journal
  User ||--o{ Collection : owns
  Collection ||--o{ CollectionItem : items
  User ||--o{ Pattern : owns
  Project ||--o{ ProjectPattern : uses
  Pattern ||--o{ ProjectPattern : uses
  User ||--o{ ShoppingItem : owns
  User ||--o{ MediaAsset : owns
```

## Бизнес-инварианты

1. Фактический остаток не может уйти в минус; резерв — сверх свободного остатка.
2. Резерв не списывает материал; списание по чужому резерву запрещено.
3. Отрез ткани нельзя неявно объединять с другим; расход только по выбранному
   отрезу/партии с сохранением цены партии (`unit_cost_snapshot`).
4. Одна незавершённая рабочая сессия на владельца; смена этапа завершает
   текущую сессию и создаёт новую.
5. Себестоимость завершённого изделия заморожена снимком; смена цен/ставок
   позже её не меняет. Ставка фиксируется в каждой сессии.
6. Критические операции идемпотентны по ключу (`Idempotency-Key` / уникальный
   индекс): повторная отправка не даёт двойного списания.

## Соответствие стеку §16 и Definition of Done

Definition of Done (ТЗ §30) принят в объёме **P0-ядра** (§27): развёртывание
Docker Compose, PostgreSQL, PWA, каталог/партии/отрезы, изделия, резервы и
списания, таймер с восстановлением, плановая и фактическая себестоимость,
настройки, резервное копирование с фактически проверенным восстановлением
(`docs/restore-test.md`), HTTPS за reverse proxy (самоподписанный сертификат
для локальной проверки — `docker-compose.https.yml`, TLSv1.3 подтверждён).

Замены библиотек из §16 функционально эквивалентными решениями (осознанные
отклонения, а не недореализация сценариев):

| Требование §16 | Что используется | Почему |
|---|---|---|
| React Hook Form + Zod | Контролируемые формы React + серверная валидация Pydantic | Формы камерные, объём небольшой; zod в зависимостях оставлен для схем |
| Vaul (bottom sheet) | Собственный Sheet/компонент (тот же UX: выезжает снизу, Esc, диалог на десктопе) | Не тащит лишнюю зависимость ради одного паттерна |
| Masonic | CSS-columns masonry | Известные aspect-ratio из БД дают тот же результат без виртуализации |
| dnd-kit | HTML5 drag-and-drop (десктоп) + Pointer Events drag на ручке (сенсор) + кнопки «Выше/Ниже» | Сенсорный сценарий работает без тяжёлой библиотеки; порядок сразу пишется в API |
| Yet Another React Lightbox | Собственный Lightbox (стрелки, Esc, счётчик) | Минимальный сценарий просмотров фото |
| Playwright | Playwright в репозитории: smoke + полный E2E по §26 (`frontend/e2e/`) | Выполняется против запущенного стека |
| shadcn/ui | MUI 7 с собственной темой Material Design 3 | Готовая доступность и поведение компонентов |
| Motion, Testcontainers | CSS-анимации; интеграция с настоящим PostgreSQL через Docker | Тесты API гоняются на SQLite, restore/HTTPS проверены на живом стеке |

## Ограничения первой версии

- Офлайн: гарантированно работает таймер (outbox) и кеш приложения; полный
  офлайн-каталог — после стабилизации (по ТЗ §20.2).
- Импорт бэкапа восстанавливает данные в пустой/текущий аккаунт по совпадению
  UUID c пропуском существующих (документ `docs/backup.md`).
  В новом аккаунте стандартные категории, этапы и места хранения не двоятся.
  Файл уходит кусками по 4 МБ (`PUT /backup/import/chunk`), потому что Traefik
  обрывает запросы дольше 60 секунд.
- Геометрия раскроя не строится; отрезы учитываются размерами.
