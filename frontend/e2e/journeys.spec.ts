import { expect, test, type Page } from "@playwright/test";

const USERNAME = process.env.SWATCH_USER || "owner";
const PASSWORD = process.env.SWATCH_PASSWORD || "secret-password";

async function login(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Логин").fill(USERNAME);
  await page.getByLabel("Пароль", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Войти" }).click();
  const guide = page.getByRole("dialog", { name: "Добро пожаловать в Лапку" });
  await guide.waitFor({ timeout: 3000 }).then(() => guide.getByRole("button", { name: "Пропустить" }).click(), () => {});
  await expect(page.getByRole("heading", { name: "Материалы" })).toBeVisible();
  const cookies = await page.context().cookies();
  return cookies.find((c) => c.name === "swatch_csrf")?.value || "";
}

async function clearActiveTimer(page: Page, csrf: string) {
  const activeRes = await page.request.get("/api/v1/work-sessions/active");
  const active = await activeRes.json().catch(() => null);
  if (active?.id) {
    await page.request.post(`/api/v1/work-sessions/${active.id}/complete`, {
      headers: { "x-csrf-token": csrf },
    });
  }
}

test.describe("пользовательские пути ЦА (A + B) — MD3 PWA", () => {
  test.use({ viewport: { width: 390, height: 844 }, locale: "ru-RU" });

  test("заказ клиента: навигация -> сортировка по сроку -> изделие -> доплата -> подтверждение оплаты -> аналитика", async ({ page }) => {
    const stamp = String(Date.now()).slice(-6);
    const clientEarly = `КлиентРанний ${stamp}`;
    const clientLate = `КлиентПоздний ${stamp}`;
    const csrf = await login(page);

    const lateDate = new Date(Date.now() + 20 * 86400_000).toISOString();
    const soonDate = new Date(Date.now() + 2 * 86400_000).toISOString().slice(0, 10);
    await page.request.post("/api/v1/orders", {
      headers: { "x-csrf-token": csrf },
      data: { client_name: clientLate, status: "confirmed", deadline: lateDate, total_price: "10000", prepayment: "0" },
    });

    await page.getByRole("button", { name: "Изделия" }).click();
    await page.getByRole("button", { name: "Заказы" }).first().click();
    await page.getByRole("button", { name: "Заказ", exact: true }).click();
    const sheet = page.getByRole("dialog", { name: "Новый заказ" });
    await expect(sheet).toBeVisible();
    await sheet.getByLabel(/Клиент/).fill(clientEarly);
    await sheet.getByLabel("Телефон или мессенджер").fill("+7 701 555-12-34");
    await sheet.getByLabel("Что шьём").fill(`Жакет льняной ${stamp}`);
    await sheet.getByLabel("Срок").fill(soonDate);
    await sheet.getByLabel(/Цена заказа/).fill("30000");
    await sheet.getByLabel(/Предоплата|Оплачено/).fill("10000");
    await sheet.getByRole("button", { name: "Наличные" }).click();
    await sheet.getByRole("button", { name: "Создать заказ" }).click();
    await expect(sheet).toBeHidden();

    const card = page.locator(".MuiCard-root", { hasText: clientEarly });
    await expect(card.getByRole("link", { name: "Написать в WhatsApp" })).toHaveAttribute("href", /wa\.me\/77015551234/);
    await expect(card.getByText(/Скоро срок/)).toBeVisible();

    // По умолчанию сортировка «По сроку»: ранний должен идти раньше позднего
    const allClients = await page.locator(".MuiCard-root h4").allTextContents();
    expect(allClients.indexOf(clientEarly)).toBeLessThan(allClients.indexOf(clientLate));

    // Создать изделие из заказа
    await card.getByRole("button", { name: "Привязать изделие" }).click();
    const projSheet = page.getByRole("dialog", { name: "Новое изделие для заказа" });
    await expect(projSheet).toBeVisible();
    const createNew = projSheet.getByRole("button", { name: "Создать новое" });
    if (await createNew.isVisible()) await createNew.click();
    await projSheet.getByLabel("Размер").fill("44");
    await projSheet.getByRole("button", { name: "Создать и открыть" }).click();
    await expect(projSheet).toBeHidden();

    const orderBanner = page.getByRole("button", { name: new RegExp(`Заказ: ${clientEarly}`) });
    await expect(orderBanner).toBeVisible();
    await orderBanner.click();

    // Частичная доплата и подтверждение полной оплаты
    const cardAgain = page.locator(".MuiCard-root", { hasText: clientEarly });
    await cardAgain.getByRole("button", { name: "Оплата" }).click();
    const money = page.getByRole("dialog");
    await money.getByRole("button", { name: "Наличные" }).click();
    await money.getByLabel(/Сумма/).fill("5000");
    await money.getByRole("button", { name: "Записать", exact: true }).click();
    await expect(cardAgain.getByText(/15\s000/)).toBeVisible();

    if (!(await money.isVisible())) await cardAgain.getByRole("button", { name: "Оплата" }).click();
    await money.getByRole("button", { name: "Закрыть долг" }).click();
    const confirmPay = page.getByRole("alertdialog", { name: "Отметить оплату" });
    await expect(confirmPay).toBeVisible();
    await confirmPay.getByRole("button", { name: "Отметить оплату" }).click();
    await expect(confirmPay).toBeHidden();

    // Сводка «Заказы клиентов» в Профиль -> Итоги (по умолчанию «Месяц»)
    await page.getByRole("button", { name: "Профиль" }).click();
    await expect(page.getByText(/активн(ый заказ|ых заказа|ых заказов)/i)).toBeVisible();
    await expect(page.getByText("Ожидают оплаты")).toBeVisible();
  });

  test("материалы: автоединица фурнитуры, разделение отреза, редактирование, идея и изделие", async ({ page }) => {
    const stamp = String(Date.now()).slice(-6);
    const fabricName = `Вискоза E2E ${stamp}`;
    const ideaName = `Идея вискоза ${stamp}`;
    const locName = `Шкаф E2E ${stamp}`;
    const csrf = await login(page);

    await page.request.post("/api/v1/storage-locations", {
      headers: { "x-csrf-token": csrf },
      data: { name: locName },
    });

    await page.getByRole("button", { name: "Ткань", exact: true }).click();
    const sheet = page.getByRole("dialog", { name: "Новый материал" });
    await sheet.getByRole("button", { name: "Фурнитура", exact: true }).click();
    await expect(sheet.getByLabel("Единица")).toContainText("шт.");

    await sheet.getByRole("button", { name: "Ткань", exact: true }).click();
    await expect(sheet.getByLabel("Единица")).toContainText("м");
    await sheet.getByLabel("Название").fill(fabricName);
    await sheet.getByLabel(/Количество/).fill("3");
    await sheet.getByLabel(/Ширина/).fill("150");
    await sheet.getByLabel(/Цена/).fill("2500");
    await sheet.getByRole("button", { name: "Добавить в каталог" }).click();
    await expect(sheet).toBeHidden();

    await page.getByPlaceholder("Поиск…").fill(fabricName);
    await page.getByRole("button", { name: new RegExp(fabricName) }).first().click();
    await expect(page.getByText("Всего")).toBeVisible();

    // Вкладка «Покупки и отрезы»: разделение отреза
    await page.getByRole("tab", { name: "Покупки и отрезы" }).click();
    await page.getByRole("button", { name: "Разделить отрез" }).click();
    await page.getByLabel("Новая часть, м").fill("1,2");
    await page.getByRole("button", { name: "Готово" }).click();
    await expect(page.getByText(/1,2\s*м\s*×\s*150\s*см/)).toBeVisible();
    await expect(page.getByText(/1,8\s*м\s*×\s*150\s*см/)).toBeVisible();

    // View-first -> «Редактировать»
    await page.getByRole("button", { name: /Изменить/ }).first().click();
    const editSheet = page.getByRole("dialog", { name: "Изменить карточку" });
    await editSheet.getByLabel("Место хранения").click();
    await page.getByRole("option", { name: locName }).click();
    await editSheet.getByLabel("Поставщик").fill("Текстиль Дом");
    await editSheet.getByLabel("Ссылка на товар").fill("https://example.com/fabric");
    await editSheet.getByRole("button", { name: "Сохранить" }).click();
    await expect(editSheet).toBeHidden();
    await page.reload();
    await expect(page.getByText(locName)).toBeVisible();

    // «В идею»
    await page.getByRole("button", { name: "В идею" }).click();
    const ideaSheet = page.getByRole("dialog", { name: "Добавить в идею" });
    await ideaSheet.getByLabel("Новая идея").fill(ideaName);
    await ideaSheet.getByRole("button", { name: "Создать" }).click();
    await expect(ideaSheet).toBeHidden();

    // Создать изделие из материала
    await page.getByRole("button", { name: "Создать изделие" }).click();
    const newProjSheet = page.getByRole("dialog", { name: "Новое изделие" });
    await expect(newProjSheet.getByText(new RegExp(fabricName))).toBeVisible();
    await newProjSheet.getByLabel("Название").fill(`Блуза из вискозы ${stamp}`);
    await newProjSheet.getByLabel(/Плановое количество/).fill("2");
    await newProjSheet.getByRole("button", { name: "Создать" }).click();
    await expect(page.getByText(fabricName).first()).toBeVisible();
    await expect(page.getByText(/План 2\s*м/)).toBeVisible();
  });

  test("таймер: старт, переключение в 1 клик и десктопная кнопка таймера", async ({ page }) => {
    const stamp = String(Date.now()).slice(-6);
    const csrf = await login(page);
    await clearActiveTimer(page, csrf);

    const p1 = await (await page.request.post("/api/v1/projects", {
      headers: { "x-csrf-token": csrf },
      data: { name: `Таймер А ${stamp}`, project_type: "Платье" },
    })).json();
    const p2 = await (await page.request.post("/api/v1/projects", {
      headers: { "x-csrf-token": csrf },
      data: { name: `Таймер Б ${stamp}`, project_type: "Юбка" },
    })).json();

    await page.goto(`/projects/${p1.id}`);
    await page.getByRole("main").getByRole("button", { name: "Запустить таймер" }).click();
    await expect(page.getByRole("button", { name: "Завершить сессию" })).toBeVisible();

    await page.goto(`/projects/${p2.id}`);
    await page.getByRole("main").getByRole("button", { name: "Переключить таймер" }).click();
    await expect(page.getByRole("button", { name: "Переключить таймер" })).toBeHidden();
    await expect(page.getByRole("status", { name: "Активная сессия таймера" })).toBeHidden();
    // На других экранах плашка показывает именно второе изделие
    await page.goto("/");
    await expect(page.getByRole("status", { name: "Активная сессия таймера" })).toContainText(p2.name);

    await clearActiveTimer(page, csrf);

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/");
    await expect(page.getByRole("button", { name: /Таймер/i })).toBeVisible();
  });
});
