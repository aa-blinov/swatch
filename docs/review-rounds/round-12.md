# Product Review Round 12 — Swatch («Моя мастерская»)

Раунд 12 проверяет скорость и надёжность на **реальном мобильном профиле Slow 4G + CPU 4×**, **масштабе 1 008 материалов**, с **встроенным zero-JS экраном запуска**, **уменьшенным SW precache**, **SQLite `synchronous=FULL`** и **компактной шапкой карточки изделия на 390×844** (поверх `bfd9920`).
Стенд: `scripts/review-stand.mjs`, локаль `RU + KZT + Light`, разрешения `390×844` и `1440×900`, продакшен-сборка `vite preview`.
Кадры: `/home/ubuntu/.t3/userdata/providers/antigravity/ac0a3dfd6dddb20962cecff6ee5fe65e19d3923be20e52c5ab52ff877f7e4c32/antigravity-acp/brain/af0c92f9-2b53-4d94-8f84-fad81da7446e/review-rounds/round-12` (17 PNG с реальными тестовыми текстурами из `fixtures`).
Ревьюеры: 6 независимых персон на **Claude Opus 5.5 (`antigravity/claude-opus-5-5`, `thought_level: medium`)** через `delegate_task` — локальный `claude` CLI установлен (`v2.1.358`), но не авторизован (`loggedIn: false`), поэтому запуск выполнен через авторизованный делегирующий канал T3 Code.

| persona | understandable | beautiful | phone | fast | trust | stay |
| --- | --- | --- | --- | --- | --- | --- |
| alina-novice | 9 | 8 | 9 | **10** | 9 | 8 |
| olga-craftswoman | 9 | 9 | **9** | **10** | 9 | 9 |
| denis-technologist | 9 | 8 | **9** | 9 | 9 | 8 |
| liza-designer | 9 | 8 | 9 | 9 | 9 | 8 |
| sergey-skeptic | 8 | 8 | 8 | 9 | 8 | 8 |
| aigul-atelier | 9 | 9 | 9 | 9 | 9 | 9 |
| **average** | **8,8** | **8,3** | **8,8** | **9,3** | **8,8** | **8,3** |
| previous (round 11) | 8,8 | 8,3 | 8,5 | 9,0 | 8,8 | 8,3 |
| pre-speed (round 10) | 8,8 | 8,3 | 8,5 | 7,8 | 8,8 | 8,3 |
| baseline (round 1) | 6,2 | 6,8 | 6,5 | 6,5 | 5,7 | 5,8 |

**Ключевые дельты:**
- **`fast`**: **`9,0 → 9,3`** (`+0,3` к Раунду 11, **`+1,5`** к Раунду 10 `7,8`, **`+2,8`** к Раунду 1 `6,5`) — первые две **`10`** (`alina-novice`, `olga-craftswoman`) и четыре твёрдые **`9`**.
- **`phone`**: **`8,5 → 8,8`** (`+0,3` к Раунду 11, **`+2,3`** к Раунду 1 `6,5`) — `olga-craftswoman` и `denis-technologist` подняли с `8` до `9` благодаря компактной шапке `12-project-detail-mobile.png`.
- **«Stay» по раундам (1 → 12):** `5,8 → 6,8 → 7,5 → 7,7 → 7,8 → 8,0 → 8,2 → 8,3 → 8,3 → 8,3 → 8,3 → 8,3` (`+2,5` к Раунду 1).

**Прогрессия всех шкал (Раунд 1 → Раунд 12)**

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
| 11 | 8,8 | 8,3 | 8,5 | 9,0 | 8,8 | 8,3 |
| **12** | **8,8** | **8,3** | **8,8** | **9,3** | **8,8** | **8,3** |

**Полная честная телеметрия скорости (`round-12/manifest.json`)**

| Категория | Метрика | Значение |
| --- | --- | --- |
| Localhost (обычный браузер) | `FCP` среднее (диапазон) | **`36 мс`** (`20–60 мс`, было `80 мс` в Раунде 11 — **−55%**) |
| Localhost | `DCL` среднее | **`35 мс`** (`26–70 мс`) |
| Localhost | `readyMs` среднее | **`190 мс`** (`143–268 мс`, уже с `synchronous=FULL`) |
| Localhost | SPA-переходы (7 маршрутов) | **`23 мс`** среднее (`13–48 мс`: `Материалы→Идеи 15`, `Идеи→Изделия 14`, `Изделия→Заказы 25`, `Заказы→Профиль 36`, `Профиль→Материалы 13`, `Каталог→Карточка 48`, `Назад→Изделия 13`) |
| Localhost | API среднее (макс) | **`11 мс`** (`7–18 мс`: `orders 7`, `collections 8`, `projects 8`, `analytics 9`, `materials 12`, `material/:id 12`, `project/:id 18`) |
| **Slow 4G + CPU 4×** (`1.6 Mbps / 750 kbps / 150 ms RTT`) | Первый визит (без HTTP и SW кэша, `322 687` байт JS по сети) | `splashFcpMs` **`360 мс`**, `dclMs` **`1 944 мс`**, `readyMs` **`2 985 мс`** |
| **Slow 4G + CPU 4×** | Повторный визит (из кэша + SW) | `fcpMs` **`136 мс`**, `dclMs` **`105 мс`**, `readyMs` **`648 мс`** |
| **Slow 4G + CPU 4×** | SPA-переходы (5 маршрутов) | **`75 мс`** среднее (`3–120 мс`: `Материалы→Идеи 75`, `Идеи→Изделия 113`, `Изделия→Заказы 3`, `Заказы→Профиль 120`, `Профиль→Материалы 64`) |
| **Масштаб 1 008 материалов** (`synchronous=FULL`) | API стр. 1 (`48 из 1008`) | **`78 мс`** |
| **Масштаб 1 008 материалов** | API поиск `q=Лён` (`101` совпадение) | **`55 мс`** |
| **Масштаб 1 008 материалов** | API `analytics?period=month` | **`42 мс`** |
| **Масштаб 1 008 материалов** | Телефон 390×844 под `CPU 4×` | `readyMs` **`789 мс`**, в DOM **`48`** карточек (`Показать ещё (48 из 1008)`), догрузка до `96` за **`301 мс`** |
| Сборка и кэш PWA | `index.js` / `vite build` / `precache` | **`3,62 kB`** (gzip `1,72 kB`) / **`2,56 с`** (0 предупреждений > 500 kB) / **`1 065,47 KiB`** (`11` файлов, **−36%** от исходных `1 670,85 KiB`) |
| E2E | Playwright (3 полных сценария) | **`16,6 с`** (**−34%** от `25,2 с` в Раунде 10) |

**Выполнено в Раунде 12**
- **Бэкенд:** `PRAGMA synchronous=FULL` в SQLite WAL (`backend/app/database/session.py`) — полная сохранность коммитов при отключении питания; `_chunked(..., 400)` и user-scan в `materials_extra_bulk` / `projects_extra_bulk` (`backend/app/api/routes.py`) — устраняет лимит `SQLITE_MAX_VARIABLE_NUMBER` и гигантский `IN (...)` на 1 000+ записях.
- **Фронтенд:** встроенный zero-JS MD3 HTML splash в `index.html` (`splashFcpMs 360 мс` на Slow 4G, `FCP 36 мс` на localhost); Workbox `globIgnores` вывел `i18n-en`, `color-utils`, `dynamicPalette` из SW precache (`1 191,63 → 1 065,47 KiB`) + `CacheFirst` для `/assets/`; `priority` фото без 120 мс fade (`SwatchImage.tsx`); `useInfiniteQuery` (`page_size=48`) + `contentVisibility: "auto"` + кнопка «Показать ещё (48 из 1008)» (`MaterialsPage.tsx`, `router.tsx`, `i18n-en.json`); компактная шапка изделия только на `xs` (`ProjectDetailPage.tsx`) — на `12-project-detail-mobile.png` видны обе первые карточки материалов целиком и одна строка заказа без обрезки (`Заказ: Айгерим Нурланова, 31 дек.`).
- **Стенд (`scripts/review-stand.mjs`):** добавлены CDP-бенчмарки `mobile4gBench` (Slow 4G + CPU 4×, `setBypassServiceWorker` для честного первого визита) и `scale1000Bench` (`--db`, 1 008 материалов). В `timedSpaClick` заменён `innerText` на `textContent` для корректной работы `MutationObserver` с `content-visibility: auto`.

**Честный анализ потолка `9,3 / 10` (почему не все 6 поставили `10`)**
1. **Физический предел стека на первом холодном визите (`coldReload 2 985 мс`):** `react-vendor` (`110,75 kB` gzip) + `mui-vendor` (`114,17 kB` gzip) + `app-pages` (`93,70 kB` gzip) ≈ **`315 kB`** gzip по проводу. На Slow 4G (`1,6 Мбит/с`, `150 мс RTT`, `CPU 4×`) сама физическая передача 322 КБ занимает `~1,6 с` + `RTT` + парсинг JS. Повторный визит (`648 мс`) и переходы (`3–120 мс`) уже воспринимаются как `10/10`. Пробить `< 2 с` на холодном Slow 4G возможно только при смене стека (отказ от React + MUI MD3) или SSR/стриминге.
2. **Непроверенные точки масштабирования:** `scale1000Bench` измерил список материалов (48 шт., `78 мс`) без замедления сети; карточка материала с сотнями движений и вкладка «История» на 1 000+ записях отдельно не нагружались (`denis-technologist`, `liza-designer`).
3. **Заметная мелочь из Раунда 12:** на мобильном `12-project-detail-mobile.png` в компактной строке `Заказ: Айгерим Нурланова, 31 дек.` пропало слово «срок» (`olga-craftswoman`, `liza-designer`).
4. **Примечание по ревью:** `aigul-atelier` один раз прочитала `manifest.json` через `cat` (код не меняла, все кадры открыла через `read_file`); `sergey-skeptic` отметил, что `synchronous=FULL` не отображается в `manifest.json` и настройках.

**Гейты**
- backend: `uv run pytest -v` → `34 passed, 3 warnings in 1.54s`; `uv run ruff check app tests` → `All checks passed!`
- frontend: `npm run typecheck` → exit 0; `npm test` → `3 test files, 10 passed`; `npm run build` → `built in 2.56s`, PWA `dist/sw.js` (`precache 11 entries, 1065.47 KiB`, 0 предупреждений > 500 kB); `grep -rn "·" frontend/src/` → `ZERO_DOTS`
- worker: `esbuild workers/api/src/index.ts --bundle=false --outfile=/dev/null` → exit 0 (`8ms`)
- e2e: `npx playwright test e2e/journeys.spec.ts` → `3 passed (16.6s)` (системный Chrome, чистая БД после `/api/v1/auth/bootstrap`)
- live stand: 17/17 кадров `scripts/review-stand.mjs --fixtures --db` (`round-12`).
