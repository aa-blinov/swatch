import { expect, test, type Page } from "@playwright/test";

const USERNAME = process.env.SWATCH_USER || "owner";
const PASSWORD = process.env.SWATCH_PASSWORD || "secret-password";

async function login(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Логин").fill(USERNAME);
  await page.getByLabel("Пароль", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Войти" }).click();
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

test.describe("пользовательские пути ЦА (A + B)", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("заказ клиента: FAB -> сортировка по сроку -> изделие -> двусторонняя связь -> доплата -> аналитика", async ({ page }) => {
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

    // FAB -> Заказ
    await page.getByRole("button", { name: "Добавить", exact: true }).last().click();
    await page.getByRole("menuitem", { name: "Заказ" }).click();
    const sheet = page.getByRole("dialog", { name: "Новый заказ" });
    await expect(sheet).toBeVisible();
    await sheet.getByPlaceholder("Клиент").fill(clientEarly);
    await sheet.getByLabel("Телефон или мессенджер").fill("+7 701 555-12-34");
    await sheet.getByLabel("Что шьём").fill(`Жакет льняной ${stamp}`);
    await sheet.getByLabel("Срок").fill(soonDate);
    await sheet.getByLabel("Цена заказа, ₸").fill("30000");
    await sheet.getByLabel("Предоплата, ₸").fill("10000");
    await sheet.getByRole("button", { name: "Создать заказ" }).click();
    await expect(sheet).toBeHidden();

    // Кликабельный телефон и бейдж «Скоро срок»
    const card = page.locator("article", { hasText: clientEarly });
    await expect(card.getByRole("link", { name: "+7 701 555-12-34" })).toHaveAttribute("href", "tel:+77015551234");
    await expect(card.getByText("Скоро срок")).toBeVisible();

    // Сортировка по сроку: ранний должен идти раньше позднего
    await page.getByRole("button", { name: /Фильтры/ }).click();
    const filterSheet = page.getByRole("dialog", { name: "Фильтры" });
    await filterSheet.getByRole("button", { name: "По сроку" }).click();
    await filterSheet.getByRole("button", { name: "Показать" }).click();
    await expect(filterSheet).toBeHidden();
    const allClients = await page.locator("article h3").allTextContents();
    expect(allClients.indexOf(clientEarly)).toBeLessThan(allClients.indexOf(clientLate));

    // Создать изделие из заказа через модальное окно
    await card.getByRole("button", { name: "Создать изделие" }).click();
    const projSheet = page.getByRole("dialog", { name: "Новое изделие для заказа" });
    await expect(projSheet).toBeVisible();
    await projSheet.getByLabel("Размер").fill("44");
    await projSheet.getByRole("button", { name: "Создать и открыть" }).click();
    await expect(projSheet).toBeHidden();

    // Двусторонняя связь: плашка заказа в карточке изделия
    const orderLink = page.getByRole("link", { name: new RegExp(`Заказ: ${clientEarly}`) });
    await expect(orderLink).toBeVisible();
    await orderLink.click();

    // Частичная доплата
    const cardAgain = page.locator("article", { hasText: clientEarly });
    await expect(cardAgain).toBeVisible();
    await cardAgain.getByRole("button", { name: "Внести доплату" }).click();
    await cardAgain.getByLabel("Сумма доплаты").fill("5000");
    await cardAgain.getByRole("button", { name: "Записать" }).click();
    await expect(cardAgain.getByRole("button", { name: /Клиент доплатил остаток: 15\s000/ })).toBeVisible();

    // Сводка «Заказы клиентов» в Профиль -> Итоги
    await page.getByRole("link", { name: "Профиль" }).click();
    await expect(page.getByRole("heading", { name: "Заказы клиентов" })).toBeVisible();
    await expect(page.getByText("Активных заказов")).toBeVisible();
    await expect(page.getByText("Ожидают оплаты")).toBeVisible();
  });

  test("материалы: автоединица фурнитуры, разделение отреза в см, хранение/поставщик/ссылка, идея и создание изделия", async ({ page }) => {
    const stamp = String(Date.now()).slice(-6);
    const fabricName = `Вискоза E2E ${stamp}`;
    const ideaName = `Идея вискоза ${stamp}`;
    const locName = `Шкаф E2E ${stamp}`;
    const csrf = await login(page);

    await page.request.post("/api/v1/storage-locations", {
      headers: { "x-csrf-token": csrf },
      data: { name: locName },
    });

    // Быстрая форма: переключение на Фурнитуру авто-ставит «шт.»
    await page.getByRole("button", { name: "Добавить", exact: true }).first().click();
    const sheet = page.getByRole("dialog", { name: "Новый материал" });
    await sheet.getByRole("button", { name: "Фурнитура", exact: true }).click();
    await expect(sheet.getByLabel("Единица измерения")).toContainText("шт.");

    // Возврат на Ткань -> «м» и добавление ткани с отрезом 3 м
    await sheet.getByRole("button", { name: "Ткань", exact: true }).click();
    await expect(sheet.getByLabel("Единица измерения")).toContainText("м");
    await sheet.getByPlaceholder("Например, лён шалфейный").fill(fabricName);
    await sheet.getByPlaceholder("2,5").fill("3");
    await sheet.getByLabel("Ширина ткани, см").fill("150");
    await sheet.getByPlaceholder("Необязательно, можно указать позже").fill("2500");
    await sheet.getByRole("button", { name: "Добавить в каталог" }).click();
    await expect(sheet).toBeHidden();

    await page.getByPlaceholder("Поиск…").fill(fabricName);
    await page.getByRole("link", { name: new RegExp(fabricName) }).first().click();
    await expect(page.getByText("Фактически")).toBeVisible();

    // Разделение отреза в сантиметрах (120 см -> 1.20 м и 1.80 м)
    await page.getByRole("button", { name: "Разделить" }).click();
    await page.getByPlaceholder("Новая часть, см").fill("120");
    await page.getByRole("button", { name: "Готово" }).click();
    await expect(page.getByText(/1\.20\s*м/)).toBeVisible();
    await expect(page.getByText(/1\.80\s*м/)).toBeVisible();

    // Место хранения, поставщик и ссылка на товар сохраняются
    await page.getByLabel("Место хранения").click();
    await page.getByRole("option", { name: locName }).click();
    await page.getByText(/Подробнее: производитель/).click();
    await page.getByLabel("Поставщик").fill("Текстиль Дом");
    await page.getByLabel("Ссылка на товар").fill("https://example.com/fabric");
    await expect(page.getByRole("link", { name: "Открыть ссылку на товар" })).toBeVisible();
    await page.getByRole("button", { name: "Сохранить", exact: true }).click();
    await expect(page.getByText("Материал сохранён")).toBeVisible();
    await page.reload();
    await expect(page.getByLabel("Место хранения")).toContainText(locName);
    await page.getByText(/Подробнее: производитель/).click();
    await expect(page.getByLabel("Поставщик")).toHaveValue("Текстиль Дом");
    await expect(page.getByLabel("Ссылка на товар")).toHaveValue("https://example.com/fabric");

    // «В идею» с созданием новой идеи
    await page.getByRole("button", { name: "В идею" }).click();
    const ideaSheet = page.getByRole("dialog", { name: "Добавить в идею" });
    await ideaSheet.getByLabel("Название новой идеи").fill(ideaName);
    await ideaSheet.getByRole("button", { name: "Создать" }).click();
    await expect(ideaSheet).toBeHidden();

    await page.getByRole("link", { name: "Идеи" }).click();
    await page.getByRole("link", { name: new RegExp(ideaName) }).click();
    await expect(page.getByText("Материал", { exact: true }).first()).toBeVisible();

    // Поиск в пикере идеи
    await page.locator("main").getByRole("button", { name: "Добавить", exact: true }).click();
    const picker = page.getByRole("dialog", { name: "Элемент идеи" });
    await picker.getByLabel("Поиск материала…").fill(fabricName);
    await expect(picker.getByRole("button", { name: new RegExp(fabricName) })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(picker).toBeHidden();

    // Из карточки материала «Создать изделие» с предвыбранным материалом
    await page.getByRole("link", { name: new RegExp(fabricName) }).first().click();
    await page.getByRole("button", { name: "Создать изделие" }).click();
    const newProjSheet = page.getByRole("dialog", { name: "Новое изделие" });
    await expect(newProjSheet.getByText(new RegExp(`Ткань: ${fabricName}`))).toBeVisible();
    await newProjSheet.getByPlaceholder("Например, льняное платье").fill(`Блуза из вискозы ${stamp}`);
    await newProjSheet.getByPlaceholder("2,2").fill("2");
    await newProjSheet.getByRole("button", { name: "Создать" }).click();
    await expect(page.getByText(fabricName).first()).toBeVisible();
    await expect(page.getByText(/План 2\s*м/)).toBeVisible();
  });

  test("пикер 0-остатка -> inline план -> список покупок в 1 тап -> покупка не-тканевого дефицита", async ({ page }) => {
    const stamp = String(Date.now()).slice(-6);
    const accName = `Молния ноль ${stamp}`;
    const projName = `Юбка дефицит ${stamp}`;
    const csrf = await login(page);

    await page.request.post("/api/v1/materials/quick", {
      headers: { "x-csrf-token": csrf },
      data: { name: accName, material_type: "accessory", qty: "0", unit: "pcs", unit_cost: "300" },
    });
    const proj = await (await page.request.post("/api/v1/projects", {
      headers: { "x-csrf-token": csrf },
      data: { name: projName, project_type: "Юбка" },
    })).json();

    await page.goto(`/projects/${proj.id}`);
    await page.getByRole("button", { name: "Добавить материал" }).click();
    const picker = page.getByRole("dialog", { name: "Добавить материал" });
    await picker.getByLabel("Поиск материала…").fill(accName);
    const itemBtn = picker.getByRole("button", { name: new RegExp(accName) });
    await expect(itemBtn.getByText("нет в наличии")).toBeVisible();
    await itemBtn.click();

    await expect(picker.getByText(/Нет свободного остатка/)).toBeVisible();
    await expect(picker.getByLabel("Зарезервировать под это изделие")).toBeDisabled();
    await picker.getByPlaceholder("Например, 2,2").fill("4");
    await picker.getByRole("button", { name: "Добавить", exact: true }).click();
    await page.keyboard.press("Escape");
    await expect(picker).toBeHidden();

    // Inline редактирование плана
    await page.getByRole("button", { name: "План", exact: true }).click();
    await page.getByLabel("Плановый расход").fill("6");
    await page.getByRole("button", { name: "Сохранить", exact: true }).click();
    await expect(page.getByText(/План 6\s*шт\./)).toBeVisible();

    // Кнопка «Список покупок» в 1 тап из каталога
    await page.goto("/");
    await page.getByRole("link", { name: "Список покупок" }).click();
    await expect(page.getByRole("heading", { name: "Не хватает для изделий" })).toBeVisible();
    const deficitRow = page.locator("li", { hasText: accName });
    await expect(deficitRow).toBeVisible();
    await expect(deficitRow.getByLabel("Ширина ткани, сантиметры")).toHaveCount(0);
    await deficitRow.getByLabel("Цена покупки за единицу").fill("350");
    await deficitRow.getByRole("button", { name: "Купил(а)" }).click();
    await expect(deficitRow).toBeHidden();
  });

  test("таймер: старт в шапке, переключение в 1 клик, завершённое изделие и десктопная кнопка таймера", async ({ page }) => {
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
    await page.getByRole("button", { name: "Начать работу" }).first().click();
    await expect(page.getByRole("status", { name: "Активная сессия таймера" })).toContainText(p1.name);

    // Переключение таймера в 1 клик на второе изделие
    await page.goto(`/projects/${p2.id}`);
    await page.getByRole("button", { name: "Переключить таймер" }).first().click();
    await expect(page.getByRole("status", { name: "Активная сессия таймера" })).toContainText(p2.name);

    await clearActiveTimer(page, csrf);

    // Завершённое изделие: есть «Повторить изделие» и меню действий
    await page.goto(`/projects/${p2.id}`);
    await page.getByRole("button", { name: "Завершить изделие" }).click();
    const completeSheet = page.getByRole("dialog", { name: "Завершение изделия" });
    await completeSheet.getByRole("button", { name: "Завершить и зафиксировать" }).click();
    await expect(completeSheet).toBeHidden();
    await expect(page.getByRole("button", { name: "Повторить изделие" })).toBeVisible();
    await page.getByRole("button", { name: "Действия с изделием" }).click();
    const actionsSheet = page.getByRole("dialog", { name: "Действия с изделием" });
    await expect(actionsSheet.getByRole("button", { name: "Архивировать" })).toBeVisible();
    await expect(actionsSheet.getByRole("button", { name: "Отменить проект" })).toHaveCount(0);

    // Десктопная верхняя навигация показывает кнопку таймера
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/");
    await expect(page.getByRole("navigation", { name: "Основная" }).getByRole("button", { name: /таймер/i })).toBeVisible();
  });
});
