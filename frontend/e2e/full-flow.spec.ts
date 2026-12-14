import { expect, test } from "@playwright/test";
import path from "node:path";

/**
 * Полный E2E-сценарий ТЗ §26:
 * логин → материал с фото → подборка → изделие из подборки → резерв →
 * таймер → ручное время → списание при завершении → проверка остатка
 * и себестоимости в UI. Имена уникальны по времени запуска.
 */
test.use({ viewport: { width: 390, height: 844 } });

test("полный сценарий пошива", async ({ page }) => {
  test.setTimeout(90_000);
  const stamp = String(Date.now()).slice(-6);
  const matName = `Лён E2E ${stamp}`;
  const collName = `Подборка E2E ${stamp}`;
  const username = process.env.SWATCH_USER || "owner";
  const password = process.env.SWATCH_PASSWORD || "secret-password";

  // 1. Логин
  await page.goto("/login");
  await page.getByLabel("Логин").fill(username);
  await page.getByLabel("Пароль", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Войти" }).click();
  // У нового пользователя при первом входе открывается гид: закрываем его
  const guide = page.getByRole("dialog", { name: "Начнём с основ" });
  await guide.waitFor({ timeout: 3000 }).then(() => guide.getByRole("button", { name: "Пропустить" }).click(), () => {});
  await expect(page.getByRole("heading", { name: "Материалы" })).toBeVisible();

  // Ставка для детерминированной стоимости труда
  const cookies = await page.context().cookies();
  const csrf = cookies.find((c) => c.name === "swatch_csrf")?.value;
  const settingsRes = await page.request.patch("/api/v1/settings", {
    headers: { "x-csrf-token": csrf || "" },
    data: { hourly_rate: "2500" },
  });
  expect(settingsRes.ok()).toBeTruthy();

  // Предыдущие запуски могли оставить активную сессию — завершаем её через API
  const activeRes = await page.request.get("/api/v1/work-sessions/active");
  const active = await activeRes.json().catch(() => null);
  if (active?.id) {
    await page.request.post(`/api/v1/work-sessions/${active.id}/complete`, {
      headers: { "x-csrf-token": csrf || "" },
    });
  }

  // 2. Материал с фотографией (быстрая форма)
  await page.getByRole("button", { name: "Добавить", exact: true }).first().click();
  const sheet = page.getByRole("dialog", { name: "Новый материал" });
  await sheet.locator('input[aria-label="Выбрать ткань из галереи"]').setInputFiles(
    path.join(process.cwd(), "e2e", "fixtures", "fabric.png"),
  );
  await sheet.getByPlaceholder("Например, лён шалфейный").fill(matName);
  await sheet.getByPlaceholder("2,5").fill("5");
  await sheet.getByLabel("Ширина ткани, см").fill("150");
  await sheet.getByPlaceholder("Необязательно, можно указать позже").fill("3500");
  await sheet.getByRole("button", { name: "Добавить в каталог" }).click();
  await expect(sheet).toBeHidden();

  // Материал появился в каталоге после поиска
  await page.getByPlaceholder("Поиск…").fill(matName);
  const card = page.getByRole("link", { name: new RegExp(matName) }).first();
  await expect(card).toBeVisible();
  await card.click();
  await expect(page.getByText("Фактически")).toBeVisible();
  const materialUrl = page.url();
  const materialId = materialUrl.split("/materials/")[1];
  expect(materialId).toBeTruthy();

  // 3. Подборка с материалом
  await page.getByRole("link", { name: "Идеи" }).click();
  await expect(page.getByRole("heading", { name: "Идеи" })).toBeVisible();
  await page.getByRole("button", { name: "Новая", exact: true }).click();
  const collSheet = page.getByRole("dialog", { name: "Новая идея" });
  await collSheet.getByPlaceholder("Летний гардероб").fill(collName);
  await collSheet.getByRole("button", { name: "Создать" }).click();
  await expect(collSheet).toBeHidden();
  await page.getByRole("link", { name: new RegExp(collName) }).click();
  await expect(page.getByRole("heading", { name: collName })).toBeVisible();

  await page.locator("main").getByRole("button", { name: "Добавить", exact: true }).click();
  const itemSheet = page.getByRole("dialog", { name: "Элемент идеи" });
  await itemSheet.getByRole("button", { name: new RegExp(matName) }).click();
  await expect(itemSheet).toBeHidden();
  await expect(page.getByText(matName).first()).toBeVisible();

  // 4. Изделие из подборки
  await page.getByRole("button", { name: "Создать изделие" }).click();
  await expect(page.getByRole("heading", { name: collName })).toBeVisible();
  await expect(page.getByText(/отложено 0/)).toBeVisible();

  // 5. Резервирование 2,2 м
  await page.getByRole("button", { name: "Зарезервировать" }).click();
  await page.getByLabel("Количество резерва").fill("2.2");
  await page.getByRole("button", { name: "Резерв", exact: true }).click();
  await expect(page.getByText(/отложено 2,2/)).toBeVisible();

  // 6. Таймер: старт → пауза в глобальной панели → завершение; + ручные 2 часа
  await page.getByRole("button", { name: "Начать работу" }).first().click();
  await expect(page.getByRole("button", { name: "Пауза" }).first()).toBeVisible();
  await page.waitForTimeout(1300);
  await page.getByRole("button", { name: "Завершить сессию" }).click();
  await expect(page.getByRole("button", { name: "Начать работу" }).first()).toBeVisible();

  await page.getByText("Добавить время вручную").click();
  await page.getByLabel("Часы вручную").fill("2");
  await page.getByLabel("Минуты вручную").fill("0");
  await page.getByRole("region", { name: "Таймер работы" })
    .getByRole("button", { name: "Добавить", exact: true }).click();
  await expect(page.getByText(/2 ч 0 мин/).first()).toBeVisible();

  // 7. Завершение изделия списанием 1,9 м
  await page.getByRole("button", { name: "Завершить изделие" }).click();
  const completeSheet = page.getByRole("dialog", { name: "Завершение изделия" });
  await completeSheet.getByLabel(new RegExp(`Фактический расход:`)).fill("1.9");
  await completeSheet.getByRole("button", { name: "Завершить и зафиксировать" }).click();
  await expect(completeSheet).toBeHidden();

  // 8. Проверка в UI: изделие завершено, себестоимость на месте
  await expect(page.getByText(/Завершено/).first()).toBeVisible();
  await expect(page.getByText(/6\s650/)).toBeVisible(); // материалы: 1,9 × 3500
  await expect(page.getByText(/11\s65\d,\d{2}/).first()).toBeVisible(); // материалы + труд ~2 ч × 2500

  // 9. Остаток материала в карточке: 5 − 1,9 = 3,1 м
  await page.goto(`/materials/${materialId}`);
  await expect(page.getByText("Фактически")).toBeVisible();
  await expect(page.getByText(/3,1\s*м/).first()).toBeVisible();
});
