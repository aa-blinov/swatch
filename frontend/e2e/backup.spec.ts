import { expect, test, type Page } from "@playwright/test";
import { randomBytes } from "node:crypto";
import { statSync } from "node:fs";
import path from "node:path";

/** Копия целиком: скачали в одном аккаунте, загрузили в новый. Гонять и на webkit: там свои скачивания и файлы. */
async function register(page: Page, name: string) {
  await page.goto("/login");
  await page.getByRole("button", { name: "Регистрация" }).click();
  await page.getByLabel("Логин").fill(name);
  await page.getByLabel("Пароль", { exact: true }).fill("atelier-pass-1");
  await page.getByLabel("Повторите пароль").fill("atelier-pass-1");
  await page.getByRole("button", { name: "Создать аккаунт" }).click();
  const guide = page.getByRole("dialog", { name: "Добро пожаловать в Лапку" });
  await guide.waitFor({ timeout: 5000 }).then(() => guide.getByRole("button", { name: "Пропустить" }).click(), () => {});
  await expect(page.getByRole("heading", { name: "Материалы" })).toBeVisible();
}

async function openSettings(page: Page) {
  await page.getByRole("button", { name: "Профиль" }).click();
  await page.getByRole("tab", { name: "Настройки" }).click();
}

const csrfOf = async (page: Page) => (await page.context().cookies()).find((c) => c.name.includes("csrf"))?.value || "";

/** Те же записи в двух живых аккаунтах сервер не держит, поэтому перед переносом первый удаляем. */
async function deleteAccount(page: Page) {
  const gone = await page.request.post("/api/v1/auth/delete-account", {
    headers: { "x-csrf-token": await csrfOf(page) },
    data: { password: "atelier-pass-1" },
  });
  expect(gone.ok()).toBe(true);
}

test("копия: скачать, загрузить в новый аккаунт, фото на месте, повтор без дублей", async ({ page, browser }, info) => {
  test.setTimeout(90000);
  const stamp = String(Date.now()).slice(-6);
  const name = `Шёлк из копии ${stamp}`;
  await register(page, `copy_a_${stamp}`);
  await page.getByRole("button", { name: "Ткань", exact: true }).click();
  const sheet = page.getByRole("dialog", { name: "Новый материал" });
  await sheet.locator('input[type="file"]').nth(1).setInputFiles(path.join(process.cwd(), "e2e", "fixtures", "fabric.png"));
  await sheet.getByLabel("Название").fill(name);
  await sheet.getByLabel(/Количество/).fill("3,5");
  await sheet.getByLabel(/Ширина/).fill("140");
  await sheet.getByLabel(/Цена/).fill("4000");
  await sheet.getByRole("button", { name: "Добавить в каталог" }).click();
  await expect(sheet).toBeHidden();
  await openSettings(page);
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Скачать копию" }).first().click(),
  ]);
  const file = info.outputPath("copy.zip");
  await download.saveAs(file);

  // Без сети скачивание говорит по-человечески, а не «Load failed»
  await page.context().setOffline(true);
  await page.getByRole("button", { name: "Скачать копию" }).first().click();
  await expect(page.getByText("Не удалось скачать файл")).toBeVisible();
  await page.context().setOffline(false);

  await deleteAccount(page);

  const other = await browser.newContext();
  const fresh = await other.newPage();
  await register(fresh, `copy_b_${stamp}`);
  await openSettings(fresh);
  for (let i = 0; i < 2; i++) {
    const done = fresh.waitForResponse((r) => r.request().method() === "POST" && r.url().includes("/backup/import"));
    await fresh.locator('input[type="file"][accept=".zip,application/json"]').setInputFiles(file);
    expect((await done).status()).toBe(200);
  }
  const mats = await (await fresh.request.get("/api/v1/materials?page_size=50")).json();
  expect(mats.items.map((m: { name: string }) => m.name)).toEqual([name]);
  const photo = await fresh.request.get(mats.items[0].primary_media_url);
  expect(photo.status()).toBe(200);
  await other.close();
});

test("большая копия: качает сам браузер, загрузка переживает обрывы", async ({ page, browser }, info) => {
  test.setTimeout(300000);
  const stamp = String(Date.now()).slice(-6);
  await register(page, `big_a_${stamp}`);
  const headers = { "x-csrf-token": await csrfOf(page) };
  const pdf = () => Buffer.concat([Buffer.from("%PDF-1.4\n"), randomBytes(18 * 1024 * 1024), Buffer.from("\n%%EOF")]);
  for (let i = 0; i < 7; i++) {
    const made = await page.request.post("/api/v1/patterns", { headers, data: { name: `Выкройка ${i}` } });
    expect(made.ok()).toBe(true);
    const up = await page.request.post(`/api/v1/media/upload?owner_type=pattern&owner_id=${(await made.json()).id}`, {
      headers,
      multipart: { file: { name: "p.pdf", mimeType: "application/pdf", buffer: pdf() } },
    });
    expect(up.ok(), await up.text()).toBe(true);
  }
  await openSettings(page);
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Скачать копию" }).first().click(),
  ]);
  const file = info.outputPath("big.zip");
  await download.saveAs(file);
  expect(statSync(file).size).toBeGreaterThan(125 * 1024 * 1024);
  await deleteAccount(page);

  const other = await browser.newContext();
  const fresh = await other.newPage();
  await register(fresh, `big_b_${stamp}`);
  await openSettings(fresh);
  // Каждый десятый кусок теряется по дороге: загрузка должна повторить его сама
  let n = 0;
  await fresh.route("**/backup/import/chunk*", (r) => (r.request().method() === "PUT" && ++n % 10 === 5 ? r.abort() : r.continue()));
  const done = fresh.waitForResponse((r) => r.request().method() === "POST" && r.url().includes("/backup/import"), { timeout: 200000 });
  await fresh.locator('input[type="file"][accept=".zip,application/json"]').setInputFiles(file);
  expect((await done).status()).toBe(200);
  expect(n).toBeGreaterThan(30);
  const status = await (await fresh.request.get("/api/v1/backup/status")).json();
  expect(status.media_used_bytes).toBeGreaterThan(125 * 1024 * 1024);
  await other.close();
});
