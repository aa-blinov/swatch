import { expect, test } from "@playwright/test";

const USERNAME = process.env.SWATCH_USER || "owner";
const PASSWORD = process.env.SWATCH_PASSWORD || "secret-password";

test.beforeEach(async ({ page }) => {
  await page.goto("/login");
  await page.getByLabel("Логин").fill(USERNAME);
  await page.getByLabel("Пароль", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Войти" }).click();
  const guide = page.getByRole("dialog", { name: "Добро пожаловать в Лапку" });
  await guide.waitFor({ timeout: 3000 }).then(() => guide.getByRole("button", { name: "Пропустить" }).click(), () => {});
  await expect(page.getByRole("heading", { name: "Материалы" })).toBeVisible();
});

test("каталог материалов открывается, горизонтального скролла нет", async ({ page }) => {
  await expect(page.getByRole("button", { name: "Ткань", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Профиль" })).toBeVisible();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth,
  );
  expect(overflow).toBe(false);
});

test("раздел изделий открывается", async ({ page }) => {
  await page.getByRole("button", { name: "Изделия" }).click();
  await expect(page.getByRole("button", { name: "Изделия" }).first()).toBeVisible();
  await expect(page.getByPlaceholder("Поиск изделий…")).toBeVisible();
});

test("профиль и статистика открываются", async ({ page }) => {
  await page.getByRole("button", { name: "Профиль" }).click();
  await expect(page.getByRole("heading", { name: "Профиль" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Главное" })).toBeVisible();
  await page.getByRole("button", { name: "Подробнее" }).click();
  await expect(page.getByText("Стоимость запасов")).toBeVisible();
});
