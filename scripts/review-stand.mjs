/**
 * Воспроизводимый стенд для product-review-rounds (Swatch / «Моя мастерская»).
 *
 * Использование:
 *   node scripts/review-stand.mjs --out /abs/path/to/round-01 [--base http://127.0.0.1:5173] [--fixtures /abs/path/fixtures]
 *
 * Требования: запущенный backend+frontend с ЧИСТОЙ тестовой БД (bootstrap должен быть доступен).
 * Заполняет мастерскую реалистичными русскоязычными данными (RU + KZT + Light) и снимает
 * фиксированный набор из 17 кадров (390×844 и 1440×900) + manifest.json с замерами скорости.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");
const require = createRequire(path.join(repoRoot, "frontend", "package.json"));
const { chromium } = require("playwright");

function arg(name, fallback = "") {
  const idx = process.argv.indexOf(`--${name}`);
  return idx >= 0 && process.argv[idx + 1] ? process.argv[idx + 1] : fallback;
}

const outDir = path.resolve(arg("out", path.join(repoRoot, "..", "swatch-review-frames")));
const baseUrl = arg("base", "http://127.0.0.1:5173").replace(/\/$/, "");
const fixturesDir = arg("fixtures", "");
const dbPath = arg("db", "");

fs.mkdirSync(outDir, { recursive: true });

// Генератор валидного PNG-образца заданного цвета/градиента (для светлой проверки Lightbox и карточек без --fixtures)
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const t = Buffer.from(type, "ascii");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
  return Buffer.concat([len, t, data, crc]);
}

function makeSamplePng(width, height, r, g, b) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  const stride = 1 + width * 3;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const rowOff = y * stride;
    raw[rowOff] = 0;
    const t = y / Math.max(1, height - 1);
    const rr = Math.min(255, Math.max(0, Math.round(r - t * 18)));
    const gg = Math.min(255, Math.max(0, Math.round(g - t * 16)));
    const bb = Math.min(255, Math.max(0, Math.round(b - t * 14)));
    for (let x = 0; x < width; x++) {
      const weave = ((x >> 2) + (y >> 2)) % 2 === 0 ? 5 : -5;
      const px = rowOff + 1 + x * 3;
      raw[px] = Math.min(255, Math.max(0, rr + weave));
      raw[px + 1] = Math.min(255, Math.max(0, gg + weave));
      raw[px + 2] = Math.min(255, Math.max(0, bb + weave));
    }
  }
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    sig,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", zlib.deflateSync(raw, { level: 6 })),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

const MIN_PNG = makeSamplePng(480, 600, 240, 232, 224);
const MIN_PDF = Buffer.from(
  "%PDF-1.1\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Count 1/Kids[3 0 R]>>endobj\n3 0 obj<</Type/Page/MediaBox[0 0 200 200]/Parent 2 0 R>>endobj\nxref\n0 4\n0000000000 65535 f \n0000000009 00000 n \n0000000058 00000 n \n0000000115 00000 n \ntrailer<</Size 4/Root 1 0 R>>\nstartxref\n190\n%%EOF",
);

function loadFixture(filename, fallback) {
  if (fixturesDir) {
    const p = path.join(fixturesDir, filename);
    if (fs.existsSync(p)) return fs.readFileSync(p);
  }
  return fallback;
}

const executablePath = fs.existsSync("/usr/bin/google-chrome") ? "/usr/bin/google-chrome" : undefined;

const browser = await chromium.launch({
  executablePath,
  headless: true,
  args: ["--no-sandbox", "--disable-dev-shm-usage"],
});

const timings = [];
const spaNavTimings = [];
const apiTimings = [];
const frames = [];
let mobile4gBench = null;
let scale1000Bench = null;
let sqlitePragmas = null;

async function snap(page, filename) {
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(outDir, filename), fullPage: false });
  frames.push(filename);
  console.log(`  📸 ${filename}`);
}

async function timedGoto(page, route, waitSelector) {
  await page.goto(`${baseUrl}${route}`);
  if (waitSelector) await page.waitForSelector(waitSelector);
  const metrics = await page.evaluate(() => {
    const nav = performance.getEntriesByType("navigation")[0];
    const fcp = performance.getEntriesByName("first-contentful-paint")[0];
    return {
      fcpMs: fcp ? Math.round(fcp.startTime) : null,
      dclMs: nav ? Math.round(nav.domContentLoadedEventEnd) : null,
      loadMs: nav ? Math.round(nav.loadEventEnd) : null,
      readyMs: Math.round(performance.now()),
    };
  });
  timings.push({ route, ms: metrics.readyMs, coldReadyMs: metrics.readyMs, ...metrics });
  await page.waitForLoadState("networkidle").catch(() => {});
}

async function timedSpaClick(page, label, buttonName, targetText, targetList = spaNavTimings) {
  const ms = await page.evaluate(
    ({ name, expected }) =>
      new Promise((resolve, reject) => {
        const candidates = Array.from(document.querySelectorAll('button, a, [role="button"]')).filter((el) => {
          const r = el.getBoundingClientRect();
          return r.width > 0 && r.height > 0;
        });
        const btn = candidates.find((el) => {
          const text = (el.getAttribute("aria-label") || el.textContent || "").trim();
          return text === name || text.includes(name);
        });
        if (!btn) {
          reject(new Error(`Button not found: ${name}`));
          return;
        }
        const t0 = performance.now();
        let done = false;
        let observer = null;
        let timeoutId = null;
        const finish = () => {
          if (done) return;
          done = true;
          if (observer) observer.disconnect();
          if (timeoutId) clearTimeout(timeoutId);
          resolve(Math.round(performance.now() - t0));
        };
        const hasExpected = () => (document.body.textContent || "").includes(expected);
        observer = new MutationObserver(() => {
          if (hasExpected()) finish();
        });
        observer.observe(document.body, { childList: true, subtree: true, characterData: true });
        timeoutId = setTimeout(() => {
          if (hasExpected()) finish();
          else {
            observer.disconnect();
            reject(new Error(`Timed out waiting for "${expected}" after clicking "${name}"`));
          }
        }, 5000);
        btn.click();
        requestAnimationFrame(() => {
          if (hasExpected()) finish();
        });
      }),
    { name: buttonName, expected: targetText },
  );
  targetList.push({ label, ms });
  await page.waitForTimeout(80);
}

try {
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    colorScheme: "light",
    locale: "ru-RU",
  });
  const page = await ctx.newPage();

  // Вход или первичный bootstrap
  await page.goto(`${baseUrl}/login`);
  await page.waitForLoadState("networkidle");
  await snap(page, "18-login-mobile.png");
  const authState = await (await page.request.get(`${baseUrl}/api/v1/auth/state`)).json();
  if (authState.needs_setup) {
    await page.getByLabel("Логин").fill("master");
    await page.getByLabel("Пароль", { exact: true }).fill("atelier-2026");
    await page.getByLabel("Повторите пароль").fill("atelier-2026");
    await page.getByRole("button", { name: "Создать и войти" }).click();
  } else {
    await page.getByLabel("Логин").fill(process.env.SWATCH_USER || "master");
    await page.getByLabel("Пароль", { exact: true }).fill(process.env.SWATCH_PASSWORD || "atelier-2026");
    await page.getByRole("button", { name: "Войти" }).click();
  }

  const guide = page.getByRole("dialog", { name: "Быстрый старт" });
  await guide.waitFor({ timeout: 3500 }).then(() => guide.getByRole("button", { name: "Пропустить" }).click(), () => {});
  await page.waitForSelector("h1:has-text('Материалы')");

  const cookies = await ctx.cookies();
  const csrf = cookies.find((c) => c.name === "swatch_csrf")?.value || "";
  const api = async (method, url, data) => {
    const res = await page.request.fetch(`${baseUrl}${url}`, {
      method,
      headers: { "x-csrf-token": csrf, "content-type": "application/json" },
      data: data ? JSON.stringify(data) : undefined,
    });
    const text = await res.text();
    if (!res.ok()) {
      throw new Error(`${method} ${url} -> ${res.status()}: ${text}`);
    }
    return text ? JSON.parse(text) : null;
  };
  const upload = async (ownerType, ownerId, name, mimeType, buffer) => {
    const qs = ownerId ? `?owner_type=${ownerType}&owner_id=${ownerId}` : `?owner_type=${ownerType}`;
    const res = await page.request.post(`${baseUrl}/api/v1/media/upload${qs}`, {
      headers: { "x-csrf-token": csrf },
      multipart: { file: { name, mimeType, buffer } },
    });
    if (!res.ok()) throw new Error(`upload ${ownerType} -> ${res.status()}: ${await res.text()}`);
    return res.json();
  };

  // Реалистичное наполнение мастерской (только если БД пустая)
  const existingMats = await api("GET", "/api/v1/materials?page_size=5");
  let linenId = "";
  let projId = "";
  let collId = "";

  if ((existingMats?.items || []).length === 0) {
    await api("PATCH", "/api/v1/settings", {
      display_name: "Мастерская Алины",
      hourly_rate: "3000",
      currency: "KZT",
      theme: "light",
    });

    const locCabinet = await api("POST", "/api/v1/storage-locations", { name: "Шкаф А, полка 2" });
    await api("POST", "/api/v1/storage-locations", { name: "Коробка «Фурнитура»" });
    const cats = await api("GET", "/api/v1/categories");
    const fabricCat = cats.find((c) => !c.parent_id && c.name === "Ткани");
    const subLinen = await api("POST", "/api/v1/categories", { name: "Лён и хлопок", parent_id: fabricCat.id });
    const accCat = cats.find((c) => !c.parent_id && c.name === "Фурнитура");
    const threadCat = cats.find((c) => !c.parent_id && c.name === "Нитки");

    const linenPng = loadFixture("fabric-portrait.png", makeSamplePng(480, 600, 198, 212, 194));
    const satinPng = loadFixture("fabric-landscape.png", makeSamplePng(600, 460, 236, 200, 186));
    const projPng = loadFixture("project-photo.png", makeSamplePng(480, 600, 242, 236, 228));
    const stagePng = loadFixture("stage-photo.png", makeSamplePng(480, 600, 228, 220, 234));
    const patPdf = loadFixture("pattern-sample.pdf", MIN_PDF);

    const linen = await api("POST", "/api/v1/materials/quick", {
      name: "Лён шалфейный",
      category_id: subLinen.id,
      material_type: "fabric",
      qty: "4.5",
      unit: "m",
      unit_cost: "4200",
      width_mm: 1480,
    });
    linenId = linen.id;
    await api("PATCH", `/api/v1/materials/${linen.id}`, {
      name: linen.name,
      category_id: subLinen.id,
      material_type: "fabric",
      base_unit: "m",
      storage_location_id: locCabinet.id,
      composition: "100% лён",
      density_gm2: 185,
      supplier: "Ателье Ткани",
      care: "Деликатная стирка 30 °C, гладить с паром",
    });
    await upload("material", linen.id, "linen-sage.png", "image/png", linenPng);
    await upload("material", linen.id, "linen-weave.png", "image/png", satinPng);
    await api("POST", `/api/v1/materials/${linen.id}/batches`, {
      qty: "2.5",
      unit: "m",
      unit_cost: "4500",
      cuts: [
        { length_mm: 1500, width_mm: 1480 },
        { length_mm: 1000, width_mm: 1480 },
      ],
    });

    const satin = await api("POST", "/api/v1/materials/quick", {
      name: "Сатин терракота",
      category_id: fabricCat.id,
      material_type: "fabric",
      qty: "3",
      unit: "m",
      unit_cost: "2800",
      width_mm: 1500,
    });
    await upload("material", satin.id, "satin-terracotta.png", "image/png", satinPng);

    const silk = await api("POST", "/api/v1/materials/quick", {
      name: "Шёлк пудровый",
      category_id: fabricCat.id,
      material_type: "fabric",
      qty: "0",
      unit: "m",
      unit_cost: "5000",
    });
    await api("POST", "/api/v1/materials/quick", {
      name: "Костюмная шерсть графит",
      category_id: fabricCat.id,
      material_type: "fabric",
      qty: "2.8",
      unit: "m",
      unit_cost: "7600",
      width_mm: 1500,
    });
    await api("POST", "/api/v1/materials/quick", {
      name: "Пуговицы перламутр 12 мм",
      category_id: accCat.id,
      material_type: "accessory",
      qty: "24",
      unit: "pcs",
      unit_cost: "150",
    });
    await api("POST", "/api/v1/materials/quick", {
      name: "Молния потайная 50 см",
      category_id: accCat.id,
      material_type: "accessory",
      qty: "0",
      unit: "pcs",
      unit_cost: "350",
    });
    await api("POST", "/api/v1/materials/quick", {
      name: "Нитки Gütermann №412",
      category_id: threadCat.id,
      material_type: "thread",
      qty: "4",
      unit: "spool",
      unit_cost: "1100",
    });
    await api("POST", "/api/v1/materials/quick", {
      name: "Дублерин трикотажный",
      material_type: "interfacing",
      qty: "1.5",
      unit: "m",
      unit_cost: "1400",
    });

    const coll1 = await api("POST", "/api/v1/collections", {
      name: "Летняя капсула 2026",
      description: "Свободные силуэты из льна и сатина",
    });
    collId = coll1.id;
    await api("POST", `/api/v1/collections/${coll1.id}/items`, { kind: "material", ref_id: linen.id });
    await api("POST", `/api/v1/collections/${coll1.id}/items`, { kind: "material", ref_id: satin.id });
    await api("POST", `/api/v1/collections/${coll1.id}/items`, { kind: "note", text: "Пуговицы перламутр на планку, двойная отстрочка по низу" });
    await api("POST", `/api/v1/collections/${coll1.id}/items`, { kind: "material", ref_id: silk.id });
    const coll2 = await api("POST", "/api/v1/collections", {
      name: "Офисный гардероб",
      description: "Жакет и брюки палаццо из графитовой шерсти",
    });
    const m1 = await upload("collection_item", null, "idea-dress.png", "image/png", linenPng);
    const m2 = await upload("collection_item", null, "idea-satin.png", "image/png", satinPng);
    const m3 = await upload("collection_item", null, "idea-jacket.png", "image/png", projPng);
    const m4 = await upload("collection_item", null, "idea-detail.png", "image/png", stagePng);
    await api("POST", `/api/v1/collections/${coll1.id}/items`, {
      kind: "media",
      media_id: m1.id,
      title: "Силуэт льняного платья",
    });
    await api("POST", `/api/v1/collections/${coll1.id}/items`, {
      kind: "media",
      media_id: m2.id,
      title: "Оттенок терракотового сатина",
    });
    await api("POST", `/api/v1/collections/${coll2.id}/items`, {
      kind: "media",
      media_id: m3.id,
      title: "Двубортный жакет крой",
    });
    await api("POST", `/api/v1/collections/${coll2.id}/items`, {
      kind: "media",
      media_id: m4.id,
      title: "Деталь проймы и обработки",
    });

    const pMain = await api("POST", "/api/v1/projects", {
      name: "Платье А-силуэт",
      project_type: "Платье",
      size: "44",
      hourly_rate: "3000",
    });
    projId = pMain.id;
    await upload("project", pMain.id, "dress.png", "image/png", projPng);
    await api("POST", `/api/v1/projects/${pMain.id}/materials`, {
      material_id: linen.id,
      planned_qty: "2.2",
      unit: "m",
      planned_unit_cost: "4200",
    });
    await api("POST", `/api/v1/projects/${pMain.id}/materials`, {
      material_id: silk.id,
      planned_qty: "1.5",
      unit: "m",
      planned_unit_cost: "5000",
    });
    await api("POST", `/api/v1/projects/${pMain.id}/materials`, {
      temp_name: "Кант шёлковый",
      planned_qty: "3",
      unit: "m",
      planned_unit_cost: "400",
    });
    const pmDetail = await api("GET", `/api/v1/projects/${pMain.id}`);
    const linenPm = pmDetail.materials.find((x) => x.material_id === linen.id);
    await api("POST", `/api/v1/projects/${pMain.id}/reservations`, {
      project_id: pMain.id,
      material_id: linen.id,
      project_material_id: linenPm.id,
      qty: "1.7",
      unit: "m",
    });
    await api("POST", `/api/v1/projects/${pMain.id}/expenses`, { name: "Доставка ткани", amount: "1500" });
    const pat = await api("POST", "/api/v1/patterns", {
      name: "База платья №14",
      author: "Burda",
      sizes: "42–48",
      purchase_cost: "2400",
    });
    await upload("pattern", pat.id, "pattern-14.pdf", "application/pdf", patPdf);
    await api("POST", `/api/v1/projects/${pMain.id}/patterns`, { pattern_id: pat.id, cost_share: "1200" });
    const stgMedia = await upload("journal_entry", null, "stage.png", "image/png", stagePng);
    await api("POST", `/api/v1/projects/${pMain.id}/journal`, {
      text: "Смётана первая примерка, посадка отличная, поднять пройму на 5 мм",
      media_ids: [stgMedia.id],
    });
    await api("POST", `/api/v1/work-sessions/manual`, {
      project_id: pMain.id,
      duration_seconds: 5400,
      comment: "Раскрой и смётка",
    });
    await api("PATCH", `/api/v1/projects/${pMain.id}`, { status: "in_progress" });

    const pDone = await api("POST", "/api/v1/projects", {
      name: "Рубашка оверсайз",
      project_type: "Рубашка",
      size: "46",
      hourly_rate: "3000",
    });
    await api("POST", `/api/v1/projects/${pDone.id}/materials`, {
      material_id: satin.id,
      planned_qty: "2",
      unit: "m",
      planned_unit_cost: "2800",
    });
    await api("POST", `/api/v1/work-sessions/manual`, {
      project_id: pDone.id,
      duration_seconds: 10800,
      comment: "Полный цикл пошива",
    });
    await api("POST", `/api/v1/projects/${pDone.id}/complete`, {
      consumptions: [{ material_id: satin.id, actual_qty: "2", waste_qty: "0", unit: "m" }],
    });

    await api("POST", "/api/v1/projects", {
      name: "Жакет двубортный",
      project_type: "Жакет",
      size: "44",
      hourly_rate: "3000",
    });

    await api("POST", "/api/v1/orders", {
      client_name: "Айгерим Нурланова",
      contact: "@aigerim_atelier",
      description: "Льняное платье А-силуэт",
      status: "in_work",
      deadline: new Date(Date.now() + 2 * 86400_000).toISOString(),
      total_price: "48000",
      prepayment: "15000",
      project_ids: [pMain.id],
    });
    await api("POST", "/api/v1/orders", {
      client_name: "Мадина Серикова",
      contact: "+7 701 555-88-99",
      description: "Рубашка оверсайз из сатина",
      status: "issued",
      total_price: "32000",
      prepayment: "32000",
      project_ids: [pDone.id],
    });
    await api("POST", "/api/v1/orders", {
      client_name: "Динара Касымова",
      contact: "+7 777 123-45-67",
      description: "Брюки палаццо, примерка",
      status: "confirmed",
      deadline: new Date(Date.now() - 86400_000).toISOString(),
      total_price: "36000",
      prepayment: "10000",
    });
  } else {
    const mats = await api("GET", "/api/v1/materials?page_size=20");
    linenId = (mats.items.find((m) => m.name === "Лён шалфейный") || mats.items[0])?.id || "";
    const projs = await api("GET", "/api/v1/projects?page_size=20");
    projId = (projs.items.find((p) => p.name === "Платье А-силуэт") || projs.items[0])?.id || "";
    const colls = await api("GET", "/api/v1/collections");
    collId = (colls.find((c) => c.name === "Летняя капсула 2026") || colls[0])?.id || "";
  }

  // Прямые замеры скорости API (холодный прогрев вынесен)
  const apiEndpoints = [
    "/api/v1/materials?page_size=100",
    "/api/v1/collections",
    "/api/v1/projects?page_size=100",
    "/api/v1/orders?page_size=100",
    "/api/v1/analytics?period=month",
    `/api/v1/materials/${linenId}`,
    `/api/v1/projects/${projId}`,
  ];
  for (const ep of apiEndpoints) {
    const t0 = Date.now();
    const res = await page.request.get(`${baseUrl}${ep}`);
    await res.body();
    apiTimings.push({ endpoint: ep, status: res.status(), ms: Date.now() - t0 });
  }

  // Серия реальных SPA-переходов внутри приложения (390×844) после прогрева idle-prefetch
  await page.setViewportSize({ width: 390, height: 844 });
  await timedGoto(page, "/", "text=Лён шалфейный");
  await page.waitForTimeout(600);
  await timedSpaClick(page, "Материалы → Идеи", "Идеи", "Летняя капсула 2026");
  await timedSpaClick(page, "Идеи → Изделия", "Изделия", "Платье А-силуэт");
  await timedSpaClick(page, "Изделия → Заказы", "Заказы", "Айгерим Нурланова");
  await timedSpaClick(page, "Заказы → Профиль", "Профиль", "Стоимость запасов");
  await timedSpaClick(page, "Профиль → Материалы", "Материалы", "Лён шалфейный");
  await timedSpaClick(page, "Каталог → Карточка материала", "Лён шалфейный", "Всего");
  await page.goBack();
  await page.waitForSelector("h1:has-text('Материалы')");
  await timedSpaClick(page, "Назад → Изделия", "Изделия", "Платье А-силуэт");

  // Съёмка 17 фиксированных кадров (390×844 и 1440×900, RU + KZT + Light)
  await page.setViewportSize({ width: 390, height: 844 });
  await timedGoto(page, "/", "text=Лён шалфейный");
  await snap(page, "01-materials-mobile.png");

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.waitForTimeout(250);
  await snap(page, "02-materials-desktop.png");

  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(350);
  const addFab = page.getByRole("button", { name: "Ткань", exact: true });
  if (await addFab.count()) {
    await addFab.first().click();
  } else {
    await page.getByRole("button", { name: "Добавить", exact: true }).click();
  }
  await page.getByRole("dialog", { name: "Новый материал" }).waitFor();
  await snap(page, "03-quick-add-mobile.png");
  await page.keyboard.press("Escape");

  await timedGoto(page, `/materials/${linenId}`, "text=Лён шалфейный");
  await snap(page, "04-material-detail-mobile.png");

  await page.getByRole("tab", { name: "Партии и отрезы" }).click();
  await page.waitForTimeout(200);
  await snap(page, "05-material-batches-mobile.png");

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByRole("tab", { name: "Обзор" }).click();
  await page.waitForTimeout(200);
  await snap(page, "06-material-detail-desktop.png");

  await page.setViewportSize({ width: 390, height: 844 });
  await timedGoto(page, "/collections", "text=Летняя капсула 2026");
  await snap(page, "07-collections-mobile.png");

  await page.locator(".MuiCard-root").first().click();
  await page.waitForSelector('[role="dialog"]');
  await page.waitForTimeout(250);
  await snap(page, "20-lightbox-mobile.png");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(250);

  await page.getByRole("button", { name: /^Доски/ }).click();
  await page.waitForTimeout(250);
  await snap(page, "19-collections-boards-mobile.png");
  await page.getByRole("button", { name: /^Лента/ }).click();
  await page.waitForTimeout(150);

  await timedGoto(page, `/collections/${collId}`, "text=Пуговицы перламутр");
  await snap(page, "08-collection-detail-mobile.png");

  await timedGoto(page, "/projects", "text=Платье А-силуэт");
  await snap(page, "09-projects-mobile.png");

  await timedGoto(page, "/projects?tab=orders", "text=Айгерим Нурланова");
  await snap(page, "10-orders-mobile.png");

  await page.getByRole("button", { name: "Айгерим Нурланова", exact: true }).first().click();
  await page.waitForTimeout(350);
  await snap(page, "22-client-sheet-mobile.png");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(250);

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.waitForTimeout(200);
  await snap(page, "11-orders-desktop.png");

  await page.setViewportSize({ width: 390, height: 844 });
  await timedGoto(page, `/projects/${projId}`, "text=Лён шалфейный");
  await snap(page, "12-project-detail-mobile.png");

  await page.getByRole("tab", { name: "Себестоимость" }).click();
  await page.waitForTimeout(200);
  await snap(page, "13-project-cost-mobile.png");

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByRole("tab", { name: "Материалы" }).click();
  await page.waitForTimeout(200);
  await snap(page, "14-project-detail-desktop.png");

  await page.setViewportSize({ width: 390, height: 844 });
  await timedGoto(page, "/profile", "text=Стоимость запасов");
  await snap(page, "15-profile-stats-mobile.png");

  await page.getByRole("tab", { name: "Выкройки" }).click();
  await page.waitForSelector("text=База платья №14");
  await snap(page, "21-patterns-mobile.png");

  await page.getByRole("tab", { name: "Настройки" }).click();
  await page.waitForSelector("text=Профиль и деньги");
  await snap(page, "16-profile-settings-mobile.png");

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByRole("tab", { name: "Итоги" }).click();
  await page.waitForTimeout(300);
  await snap(page, "17-profile-stats-desktop.png");

  // ПОСЛЕ съёмки всех 17 чистых кадров: честный мобильный бенчмарк Slow 4G + CPU 4x
  await page.setViewportSize({ width: 390, height: 844 });
  const cdp = await ctx.newCDPSession(page);
  await cdp.send("Network.enable");
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  await cdp.send("Network.emulateNetworkConditions", {
    offline: false,
    latency: 150,
    downloadThroughput: Math.round((1.6 * 1024 * 1024) / 8),
    uploadThroughput: Math.round((750 * 1024) / 8),
  });

  await cdp.send("Network.setCacheDisabled", { cacheDisabled: true });
  await cdp.send("Network.setBypassServiceWorker", { bypass: true });
  await page.goto(`${baseUrl}/`);
  await page.waitForSelector("text=Лён шалфейный", { timeout: 25000 });
  const coldReload = await page.evaluate(() => {
    const nav = performance.getEntriesByType("navigation")[0];
    const fcp = performance.getEntriesByName("first-contentful-paint")[0];
    const jsBytes = performance
      .getEntriesByType("resource")
      .filter((r) => r.name.includes(".js"))
      .reduce((acc, r) => acc + (r.encodedBodySize || r.transferSize || 0), 0);
    return {
      splashFcpMs: fcp ? Math.round(fcp.startTime) : null,
      dclMs: nav ? Math.round(nav.domContentLoadedEventEnd) : null,
      readyMs: Math.round(performance.now()),
      jsEncodedBytes: jsBytes,
    };
  });

  await cdp.send("Network.setBypassServiceWorker", { bypass: false });
  await cdp.send("Network.setCacheDisabled", { cacheDisabled: false });
  await page.goto(`${baseUrl}/`);
  await page.waitForSelector("text=Лён шалфейный", { timeout: 25000 });
  const warmReload = await page.evaluate(() => {
    const nav = performance.getEntriesByType("navigation")[0];
    const fcp = performance.getEntriesByName("first-contentful-paint")[0];
    return {
      fcpMs: fcp ? Math.round(fcp.startTime) : null,
      dclMs: nav ? Math.round(nav.domContentLoadedEventEnd) : null,
      readyMs: Math.round(performance.now()),
    };
  });

  await page.waitForTimeout(700);
  const mobile4gSpaNav = [];
  await timedSpaClick(page, "Материалы → Идеи", "Идеи", "Летняя капсула 2026", mobile4gSpaNav);
  await timedSpaClick(page, "Идеи → Изделия", "Изделия", "Платье А-силуэт", mobile4gSpaNav);
  await timedSpaClick(page, "Изделия → Заказы", "Заказы", "Айгерим Нурланова", mobile4gSpaNav);
  await timedSpaClick(page, "Заказы → Профиль", "Профиль", "Стоимость запасов", mobile4gSpaNav);
  await timedSpaClick(page, "Профиль → Материалы", "Материалы", "Лён шалфейный", mobile4gSpaNav);

  await cdp.send("Network.emulateNetworkConditions", {
    offline: false,
    latency: 0,
    downloadThroughput: -1,
    uploadThroughput: -1,
  });
  await cdp.send("Network.setCacheDisabled", { cacheDisabled: false });
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });

  mobile4gBench = {
    profile: "Slow 4G (1.6 Mbps / 750 kbps / 150 ms RTT) + CPU 4x",
    coldReload,
    warmReload,
    spaNav: mobile4gSpaNav,
  };

  // Масштабный бенчмарк на 1 008 материалах (выполняется ПОСЛЕ всех скриншотов)
  if (dbPath && fs.existsSync(dbPath)) {
    const pragmaPy = `
import json, sqlite3, sys
conn = sqlite3.connect(sys.argv[1], timeout=10)
cur = conn.cursor()
out = {
  "journal_mode": cur.execute("PRAGMA journal_mode").fetchone()[0],
  "synchronous": cur.execute("PRAGMA synchronous").fetchone()[0],
  "foreign_keys": cur.execute("PRAGMA foreign_keys").fetchone()[0],
}
conn.close()
print(json.dumps(out))
`;
    const pragmaRaw = execFileSync("python3", ["-c", pragmaPy, dbPath], { encoding: "utf8" }).trim();
    const pragmaParsed = JSON.parse(pragmaRaw);
    const syncLabelMap = { 0: "OFF", 1: "NORMAL", 2: "FULL", 3: "EXTRA" };
    sqlitePragmas = {
      ...pragmaParsed,
      note: "PRAGMA synchronous/foreign_keys are per-connection; SQLAlchemy sets WAL on file and synchronous=FULL, foreign_keys=ON in app/database/session.py",
      synchronousOnFileDefault: syncLabelMap[pragmaParsed.synchronous] ?? String(pragmaParsed.synchronous),
      configuredInApp: { journal_mode: "wal", synchronous: "FULL", foreign_keys: "ON" },
    };

    const seedPy = `
import sqlite3, sys, uuid, datetime
db = sys.argv[1]
conn = sqlite3.connect(db, timeout=10)
cur = conn.cursor()
user_row = cur.execute("SELECT id FROM users LIMIT 1").fetchone()
cat_row = cur.execute("SELECT id FROM categories WHERE parent_id IS NULL LIMIT 1").fetchone()
if not user_row:
    raise SystemExit("No user in DB")
user_id = user_row[0]
cat_id = cat_row[0] if cat_row else None
names = ["Лён", "Хлопок", "Сатин", "Вискоза", "Шерсть", "Шёлк", "Батист", "Твил", "Джерси", "Габардин"]
colors = ["бежевый", "графит", "пудровый", "шалфей", "терракота", "молочный", "индиго", "бордо"]
base_ts = datetime.datetime(2026, 1, 1, 10, 0, 0)
cur.execute("BEGIN")
for i in range(1000):
    mid = uuid.uuid4().hex
    bid = uuid.uuid4().hex
    smid = uuid.uuid4().hex
    name = f"{names[i % len(names)]} {colors[(i // 3) % len(colors)]} #{i + 1:04d}"
    ts = (base_ts + datetime.timedelta(minutes=i)).strftime("%Y-%m-%d %H:%M:%S.%f")
    mtype = "fabric" if i % 10 < 7 else ("accessory" if i % 10 < 9 else "thread")
    unit = "m" if mtype == "fabric" else ("pcs" if mtype == "accessory" else "spool")
    qty = round(1.2 + (i % 7) * 0.5, 2)
    cost = 1200 + (i % 20) * 350
    cur.execute(
        """INSERT INTO materials (
            id, user_id, category_id, name, material_type, base_unit,
            description, colors, tags, manufacturer, sku, supplier, product_url, notes,
            fabric_type, composition, width_mm, density_gm2, stretch, stretch_direction,
            transparency, season, care, decatized, cutting_notes, archived, created_at, updated_at, version
        ) VALUES (?, ?, ?, ?, ?, ?, '', '[]', '[]', '', '', 'Тест-склад', '', '', '', '', 1480, 180, 'none', 'none', 'opaque', '', '', 0, '', 0, ?, ?, 1)""",
        (mid, user_id, cat_id, name, mtype, unit, ts, ts),
    )
    cur.execute(
        """INSERT INTO material_batches (
            id, user_id, material_id, qty_received, unit, unit_cost, currency, supplier, purchased_at, comment, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, 'KZT', 'Тест-склад', ?, '', ?)""",
        (bid, user_id, mid, qty, unit, cost, ts, ts),
    )
    cur.execute(
        """INSERT INTO stock_movements (
            id, user_id, material_id, batch_id, type, qty, unit, unit_cost_snapshot, currency, comment, created_at
        ) VALUES (?, ?, ?, ?, 'purchase', ?, ?, ?, 'KZT', '', ?)""",
        (smid, user_id, mid, bid, qty, unit, cost, ts),
    )
conn.commit()
conn.close()
`;
    execFileSync("python3", ["-c", seedPy, dbPath]);

    const tP1 = Date.now();
    const resP1 = await page.request.get(`${baseUrl}/api/v1/materials?page_size=48&sort=created_desc&page=1`);
    const bodyP1 = await resP1.json();
    const materialsPage1Ms = Date.now() - tP1;

    const tQ = Date.now();
    const resQ = await page.request.get(`${baseUrl}/api/v1/materials?page_size=48&q=${encodeURIComponent("Лён")}`);
    const bodyQ = await resQ.json();
    const materialsSearchMs = Date.now() - tQ;

    const tAn = Date.now();
    const resAn = await page.request.get(`${baseUrl}/api/v1/analytics?period=month`);
    await resAn.body();
    const analyticsMs = Date.now() - tAn;

    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${baseUrl}/`);
    await page.waitForSelector('button:has-text("Показать ещё")', { timeout: 20000 });
    const render1000 = await page.evaluate(() => ({
      mobileCpu4xReadyMs: Math.round(performance.now()),
      domCardCount: document.querySelectorAll(".MuiCard-root").length,
      loadMoreLabel: Array.from(document.querySelectorAll("button")).find((b) =>
        b.textContent?.includes("Показать ещё"),
      )?.textContent?.trim() || "",
    }));

    const loadMoreMs = await page.evaluate(
      () =>
        new Promise((resolve, reject) => {
          const btn = Array.from(document.querySelectorAll("button")).find((b) =>
            b.textContent?.includes("Показать ещё"),
          );
          if (!btn) {
            reject(new Error("Показать ещё button not found"));
            return;
          }
          const t0 = performance.now();
          const obs = new MutationObserver(() => {
            if (document.querySelectorAll(".MuiCard-root").length >= 96) {
              obs.disconnect();
              resolve(Math.round(performance.now() - t0));
            }
          });
          obs.observe(document.body, { childList: true, subtree: true });
          setTimeout(() => {
            obs.disconnect();
            resolve(Math.round(performance.now() - t0));
          }, 10000);
          btn.click();
        }),
    );
    const domCardCountAfter = await page.evaluate(() => document.querySelectorAll(".MuiCard-root").length);
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });

    scale1000Bench = {
      totalMaterials: Number(bodyP1.total || 0),
      page1Items: (bodyP1.items || []).length,
      materialsPage1Ms,
      searchTotal: Number(bodyQ.total || 0),
      materialsSearchMs,
      analyticsMs,
      mobileCpu4xReadyMs: render1000.mobileCpu4xReadyMs,
      domCardCount: render1000.domCardCount,
      loadMoreLabel: render1000.loadMoreLabel,
      loadMoreMs,
      domCardCountAfter,
    };
  }

  await ctx.close();
} finally {
  await browser.close();
}

const assetsDir = path.join(repoRoot, "frontend", "dist", "assets");
const bundleStats = fs.existsSync(assetsDir)
  ? fs.readdirSync(assetsDir)
      .filter((f) => f.endsWith(".js"))
      .map((file) => ({ file, bytes: fs.statSync(path.join(assetsDir, file)).size }))
      .sort((a, b) => b.bytes - a.bytes)
  : [];

const avg = (arr) => (arr.length ? Math.round(arr.reduce((a, b) => a + b, 0) / arr.length) : 0);
const fcpVals = timings.map((t) => t.fcpMs).filter((v) => typeof v === "number");
const dclVals = timings.map((t) => t.dclMs).filter((v) => typeof v === "number");
const readyVals = timings.map((t) => t.readyMs).filter((v) => typeof v === "number");
const spaVals = spaNavTimings.map((t) => t.ms);
const apiVals = apiTimings.map((t) => t.ms);
const indexChunk = bundleStats.find((b) => b.file.startsWith("index-"));

const manifest = {
  generatedAt: new Date().toISOString(),
  baseUrl,
  locale: "ru-RU",
  currency: "KZT",
  theme: "light",
  viewports: ["390x844", "1440x900"],
  frames,
  summary: {
    avgFcpMs: avg(fcpVals),
    avgDclMs: avg(dclVals),
    avgReadyMs: avg(readyVals),
    avgSpaNavMs: avg(spaVals),
    maxSpaNavMs: spaVals.length ? Math.max(...spaVals) : 0,
    avgApiMs: avg(apiVals),
    maxApiMs: apiVals.length ? Math.max(...apiVals) : 0,
    totalJsBytes: bundleStats.reduce((a, b) => a + b.bytes, 0),
    indexJsBytes: indexChunk ? indexChunk.bytes : 0,
  },
  timings,
  spaNavTimings,
  apiTimings,
  mobile4gBench,
  scale1000Bench,
  sqlitePragmas,
  bundleStats,
};
fs.writeFileSync(path.join(outDir, "manifest.json"), JSON.stringify(manifest, null, 2));
console.log(`\nStand ready: ${frames.length} frames -> ${outDir}`);
