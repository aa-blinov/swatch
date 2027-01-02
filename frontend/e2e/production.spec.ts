import { expect, test, type Page } from "@playwright/test";

const USERNAME = process.env.SWATCH_USER || "owner";
const PASSWORD = process.env.SWATCH_PASSWORD || "secret-password";

async function dismissOnboarding(page: Page) {
  const guide = page.getByRole("dialog", { name: "Добро пожаловать в Лапку" });
  await guide
    .waitFor({ timeout: 3000 })
    .then(() => guide.getByRole("button", { name: "Пропустить" }).click(), () => {});
}

async function login(page: Page, username = USERNAME, password = PASSWORD) {
  await page.goto("/login");
  await page.getByLabel("Логин").fill(username);
  await page.getByLabel("Пароль", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Войти" }).click();
  await dismissOnboarding(page);
  await expect(page.getByRole("heading", { name: "Материалы" })).toBeVisible();
}

test.describe("продакшен-проверки: мультиаккаунт и офлайн-очередь", () => {
  test.use({ viewport: { width: 390, height: 844 }, locale: "ru-RU" });

  test("самостоятельная регистрация 2-го пользователя, изоляция данных и смена пароля", async ({ page }) => {
    const stamp = String(Date.now()).slice(-6);
    const secondUser = `tailor_${stamp}`;
    const secondEmail = `tailor_${stamp}@example.com`;
    const initialPass = "atelier-pass-1";
    const nextPass = "atelier-pass-2";

    await page.goto("/login");
    await page.getByRole("button", { name: "Регистрация" }).click();
    await page.getByLabel("Логин").fill(secondUser);
    await page.getByLabel("Email (необязательно)").fill(secondEmail);
    await page.getByLabel("Пароль", { exact: true }).fill(initialPass);
    await page.getByLabel("Повторите пароль").fill(initialPass);
    await page.getByRole("button", { name: "Создать аккаунт" }).click();
    await dismissOnboarding(page);
    await expect(page.getByRole("heading", { name: "Материалы" })).toBeVisible();

    // Изоляция данных: у нового пользователя нет материалов, изделий и заказов владельца
    const [mats, projs, ords] = await Promise.all([
      page.request.get("/api/v1/materials?page_size=50").then((r) => r.json()),
      page.request.get("/api/v1/projects?page_size=50").then((r) => r.json()),
      page.request.get("/api/v1/orders?page_size=50").then((r) => r.json()),
    ]);
    expect(mats.total).toBe(0);
    expect(projs.total).toBe(0);
    expect(ords.total).toBe(0);

    // Смена пароля через Профиль -> Настройки -> Безопасность и пароль
    await page.getByRole("button", { name: "Профиль" }).click();
    await page.getByRole("tab", { name: "Настройки" }).click();
    await page.getByRole("button", { name: "Безопасность и пароль" }).click();
    await page.getByLabel("Текущий пароль").fill(initialPass);
    await page.getByLabel("Новый пароль", { exact: true }).fill(nextPass);
    await page.getByLabel("Повторите новый пароль").fill(nextPass);
    await page.getByRole("button", { name: "Сменить пароль" }).click();
    await expect(page.getByText("Пароль обновлён")).toBeVisible();

    // Выход и вход с новым паролем
    await page.getByRole("button", { name: "Выйти" }).click();
    await login(page, secondUser, nextPass);
  });

  test("офлайн-очередь: ручная покупка без сети -> чип очереди -> автосинхронизация при онлайн", async ({ page, context }) => {
    const stamp = String(Date.now()).slice(-6);
    const itemName = `Офлайн-нить ${stamp}`;
    await login(page);

    await page.getByRole("button", { name: "Профиль" }).click();
    await page.getByRole("tab", { name: "Покупки" }).click();
    await expect(page.getByRole("heading", { name: "Свои покупки" })).toBeVisible();
    await page.getByRole("main").getByRole("button", { name: "Добавить" }).click();

    await context.setOffline(true);
    await page.getByLabel("Название").fill(itemName);
    await page.getByLabel("Кол-во").last().fill("2");
    await page.getByRole("button", { name: "В список" }).click();

    await expect(page.getByText("В очереди: 1")).toBeVisible();
    // Проверяем, что можно открыть шит очереди
    await page.getByText("В очереди: 1").click();
    const queueSheet = page.getByRole("dialog", { name: "Очередь синхронизации" });
    await expect(queueSheet).toBeVisible();
    await expect(queueSheet.getByText(new RegExp(itemName))).toBeVisible();
    await queueSheet.getByRole("button", { name: "Закрыть" }).last().click();

    await context.setOffline(false);
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
    await expect(page.getByText("В очереди: 1")).toBeHidden({ timeout: 10000 });

    await page.reload();
    await page.getByRole("button", { name: "Профиль" }).click();
    await page.getByRole("tab", { name: "Покупки" }).click();
    await expect(page.getByText(itemName)).toBeVisible();
  });
});
