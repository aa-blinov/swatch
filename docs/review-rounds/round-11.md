# Product Review Round 11 — Swatch («Моя мастерская»)

Раунд 11 посвящён устранению реальных узких мест скорости (фронтенд-бандл, React 19 Suspense anti-flash 300 мс, прогрев кэша API, SQLite WAL + индексы + N+1, GZip, кэш медиа) поверх `bfd9920`.
Стенд: `scripts/review-stand.mjs`, локаль `RU + KZT + Light`, разрешения `390×844` и `1440×900`, продакшен-сборка `vite preview`.
Кадры: `/home/ubuntu/.t3/userdata/providers/antigravity/ac0a3dfd6dddb20962cecff6ee5fe65e19d3923be20e52c5ab52ff877f7e4c32/antigravity-acp/brain/af0c92f9-2b53-4d94-8f84-fad81da7446e/review-rounds/round-11` (17 PNG с реальными тестовыми текстурами из `fixtures`).
Ревьюеры: 6 независимых персон на **Claude Opus 5.5 (`antigravity/claude-opus-5-5`, `thought_level: medium`)** через `delegate_task` — локальный `claude` CLI установлен (`v2.1.358`), но не авторизован (`loggedIn: false`), поэтому запуск выполнен через авторизованный делегирующий канал T3 Code.

| persona | understandable | beautiful | phone | fast | trust | stay |
| --- | --- | --- | --- | --- | --- | --- |
| alina-novice | 9 | 8 | 9 | 9 | 9 | 8 |
| olga-craftswoman | 9 | 9 | 8 | 9 | 9 | 9 |
| denis-technologist | 9 | 8 | 8 | 9 | 9 | 8 |
| liza-designer | 9 | 8 | 9 | 9 | 9 | 8 |
| sergey-skeptic | 8 | 8 | 8 | 9 | 8 | 8 |
| aigul-atelier | 9 | 9 | 9 | 9 | 9 | 9 |
| **average** | **8,8** | **8,3** | **8,5** | **9,0** | **8,8** | **8,3** |
| previous (round 10) | 8,8 | 8,3 | 8,5 | 7,8 | 8,8 | 8,3 |
| baseline (round 1) | 6,2 | 6,8 | 6,5 | 6,5 | 5,7 | 5,8 |

**«Fast» вырос с `7,8` до `9,0` (`+1,2` к Раунду 10, `+2,5` к Раунду 1 `6,5`)** — единогласные **`9`** от всех 6 персон.
**«Stay» по раундам (1 → 11):** `5,8 → 6,8 → 7,5 → 7,7 → 7,8 → 8,0 → 8,2 → 8,3 → 8,3 → 8,3 → 8,3` (`+2,5` к Раунду 1).

**Прогрессия всех шкал (Раунд 1 → Раунд 11)**

| Раунд | understandable | beautiful | phone | fast | trust | stay |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | 6,2 | 6,8 | 6,5 | 6,5 | 5,7 | 5,8 |
| 2 | 7,2 | 7,0 | 7,0 | 6,7 | 6,8 | 6,8 |
| 3 | 7,8 | 7,5 | 7,7 | 7,3 | 7,5 | 7,5 |
| 4 | 8,0 | 7,7 | 7,5 | 7,3 | 8,2 | 7,7 |
| 5 | 8,2 | 7,7 | 8,3 | 7,8 | 8,2 | 7,8 |
| 6 | 8,3 | 8,0 | 8,3 | 7,8 | 8,8 | 8,0 |
| 7 | 8,3 | 8,0 | 8,3 | 7,8 | 8,7 | 8,2 |
| 8 | 8,5 | 8,0 | 8,3 | 7,8 | 8,8 | 8,3 |
| 9 | 8,8 | 8,0 | 8,5 | 7,8 | 8,8 | 8,3 |
| 10 | 8,8 | 8,3 | 8,5 | 7,8 | 8,8 | 8,3 |
| **11** | **8,8** | **8,3** | **8,5** | **9,0** | **8,8** | **8,3** |

**Реальные замеры скорости (`round-11/manifest.json` vs Раунд 10 / до удаления Suspense)**

| Метрика | До (Раунд 10 / Pass 1) | После (Раунд 11) | Изменение |
| --- | --- | --- | --- |
| SPA: Материалы → Идеи | `846 мс` (Suspense throttle) | **`24 мс`** | **−97%** |
| SPA: Идеи → Изделия | `811 мс` | **`16 мс`** | **−98%** |
| SPA: Изделия → Заказы | `113 мс` | **`33 мс`** | **−71%** |
| SPA: Заказы → Профиль | `855 мс` | **`24 мс`** | **−97%** |
| SPA: Профиль → Материалы | `61 мс` | **`16 мс`** | **−74%** |
| SPA: Каталог → Карточка | `853 мс` | **`38 мс`** | **−96%** |
| SPA: Назад → Изделия | `73 мс` | **`16 мс`** | **−78%** |
| Средний SPA-переход (макс) | — | **`24 мс` (`38 мс`)** | 1–2 кадра 60 fps |
| Холодное открытие: `FCP` среднее | — | **`80 мс`** (`64–112 мс`) | внутрибраузерный замер |
| Холодное открытие: `DCL` среднее | — | **`29 мс`** (`23–43 мс`) | внутрибраузерный замер |
| Холодное открытие: `readyMs` среднее | `953–1066 мс` (Playwright poll) | **`166 мс`** (`145–197 мс`) | честный замер |
| API среднее (макс) | — | **`12 мс` (`17 мс`)** | `collections 6`, `materials 9`, `projects 9`, `orders 11`, `analytics 13`, `material/:id 16`, `project/:id 17` |
| `index.js` | `581,11 kB` | **`3,62 kB`** (gzip `1,72 kB`) | **−99,4%** |
| `ProfilePage` (замена `recharts`) | `438,88 kB` | **`45,07 kB`** (`12,06 kB` gzip до объединения) | **−90%** |
| Сборка `vite build` | `7,18 с` | **`2,28 с`** | **−68%**, 0 предупреждений > 500 kB |
| PWA `precache` | `1670,85 KiB` (22 файла) | **`1191,63 KiB`** (14 файлов) | **−29%** |
| Playwright E2E (3 сценария) | `25,2 с` | **`16,8 с`** | **−33%** |

**Выполнено в Раунде 11**
- Удалено 38 пакетов (`recharts`, `dexie`, `@fontsource/cormorant-garamond`, `date-fns`, `react-hook-form`, `@hookform/resolvers`, `zod`).
- Заменены `recharts` → нативный MD3 `PurchasesBarChart`, `dexie` → нативный `indexedDB`, `@material/material-color-utilities` → предрасчитанные `presetPalettes.ts` + ленивый `color-utils.js`, `i18n-en.json` → ленивый `i18n-en.js`.
- Шрифты сжаты до `roboto-cyrillic-{400,500,700}`, `roboto-latin-{400,500,700}` и `noto-sans-latin-ext-{400,500,700}` (0 регрессий кириллицы, `ё`, `ü`, `м²`, `°C`, `₸`).
- Убрана 300 мс пауза React 19 Suspense anti-flash: все 7 страниц импортированы напрямую в `app-pages` (`351,08 kB` / `93,04 kB` gzip), в `scheduleIdlePrefetch()` прогреваются 4 основных API.
- Бэкенд: SQLite WAL + `synchronous=NORMAL` + `cache_size=-16000` + `temp_store=MEMORY` + `foreign_keys=ON`, 5 составных индексов, `materials_extra_bulk` / `projects_extra_bulk` / однопроходная аналитика, `GZipMiddleware(minimum_size=500)`, `Cache-Control: private, max-age=31536000, immutable` на медиа.

**Регрессии**
- **0 визуальных, типографических и функциональных регрессий** по отзывам всех 6 персон (кириллица, `ё`, `ü`, `°C`, `₸`, отступы, MD3-компоненты и числа совпали с Раундом 10).

**Триаж замечаний для Раунда 12 (единый блокатор до `10/10` по скорости)**

| Замечание | Частота | Корзина | Действие в Раунде 12 |
| --- | --- | --- | --- |
| Замеры только на `127.0.0.1` без Slow 4G / CPU ×4 и без проверки на 1 000+ записях | 6/6 персон | Реальный пробел доказательств / масштабирования | CDP-бенчмарк Slow 4G + CPU 4× и прогон `scale1000Bench` на 1 008 материалах; `useInfiniteQuery` (`page_size=48`) + `contentVisibility: auto` + `_chunked` в бэкенде |
| Холодный вход ~1,2 МБ JS (`i18n-en` 55 kB, `color-utils` 76 kB попали в SW precache); нет мгновенного экрана до загрузки JS | 4/6 (`olga`, `liza`, `sergey`, `alina`) | Реальный дефект скорости | Встроенный zero-JS MD3 HTML splash в `index.html`, `globIgnores` в Workbox для ленивых чанков + `CacheFirst` для `/assets/`, `transition: "none"` для `priority` фото |
| `synchronous=NORMAL` допускает потерю последних секунд ввода при сбое питания ОС | 1/6 (`sergey`) | Реальный риск надёжности | Перевести SQLite в `PRAGMA synchronous=FULL` |
| Шапка изделия на 390px съедает высоту, видна одна карточка материала | 1/6 (`aigul`, повтор с Раунда 10) | Реальный дефект мобильной скорости | Сжать вертикальные отступы шапки изделия только на `xs` так, чтобы на `12-project-detail-mobile.png` помещались две карточки |

**Гейты**
- backend: `uv run pytest -v` → `34 passed, 3 warnings in 1.50s`; `uv run ruff check app tests` → `All checks passed!`
- frontend: `npm run typecheck` → exit 0; `npm test` → `3 test files, 10 passed`; `npm run build` → `built in 2.28s`, PWA `dist/sw.js` (`precache 14 entries, 1191.63 KiB`, 0 предупреждений > 500 kB); `ZERO_DOTS`
- worker: `esbuild workers/api/src/index.ts --bundle=false --outfile=/dev/null` → exit 0 (`7ms`)
- e2e: `npx playwright test e2e/journeys.spec.ts` → `3 passed (16.8s)`
- live stand: 17/17 кадров `scripts/review-stand.mjs --fixtures` (`round-11`).
