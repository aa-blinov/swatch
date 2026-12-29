# Архитектура PWA и подготовка к Capacitor (Android / iOS)

Фронтенд Swatch построен так, чтобы **одна кодовая база** работала одновременно как:
1. **Веб-PWA** (Docker + nginx, Cloudflare Workers + Assets, офлайн-таймер через IndexedDB / Dexie).
2. **Нативная оболочка Android / iOS через Capacitor** без переписывания экранов.

## 1. Структура слоя платформы

- Конфиг Capacitor: [`frontend/capacitor.config.ts`](../frontend/capacitor.config.ts) (`webDir: "dist"`, `androidScheme: "https"`).
- Платформенный адаптер: [`frontend/src/platform/index.ts`](../frontend/src/platform/index.ts):
  - `isNative()` — определяет нативную среду через `Capacitor.isNativePlatform()`.
  - `apiBaseUrl()` — возвращает `import.meta.env.VITE_API_BASE_URL || ""` (в вебе используется same-origin `/api/...`; в нативном приложении можно указать HTTPS-адрес своего бэкенда).
  - `haptic(style)` — лёгкий виброотклик (web fallback через `navigator.vibrate`, нативно подключается `@capacitor/haptics`).
  - `downloadBlob(blob, filename)` — безопасное скачивание CSV/ZIP-файлов в браузере (нативно заменяется на `@capacitor/filesystem` + `@capacitor/share`).
  - `openExternal(url)` — открытие ссылок в новой вкладке / внешнем браузере.

## 2. Как собрать PWA (web)

```bash
cd frontend
npm ci
npm run build   # формирует frontend/dist с manifest и service worker (vite-plugin-pwa)
```

Сборка `frontend/dist` используется напрямую в:
- [`frontend/Dockerfile`](../frontend/Dockerfile) (nginx проксирует `/api/` на FastAPI);
- [`workers/api/wrangler.toml`](../workers/api/wrangler.toml) (Cloudflare Workers Assets).

## 3. Как упаковать в Android / iOS (Capacitor)

```bash
cd frontend
npm install @capacitor/cli @capacitor/android @capacitor/ios
# Опциональные нативные плагины:
# npm install @capacitor/app @capacitor/camera @capacitor/haptics @capacitor/network @capacitor/status-bar

# Для нативной сборки укажите адрес HTTPS API:
VITE_API_BASE_URL=https://swatch.example.com npm run build

npx cap add android
npx cap add ios
npx cap sync
npx cap open android   # Android Studio
npx cap open ios       # Xcode (macOS)
```

## 4. Что важно учесть при переходе на нативный API

1. **Авторизация:** в вебе используются HttpOnly `SameSite=Lax` cookie + CSRF на одном origin. При подключении отдельного домена из WebView (`capacitor://localhost` / `https://localhost`) включите CORS на бэкенде (`CORS_ORIGINS`) и настройте cookie `SameSite=None; Secure` (или токен-заголовок в `platform/index.ts`).
2. **Офлайн-очередь:** очередь таймера работает в IndexedDB (Dexie), поэтому одинаково стабильна в PWA и WebView.
3. **Камера и файлы:** все `<input type="file" accept="image/*">` уже работают на Android/iOS WebView; при необходимости можно заменить вызов на `@capacitor/camera` внутри `src/platform/index.ts`, не трогая экраны.
