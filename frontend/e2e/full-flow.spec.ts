import { expect, test } from "@playwright/test";
import path from "node:path";

/**
 * Полный E2E-сценарий (MUI MD3 PWA):
 * логин → материал с фото → идея → изделие из идеи → резерв →
 * таймер → ручное время → завершение со списанием → проверка остатка
 * и себестоимости в UI.
 */
test.use({ viewport: { width: 390, height: 844 }, locale: "ru-RU" });

test("полный сценарий пошива", async ({ page }) => {
  test.setTimeout(90_000);
  const stamp = String(Date.now()).slice(-6);
  const matName = `Лён E2E ${stamp}`;
  const collName = `Идея E2E ${stamp}`;
  const username = process.env.SWATCH_USER || "owner";
  const password = process.env.SWATCH_PASSWORD || "secret-password";

  await page.goto("/login");
  await page.getByLabel("Логин").fill(username);
  await page.getByLabel("Пароль", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Войти" }).click();
  const guide = page.getByRole("dialog", { name: "Добро пожаловать в Лапку" });
  await guide.waitFor({ timeout: 3000 }).then(() => guide.getByRole("button", { name: "Пропустить" }).click(), () => {});
  await expect(page.getByRole("heading", { name: "Материалы" })).toBeVisible();

  const cookies = await page.context().cookies();
  const csrf = cookies.find((c) => c.name === "swatch_csrf")?.value;
  const settingsRes = await page.request.patch("/api/v1/settings", {
    headers: { "x-csrf-token": csrf || "" },
    data: { hourly_rate: "2500" },
  });
  expect(settingsRes.ok()).toBeTruthy();

  const activeRes = await page.request.get("/api/v1/work-sessions/active");
  const active = await activeRes.json().catch(() => null);
  if (active?.id) {
    await page.request.post(`/api/v1/work-sessions/${active.id}/complete`, {
      headers: { "x-csrf-token": csrf || "" },
    });
  }

  // Материал с фотографией (SpeedDial -> Материал)
  await page.getByRole("button", { name: "Ткань", exact: true }).click();
  const sheet = page.getByRole("dialog", { name: "Новый материал" });
  await sheet.locator('input[type="file"]').nth(1).setInputFiles(
    path.join(process.cwd(), "e2e", "fixtures", "fabric.png"),
  );
  await sheet.getByLabel("Название").fill(matName);
  await sheet.getByLabel(/Количество/).fill("5");
  await sheet.getByLabel(/Ширина/).fill("150");
  await sheet.getByLabel(/Цена/).fill("3500");
  await sheet.getByRole("button", { name: "Добавить в каталог" }).click();
  await expect(sheet).toBeHidden();

  await page.getByPlaceholder("Поиск…").fill(matName);
  const card = page.getByRole("button", { name: new RegExp(matName) }).first();
  await expect(card).toBeVisible();
  await card.click();
  await expect(page.getByText("Всего", { exact: true })).toBeVisible();
  const materialId = page.url().split("/materials/")[1];
  expect(materialId).toBeTruthy();

  // Идея с материалом
  await page.getByRole("main").getByRole("button", { name: "Материалы" }).click();
  await page.getByRole("button", { name: "Идеи" }).click();
  await expect(page.getByRole("heading", { name: "Идеи" })).toBeVisible();
  await page.getByRole("button", { name: "Идея", exact: true }).click();
  const collSheet = page.getByRole("dialog", { name: "Новая идея" });
  await collSheet.getByLabel("Название").fill(collName);
  await collSheet.getByRole("button", { name: "Создать" }).click();
  await expect(collSheet).toBeHidden();
  await expect(page.getByRole("heading", { name: collName })).toBeVisible();

  await page.getByRole("button", { name: /Добавить элемент/ }).click();
  const itemSheet = page.getByRole("dialog", { name: "Элемент идеи" });
  await itemSheet.getByRole("button", { name: new RegExp(matName) }).click();
  await expect(itemSheet).toBeHidden();
  await expect(page.getByText(matName).first()).toBeVisible();

  // Изделие из идеи
  await page.getByRole("region", { name: "Действия" }).getByRole("button", { name: "Создать изделие" }).click();
  await expect(page.getByRole("heading", { name: collName })).toBeVisible();

  // План 2,2 м и отложить под изделие
  await page.getByRole("button", { name: "Указать план" }).click();
  const planSheet = page.getByRole("dialog", { name: "Плановый расход" });
  await planSheet.getByLabel(/Количество/).fill("2,2");
  await planSheet.getByRole("button", { name: "Сохранить" }).click();
  await page.getByRole("button", { name: "Отложить 2,2 м" }).click();
  const resSheet = page.getByRole("dialog", { name: "Отложить" });
  await resSheet.getByLabel(/Количество/).fill("2.2");
  await resSheet.getByRole("button", { name: "Сохранить" }).click();
  await expect(page.getByText(/Отложено 2,2/)).toBeVisible();

  // Таймер + ручные 2 часа
  await page.getByRole("button", { name: "Запустить таймер" }).first().click();
  await page.waitForTimeout(1300);
  await page.getByRole("button", { name: "Завершить сессию" }).click();

  await page.getByRole("tab", { name: "Время" }).click();
  await page.getByRole("button", { name: "Записать вручную" }).click();
  const timeSheet = page.getByRole("dialog");
  await timeSheet.getByRole("button", { name: "+2 ч" }).click();
  await timeSheet.getByRole("button", { name: /Добавить|Сохранить|Записать/ }).last().click();
  await expect(page.getByText(/2 ч/).first()).toBeVisible();

  // Завершение изделия списанием 1,9 м
  await page.getByRole("button", { name: "Завершить изделие" }).click();
  const completeSheet = page.getByRole("dialog", { name: "Завершение изделия" });
  await completeSheet.getByLabel(new RegExp(matName)).fill("1.9");
  await completeSheet.getByRole("button", { name: "Завершить и зафиксировать" }).click();
  await expect(completeSheet).toBeHidden();

  await expect(page.getByText(/Завершено/).first()).toBeVisible();
  await page.getByRole("tab", { name: "Себестоимость" }).click();
  await expect(page.getByText(/материалы 7\s700/)).toBeVisible();
  // Факт: 1,9 м × 3500 = 6650 плюс 2 ч работы и пара секунд таймера
  await expect(page.getByRole("heading", { name: /^11\s65\d/ })).toBeVisible();

  // Остаток материала: 5 − 1,9 = 3,1 м
  await page.goto(`/materials/${materialId}`);
  await expect(page.getByText("Всего", { exact: true })).toBeVisible();
  await expect(page.getByText(/3,1\s*м/).first()).toBeVisible();
});
