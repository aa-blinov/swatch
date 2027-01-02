import { defineConfig } from "@playwright/test";

/**
 * E2E против запущенного стека (docker compose на :8080 или :8443 по HTTPS).
 * Учётные данные локального тестового стека переопределяются через env.
 */
export default defineConfig({
  testDir: "./e2e",
  timeout: 30000,
  use: {
    baseURL: process.env.PLAYWRIGHT_BASE_URL || "http://localhost:8080",
    viewport: { width: 375, height: 812 },
    locale: "ru-RU",
    // PLAYWRIGHT_BROWSER=webkit гоняет те же сценарии на движке Safari
    browserName: (process.env.PLAYWRIGHT_BROWSER as "chromium" | "webkit" | undefined) || "chromium",
    launchOptions: process.env.PLAYWRIGHT_EXECUTABLE_PATH
      ? { executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH }
      : undefined,
  },
  projects: [{ name: "mobile" }],
});
