import { expect, test, type Page } from "@playwright/test";
const A = "/api/v1";
test.use({ viewport: { width: 390, height: 844 }, locale: "ru-RU" });
test.setTimeout(60000);
async function reg(page: Page) {
  const u = "u" + Math.random().toString(36).slice(2, 10);
  await page.goto("/login");
  const r = await page.request.post(A + "/auth/register", { data: { username: u, password: "secret-password" } });
  expect(r.ok()).toBeTruthy();
  await call(page, "PATCH", "/settings", { onboarding_done: true });
  return u;
}
async function call(page: Page, method: string, path: string, data?: unknown) {
  const csrf = (await page.context().cookies()).find((c) => c.name === "swatch_csrf")?.value || "";
  const r = await page.request.fetch(A + path, { method, data, headers: { "x-csrf-token": csrf } });
  const t = await r.text();
  if (!r.ok()) throw new Error(method + path + r.status() + t);
  return t ? JSON.parse(t) : null;
}
const sw = async (page: Page) => {
  await page.goto("/");
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
};

test("две офлайн-сессии доходят обе", async ({ page, context }) => {
  await reg(page);
  const p = await call(page, "POST", "/projects", { name: "Платье" });
  await sw(page);
  await page.goto("/projects/" + p.id);
  const start = page.getByRole("button", { name: "Запустить таймер" });
  await start.waitFor();
  await context.setOffline(true);
  for (let i = 0; i < 2; i++) {
    await start.click();
    await page.waitForTimeout(2200);
    await page.getByRole("button", { name: "Завершить сессию" }).click();
    await start.waitFor();
  }
  await context.setOffline(false);
  // Старт второй сессии доходит раньше её завершения, поэтому ждём итог, а не число записей
  await expect
    .poll(async () => (await call(page, "GET", "/projects/" + p.id)).sessions.map((x: any) => `${x.status} ${x.duration_seconds >= 2 || x.duration_seconds}`), { timeout: 20000 })
    .toEqual(["completed true", "completed true"]);
});

test("двойное нажатие на старт даёт один таймер без ошибки", async ({ page }) => {
  await reg(page);
  const p = await call(page, "POST", "/projects", { name: "Юбка" });
  await page.goto("/projects/" + p.id);
  await page.getByRole("button", { name: "Запустить таймер" }).dblclick({ delay: 5 });
  await page.waitForTimeout(1500);
  const det = await call(page, "GET", "/projects/" + p.id);
  expect(det.sessions.length).toBe(1);
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("чужая очередь не уходит в другую мастерскую и не теряется", async ({ page, context }) => {
  const a = await reg(page);
  await sw(page);
  await page.goto("/profile?tab=shopping");
  await page.getByText("Добавить вручную").or(page.getByRole("button", { name: /вручную|Добавить/ })).first().click();
  await context.setOffline(true);
  await page.getByLabel("Название").first().fill("Нитки А");
  await page.getByRole("button", { name: "В список" }).click();
  await page.waitForTimeout(800);
  await page.evaluate(() => { document.cookie = "swatch_csrf=; path=/; max-age=0"; });
  // Вошли другим человеком
  await page.goto("about:blank");
  await context.setOffline(false);
  await context.clearCookies();
  await reg(page);
  await page.evaluate(() => localStorage.removeItem("swatch.query-cache"));
  await page.goto("/profile?tab=shopping");
  await page.waitForTimeout(3000);
  const other = await call(page, "GET", "/shopping");
  expect(JSON.stringify(other)).not.toContain("Нитки А");
  await context.clearCookies();
  await page.goto("/login");
  await page.getByLabel("Логин").fill(a);
  await page.getByLabel("Пароль", { exact: true }).fill("secret-password");
  await page.getByRole("button", { name: "Войти" }).click();
  await page.waitForURL(/\/$/);
  await expect.poll(async () => JSON.stringify(await call(page, "GET", "/shopping")), { timeout: 15000 }).toContain("Нитки А");
});

test("завершение из списка ведёт через окно, выдача спрашивает про долг", async ({ page }) => {
  await reg(page);
  const m = await call(page, "POST", "/materials/quick", { name: "Лён", qty: "5", unit: "m", unit_cost: "1000" });
  const p = await call(page, "POST", "/projects", { name: "Жакет" });
  await call(page, "POST", `/projects/${p.id}/materials`, { material_id: m.id, planned_qty: "2", unit: "m" });
  const o = await call(page, "POST", "/orders", { client_name: "Клиент", total_price: "30000", project_ids: [p.id] });
  await call(page, "PATCH", "/projects/" + p.id, { status: "in_progress" });
  await page.goto("/projects?tab=projects");
  await page.getByText("В работе").last().click();
  await page.getByRole("button", { name: "Завершено" }).click();
  const dlg = page.getByRole("dialog");
  await expect(dlg).toBeVisible();
  expect(page.url()).toContain(p.id);
  await dlg.getByRole("button", { name: /Завершить/ }).last().click();
  await page.getByRole("button", { name: "Выдан клиенту" }).click();
  await expect(page.getByText("Выдать заказ с долгом?")).toBeVisible();
  await page.getByRole("button", { name: "Выдать, заплатят позже" }).click();
  await expect.poll(async () => (await call(page, "GET", "/orders/" + o.id)).status).toBe("issued");
  expect(Number((await call(page, "GET", "/orders/" + o.id)).balance_due)).toBe(30000);
  expect(Number((await call(page, "GET", "/materials/" + m.id)).actual_qty)).toBe(3);
});

test("фильтр цены понимает «1 000»", async ({ page }) => {
  await reg(page);
  await call(page, "POST", "/materials/quick", { name: "Дорогая", qty: "1", unit: "m", unit_cost: "1500" });
  await call(page, "POST", "/materials/quick", { name: "Дешёвая", qty: "1", unit: "m", unit_cost: "500" });
  await page.goto("/");
  await expect(page.getByText("Дешёвая").first()).toBeVisible();
  await page.getByRole("button", { name: /Фильтр/ }).first().click();
  await page.getByLabel(/Цена от|от/).first().fill("1 000");
  await page.waitForTimeout(1000);
  await page.getByRole("dialog").getByRole("button").last().click();
  await expect(page.getByText("Дорогая").first()).toBeVisible();
  await expect(page.getByText("Дешёвая")).toHaveCount(0);
});

test("быстрый уход со страницы не сбивается перезагрузкой, офлайн после него включается", async ({ page }) => {
  await page.goto("/login");
  await page.goto("/login?x"); // ушли, не дождавшись установки
  await page.evaluate(() => navigator.serviceWorker.ready);
  // Код раздела не догрузился, а человек уже уходит: перезагрузка отменила бы переход
  await page.evaluate(() => {
    window.dispatchEvent(new Event("vite:preloadError", { cancelable: true }));
    window.location.href = "/privacy?leaving";
  });
  await page.waitForURL("**/privacy?leaving");
  await page.waitForTimeout(600);
  expect(page.url()).toContain("leaving");
});
