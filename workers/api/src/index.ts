import { Hono } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";

type Bindings = {
  DB: D1Database;
  MEDIA: R2Bucket;
  IMAGES: ImagesBinding;
  ASSETS: Fetcher;
  ALLOW_REGISTRATION?: string;
  PINTEREST_CLIENT_ID?: string;
  PINTEREST_CLIENT_SECRET?: string;
  PINTEREST_REDIRECT_URI?: string;
  PINTEREST_API_BASE?: string;
  MIGRATION_TOKEN?: string;
};
type Ctx = { Bindings: Bindings; Variables: { userId: string; user: any } };

class ApiError extends Error {
  constructor(public status: number, public code: string, message: string) { super(message); }
}
const err = (code: string, message: string, status = 400) => new ApiError(status, code, message);
const nowISO = () => new Date().toISOString();
const uuid = () => crypto.randomUUID();
const round2 = (v: number) => Math.round(v * 100) / 100;

const MONEY_COLS = new Set([
  "unit_cost", "planned_unit_cost", "unit_cost_snapshot", "hourly_rate", "amount",
  "purchase_cost", "cost_share", "estimated_cost", "total_cost", "total_price", "prepayment",
]);
const JSON_COLS = new Set(["tags", "colors", "project_types", "media_ids", "breakdown"]);
const BOOL_COLS = new Set(["archived", "decatized", "is_irregular", "has_unknown_costs", "is_current", "auto_sync"]);

function mapRow(row: any): any {
  if (!row) return row;
  const out: any = {};
  for (const [k, v] of Object.entries(row)) {
    if (v === null || v === undefined) { out[k] = null; continue; }
    if (JSON_COLS.has(k)) { try { out[k] = JSON.parse(String(v)); } catch { out[k] = v; } }
    else if (BOOL_COLS.has(k)) out[k] = Number(v) === 1;
    else if (MONEY_COLS.has(k)) out[k] = Number(v) / 100;
    else out[k] = v;
  }
  return out;
}
function prep(obj: Record<string, any>): Record<string, any> {
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined) continue;
    if (v === null) { out[k] = null; continue; }
    if (MONEY_COLS.has(k) && (typeof v === "number" || (typeof v === "string" && v.trim() !== "" && !Number.isNaN(Number(v))))) {
      out[k] = Math.round(Number(v) * 100);
    }
    else if (BOOL_COLS.has(k)) out[k] = v ? 1 : 0;
    else if (JSON_COLS.has(k) || Array.isArray(v) || (typeof v === "object" && k === "breakdown")) out[k] = JSON.stringify(v);
    else out[k] = v;
  }
  return out;
}

async function all(db: D1Database, sql: string, ...params: any[]): Promise<any[]> {
  const res = await db.prepare(sql).bind(...params).all();
  return (res.results || []).map(mapRow);
}
async function one(db: D1Database, sql: string, ...params: any[]): Promise<any | null> {
  const rows = await all(db, sql, ...params);
  return rows[0] ?? null;
}
async function run(db: D1Database, sql: string, ...params: any[]) {
  return db.prepare(sql).bind(...params).run();
}
async function insert(db: D1Database, table: string, obj: Record<string, any>) {
  const data = prep(obj);
  const cols = Object.keys(data);
  const placeholders = cols.map(() => "?").join(", ");
  await run(db, `INSERT INTO ${table} (${cols.join(", ")}) VALUES (${placeholders})`, ...cols.map((c) => data[c]));
  return data;
}
async function updateById(db: D1Database, table: string, id: string, patch: Record<string, any>) {
  const data = prep(patch);
  const sets = Object.keys(data).map((c) => `${c} = ?`).join(", ");
  if (sets) await run(db, `UPDATE ${table} SET ${sets} WHERE id = ?`, ...Object.values(data), id);
}

async function sha256hex(text: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
async function hashPassword(pw: string): Promise<string> {
  const salt = uuid();
  return `sha256$${salt}$${await sha256hex(`${salt}:${pw}`)}`;
}
async function verifyPassword(hash: string, pw: string): Promise<boolean> {
  const parts = hash.split("$");
  if (parts.length !== 3) return false;
  return (await sha256hex(`${parts[1]}:${pw}`)) === parts[2];
}

const DEFAULT_CATEGORIES: [string, string[]][] = [
  ["Ткани", ["Натуральные", "Синтетические", "Шерсть", "Шёлк"]],
  ["Фурнитура", ["Застёжки", "Пуговицы", "Пряжки"]],
  ["Нитки", []], ["Подкладочные материалы", []], ["Прокладочные материалы", []],
  ["Декоративные материалы", []], ["Расходные материалы", []], ["Прочее", []],
];
const DEFAULT_PROJECT_TYPES = ["Платье", "Юбка", "Брюки", "Рубашка", "Блузка", "Жакет", "Пальто", "Аксессуары", "Прочее"];
const DEFAULT_STAGES = [
  "Подготовка материалов", "Снятие мерок", "Построение выкройки", "Корректировка выкройки",
  "Раскрой", "Пошив", "Примерка", "Внесение изменений", "Влажно-тепловая обработка",
  "Финишная обработка", "Прочее",
];

async function seedDefaults(db: D1Database, userId: string) {
  await insert(db, "user_settings", { id: uuid(), user_id: userId, project_types: DEFAULT_PROJECT_TYPES });
  let order = 0;
  for (const [name, children] of DEFAULT_CATEGORIES) {
    const parentId = uuid();
    await insert(db, "categories", { id: parentId, user_id: userId, name, sort_order: order++, created_at: nowISO() });
    let childOrder = 0;
    for (const child of children) {
      await insert(db, "categories", { id: uuid(), user_id: userId, name: child, parent_id: parentId, sort_order: childOrder++, created_at: nowISO() });
    }
  }
  for (let i = 0; i < DEFAULT_STAGES.length; i++) {
    await insert(db, "work_stages", { id: uuid(), user_id: userId, name: DEFAULT_STAGES[i], sort_order: i });
  }
  await insert(db, "storage_locations", { id: uuid(), user_id: userId, name: "Полка" });
  await insert(db, "storage_locations", { id: uuid(), user_id: userId, name: "Шкаф" });
}

const app = new Hono<Ctx>();
const loginAttempts = new Map<string, number[]>();

app.onError((e, c) => {
  if (e instanceof ApiError) return c.json({ error: { code: e.code, message: e.message } }, e.status as any);
  return c.json({ error: { code: "internal_error", message: String(e) } }, 500);
});

async function issueSession(c: any, db: D1Database, userId: string) {
  const token = uuid() + uuid();
  const csrf = uuid() + uuid();
  const expires = new Date(Date.now() + 30 * 86400_000).toISOString();
  await insert(db, "user_sessions", {
    id: uuid(), user_id: userId, token_hash: await sha256hex(token),
    csrf_hash: await sha256hex(csrf), created_at: nowISO(), expires_at: expires,
  });
  const secure = new URL(c.req.url).protocol === "https:";
  setCookie(c, "swatch_session", token, { httpOnly: true, secure, sameSite: "Lax", path: "/", maxAge: 30 * 86400 });
  setCookie(c, "swatch_csrf", csrf, { httpOnly: false, secure, sameSite: "Lax", path: "/", maxAge: 30 * 86400 });
}

app.use("/api/*", async (c, next) => {
  const path = c.req.path;
  const pub = [
    "/api/v1/health",
    "/api/v1/auth/state",
    "/api/v1/auth/bootstrap",
    "/api/v1/auth/login",
    "/api/v1/auth/register",
    "/api/v1/auth/password-reset/request",
    "/api/v1/auth/password-reset/confirm",
    "/api/v1/pinterest/oauth/callback",
    "/api/v1/admin/export-r2",
  ];
  if (pub.includes(path)) return next();
  const token = getCookie(c, "swatch_session");
  if (!token) throw err("unauthorized", "Требуется вход", 401);
  const session = await one(c.env.DB, "SELECT * FROM user_sessions WHERE token_hash = ?", await sha256hex(token));
  if (!session || session.expires_at < nowISO()) throw err("unauthorized", "Сессия недействительна", 401);
  const user = await one(c.env.DB, "SELECT * FROM users WHERE id = ?", session.user_id);
  if (!user) throw err("unauthorized", "Пользователь не найден", 401);
  c.set("userId", session.user_id);
  c.set("user", user);
  if (!["GET", "HEAD", "OPTIONS"].includes(c.req.method)) {
    const cookieCsrf = getCookie(c, "swatch_csrf");
    if (!cookieCsrf || cookieCsrf !== c.req.header("x-csrf-token")) {
      throw err("csrf_failed", "Недействительный CSRF-токен", 403);
    }
  }
  return next();
});

const uid = (c: any) => c.get("userId") as string;
const mediaUrl = (mid: string | null | undefined, variant = "thumb") =>
  mid ? `/api/v1/media/${mid}/content?variant=${variant}` : null;

async function own(db: D1Database, table: string, userId: string, id: string, label = "Запись") {
  const row = await one(db, `SELECT * FROM ${table} WHERE id = ? AND user_id = ?`, id, userId);
  if (!row) throw err("not_found", `${label} не найдена`, 404);
  return row;
}
function pageParams(c: any) {
  const page = Math.max(1, Number(c.req.query("page") || 1));
  const size = Math.min(200, Math.max(1, Number(c.req.query("page_size") || 50)));
  return { page, size };
}
const paged = (c: any, items: any[], total: number) => {
  const { page, size } = pageParams(c);
  return c.json({ items: items.slice((page - 1) * size, page * size), total, page, page_size: size });
};

/* ---------------- склад ---------------- */
async function actualStock(db: D1Database, userId: string, materialId: string, batchId?: string | null): Promise<number> {
  const rows = await all(db,
    `SELECT type, qty FROM stock_movements WHERE user_id=? AND material_id=?
     AND type NOT IN ('reserve','release_reserve') ${batchId ? "AND batch_id=?" : ""}`,
    ...(batchId ? [userId, materialId, batchId] : [userId, materialId]));
  let total = 0;
  for (const r of rows) {
    if (["receipt", "return", "adjustment"].includes(r.type)) total += Number(r.qty);
    else total -= Number(r.qty);
  }
  return total;
}
async function reservedStock(db: D1Database, userId: string, materialId: string, batchId?: string | null, excludeProject?: string | null): Promise<number> {
  const row = await one(db,
    `SELECT COALESCE(SUM(qty),0) AS s FROM stock_reservations WHERE user_id=? AND material_id=? AND status='active'
     ${batchId ? "AND batch_id=?" : ""} ${excludeProject ? "AND project_id<>?" : ""}`,
    ...(batchId ? [userId, materialId, batchId] : [userId, materialId]),
    ...(excludeProject ? [excludeProject] : []));
  return Number(row?.s || 0);
}
const freeStock = async (db: D1Database, u: string, m: string, b?: string | null) =>
  (await actualStock(db, u, m, b)) - (await reservedStock(db, u, m, b));
async function getMaterial(db: D1Database, userId: string, id: string) {
  return own(db, "materials", userId, id, "Материал");
}
function checkUnit(material: any, unit: string) {
  if (unit !== material.base_unit) {
    throw err("material_unit_mismatch", `Единица «${unit}» не совпадает с базовой «${material.base_unit}»`);
  }
}
async function addMovement(db: D1Database, m: Record<string, any>) {
  if (m.idempotency_key) {
    const ex = await one(db, "SELECT id FROM stock_movements WHERE user_id=? AND idempotency_key=?", m.user_id, m.idempotency_key);
    if (ex) throw err("duplicate_operation", "Операция уже выполнена", 409);
  }
  return insert(db, "stock_movements", { id: uuid(), comment: "", currency: "KZT", created_at: nowISO(), ...m });
}
async function receiveBatch(db: D1Database, userId: string, material: any, body: any) {
  checkUnit(material, body.unit);
  if (!(Number(body.qty) > 0)) throw err("invalid_quantity", "Количество должно быть положительным");
  if (body.idempotency_key) {
    const ex = await one(db, "SELECT * FROM material_batches WHERE user_id=? AND idempotency_key=?", userId, body.idempotency_key);
    if (ex) return ex;
  }
  const batch = await insert(db, "material_batches", {
    id: uuid(), user_id: userId, material_id: material.id, qty_received: Number(body.qty),
    unit: body.unit, unit_cost: body.unit_cost ?? null, currency: body.currency || "KZT",
    supplier: body.supplier || material.supplier || "", purchased_at: body.purchased_at || nowISO(),
    comment: body.comment || "", idempotency_key: body.idempotency_key || null, created_at: nowISO(),
  });
  await addMovement(db, {
    user_id: userId, material_id: material.id, batch_id: batch.id, type: "receipt",
    qty: Number(body.qty), unit: body.unit, unit_cost_snapshot: body.unit_cost ?? null,
    currency: body.currency || "KZT", comment: body.comment || "Поступление",
    idempotency_key: body.idempotency_key ? `receipt:${body.idempotency_key}` : null,
  });
  for (const cut of body.cuts || []) {
    const lengthMm = Number(cut.length_mm || 0);
    if (lengthMm <= 0) throw err("invalid_fabric_cut", "Укажите длину отреза в миллиметрах");
    await insert(db, "fabric_cuts", {
      id: uuid(), user_id: userId, material_id: material.id, batch_id: batch.id,
      length_mm: lengthMm, width_mm: Number(cut.width_mm || material.width_mm || 0),
      remaining_length_mm: lengthMm, is_irregular: !!cut.is_irregular,
      description: cut.description || "", status: "active", created_at: nowISO(),
    });
  }
  return one(db, "SELECT * FROM material_batches WHERE id = ?", batch.id);
}
async function pickBatch(db: D1Database, userId: string, materialId: string, qty: number, batchId?: string | null, projectId?: string | null) {
  if (batchId) return own(db, "material_batches", userId, batchId, "Партия");
  const batches = await all(db, "SELECT * FROM material_batches WHERE user_id=? AND material_id=? ORDER BY purchased_at, created_at", userId, materialId);
  let bestBatch: any = null;
  let bestAvail = -1;
  for (const b of batches) {
    const avail = (await actualStock(db, userId, materialId, b.id)) - (await reservedStock(db, userId, materialId, b.id, projectId || undefined));
    if (avail >= qty) return b;
    if (avail > bestAvail) { bestAvail = avail; bestBatch = b; }
  }
  return bestBatch || batches[0] || null;
}
async function createReservation(db: D1Database, userId: string, body: any) {
  const material = await getMaterial(db, userId, body.material_id);
  checkUnit(material, body.unit);
  const qty = Number(body.qty);
  if (!(qty > 0)) throw err("invalid_quantity", "Количество резерва должно быть положительным");
  if (body.batch_id) await own(db, "material_batches", userId, body.batch_id, "Партия");
  const free = await freeStock(db, userId, material.id, body.batch_id || null);
  if (qty > free) throw err("insufficient_free_stock", `Свободного остатка недостаточно: доступно ${free} ${body.unit}`);
  let resolvedBatchId: string | null = body.batch_id || null;
  if (!resolvedBatchId) {
    const fifoBatches = await all(
      db,
      "SELECT * FROM material_batches WHERE user_id=? AND material_id=? ORDER BY purchased_at, created_at",
      userId, material.id,
    );
    for (const b of fifoBatches) {
      if ((await freeStock(db, userId, material.id, b.id)) >= qty) {
        resolvedBatchId = b.id;
        break;
      }
    }
  }
  if (body.cut_id) {
    const cut = await own(db, "fabric_cuts", userId, body.cut_id, "Отрез");
    if (body.unit === "m" && Math.round(qty * 1000) > cut.remaining_length_mm) {
      throw err("invalid_fabric_cut", "Отрез короче необходимого количества");
    }
  }
  const res = await insert(db, "stock_reservations", {
    id: uuid(), user_id: userId, material_id: material.id, batch_id: resolvedBatchId,
    cut_id: body.cut_id || null, project_id: body.project_id,
    project_material_id: body.project_material_id || null, qty, unit: body.unit,
    status: "active", created_at: nowISO(), updated_at: nowISO(),
  });
  await addMovement(db, {
    user_id: userId, material_id: material.id, batch_id: resolvedBatchId,
    cut_id: body.cut_id || null, project_id: body.project_id, type: "reserve",
    qty, unit: body.unit, comment: "Резервирование",
  });
  return one(db, "SELECT * FROM stock_reservations WHERE id = ?", res.id);
}
async function releaseReservation(db: D1Database, res: any) {
  if (res.status !== "active") return;
  await updateById(db, "stock_reservations", res.id, { status: "released", updated_at: nowISO() });
  await addMovement(db, {
    user_id: res.user_id, material_id: res.material_id, batch_id: res.batch_id,
    cut_id: res.cut_id, project_id: res.project_id, type: "release_reserve",
    qty: Number(res.qty), unit: res.unit, comment: "Освобождение резерва",
  });
}
async function consumeMaterial(db: D1Database, userId: string, project: any, body: any) {
  const material = await getMaterial(db, userId, body.material_id);
  const unit = body.unit || material.base_unit;
  checkUnit(material, unit);
  const qty = Number(body.actual_qty);
  if (!(qty > 0)) throw err("invalid_quantity", "Количество расхода должно быть положительным");
  if (body.idempotency_key) {
    const ex = await one(db, "SELECT * FROM material_consumptions WHERE user_id=? AND idempotency_key=?", userId, body.idempotency_key);
    if (ex) return ex;
  }
  const batch = await pickBatch(db, userId, material.id, qty, body.batch_id || null, project.id);
  const actual = await actualStock(db, userId, material.id, batch?.id || null);
  if (qty > actual) throw err("insufficient_stock", `Фактического остатка недостаточно: доступно ${actual} ${unit}`);
  const reservedOther = await reservedStock(db, userId, material.id, batch?.id || null, project.id);
  if (qty > actual - reservedOther) throw err("insufficient_free_stock", "Часть материала зарезервирована под другое изделие");
  let usedCutId = body.cut_id || null;
  if (usedCutId) {
    const cut = await own(db, "fabric_cuts", userId, usedCutId, "Отрез");
    if (unit === "m") {
      const needMm = Math.round(qty * 1000);
      if (needMm > cut.remaining_length_mm) throw err("invalid_fabric_cut", "Расход превышает длину выбранного отреза");
      const remaining = cut.remaining_length_mm - needMm;
      await updateById(db, "fabric_cuts", cut.id, {
        remaining_length_mm: Math.max(0, remaining),
        status: remaining <= 0 ? "consumed" : "active", version: Number(cut.version || 1) + 1,
      });
    }
  } else if (material.material_type === "fabric" && unit === "m") {
    const needMm = Math.round(qty * 1000);
    const activeCuts = await all(db, "SELECT * FROM fabric_cuts WHERE user_id=? AND material_id=? AND status='active'", userId, material.id);
    if (activeCuts.length === 1 && Number(activeCuts[0].remaining_length_mm) >= needMm) {
      const cut = activeCuts[0];
      const remaining = cut.remaining_length_mm - needMm;
      usedCutId = cut.id;
      await updateById(db, "fabric_cuts", cut.id, {
        remaining_length_mm: Math.max(0, remaining),
        status: remaining <= 0 ? "consumed" : "active", version: Number(cut.version || 1) + 1,
      });
    }
  }
  const cons = await insert(db, "material_consumptions", {
    id: uuid(), user_id: userId, project_id: project.id,
    project_material_id: body.project_material_id || null, material_id: material.id,
    batch_id: batch?.id || null, cut_id: usedCutId, actual_qty: qty,
    waste_qty: Number(body.waste_qty || 0), unit,
    unit_cost_snapshot: batch?.unit_cost ?? null, currency: batch?.currency || "KZT",
    idempotency_key: body.idempotency_key || null, created_at: nowISO(),
  });
  await addMovement(db, {
    user_id: userId, material_id: material.id, batch_id: batch?.id || null,
    cut_id: usedCutId, project_id: project.id, type: "consumption", qty, unit,
    unit_cost_snapshot: batch?.unit_cost ?? null, currency: batch?.currency || "KZT",
    comment: "Фактический расход",
    idempotency_key: body.idempotency_key ? `cons:${body.idempotency_key}` : null,
  }).catch(async (e) => {
    if (body.idempotency_key && e instanceof ApiError && e.code === "duplicate_operation") return;
    throw e;
  });
  // уменьшаем собственный резерв
  let remaining = qty;
  const reservations = await all(db, "SELECT * FROM stock_reservations WHERE user_id=? AND project_id=? AND status='active'", userId, project.id);
  for (const res of reservations) {
    if (remaining <= 0) break;
    if (res.material_id !== material.id) continue;
    if (batch && res.batch_id && res.batch_id !== batch.id) continue;
    const take = Math.min(remaining, Number(res.qty));
    const left = Number(res.qty) - take;
    remaining -= take;
    await updateById(db, "stock_reservations", res.id, {
      qty: left, status: left <= 0 ? "fulfilled" : "active", updated_at: nowISO(),
    });
  }
  return one(db, "SELECT * FROM material_consumptions WHERE id = ?", cons.id);
}

/* ---------------- таймер и себестоимость ---------------- */
function elapsedSeconds(s: any, nowMs = Date.now()): number {
  if (s.status === "completed") return Number(s.duration_seconds || s.accumulated_seconds || 0);
  let total = Number(s.accumulated_seconds || 0);
  if (s.status === "running" && s.started_at) {
    total += Math.max(0, Math.floor((nowMs - Date.parse(s.started_at)) / 1000));
  }
  return total;
}
async function activeSession(db: D1Database, userId: string) {
  return one(db, "SELECT * FROM work_sessions WHERE user_id=? AND status IN ('running','paused')", userId);
}
async function projectCost(db: D1Database, userId: string, project: any): Promise<any> {
  const settings = await one(db, "SELECT * FROM user_settings WHERE user_id=?", userId);
  let unknown = false;
  let plannedMaterials = 0;
  const plannedLines: any[] = [];
  for (const pm of await all(db, "SELECT * FROM project_materials WHERE project_id=?", project.id)) {
    let unitCost = pm.planned_unit_cost;
    if (unitCost === null && pm.batch_id) {
      const b = await one(db, "SELECT * FROM material_batches WHERE id=?", pm.batch_id);
      unitCost = b?.unit_cost ?? null;
    }
    if (unitCost === null && pm.material_id) {
      const activeRes = await one(
        db,
        "SELECT batch_id FROM stock_reservations WHERE user_id=? AND project_material_id=? AND status='active' AND batch_id IS NOT NULL LIMIT 1",
        userId, pm.id,
      );
      if (activeRes?.batch_id) {
        const b = await one(db, "SELECT unit_cost FROM material_batches WHERE id=?", activeRes.batch_id);
        unitCost = b?.unit_cost ?? null;
      }
    }
    if (unitCost === null && pm.material_id) {
      const fifo = await one(
        db,
        "SELECT unit_cost FROM material_batches WHERE user_id=? AND material_id=? AND unit_cost IS NOT NULL ORDER BY purchased_at, created_at LIMIT 1",
        userId, pm.material_id,
      );
      unitCost = fifo?.unit_cost ?? null;
    }
    const qty = Number(pm.planned_qty || 0);
    const total = unitCost === null ? null : round2(qty * Number(unitCost));
    if (total === null) unknown = true; else plannedMaterials += total;
    const matName = pm.temp_name || (pm.material_id ? (await one(db, "SELECT name FROM materials WHERE id=?", pm.material_id))?.name : "") || "Материал";
    plannedLines.push({ name: matName, qty, unit: pm.unit, unit_cost: unitCost, total, project_material_id: pm.id });
  }
  let actualMaterials = 0;
  const actualLines: any[] = [];
  for (const cons of await all(db, "SELECT * FROM material_consumptions WHERE project_id=?", project.id)) {
    const qty = Number(cons.actual_qty || 0);
    const total = cons.unit_cost_snapshot === null ? null : round2(qty * Number(cons.unit_cost_snapshot));
    if (total === null) unknown = true; else actualMaterials += total;
    const name = cons.material_id ? (await one(db, "SELECT name FROM materials WHERE id=?", cons.material_id))?.name || "Материал" : "Материал";
    actualLines.push({ name, qty, unit: cons.unit, unit_cost: cons.unit_cost_snapshot, total, waste_qty: Number(cons.waste_qty || 0) });
  }
  let actualSeconds = 0;
  let labor = 0;
  for (const s of await all(db, "SELECT * FROM work_sessions WHERE project_id=?", project.id)) {
    const secs = elapsedSeconds(s);
    actualSeconds += secs;
    if (s.hourly_rate === null) { if (secs > 0) unknown = true; }
    else labor += (secs / 3600) * Number(s.hourly_rate);
  }
  let plannedLabor: number | null = null;
  if (project.planned_duration_seconds && project.hourly_rate !== null && project.hourly_rate !== undefined) {
    plannedLabor = round2((Number(project.planned_duration_seconds) / 3600) * Number(project.hourly_rate));
  } else if (project.planned_duration_seconds) unknown = true;
  const expenses = (await all(db, "SELECT * FROM project_expenses WHERE project_id=?", project.id))
    .reduce((sum, e) => sum + Number(e.amount || 0), 0);
  const patternShare = (await all(db, "SELECT * FROM project_patterns WHERE project_id=?", project.id))
    .reduce((sum, p) => sum + Number(p.cost_share || 0), 0);
  let reservedMaterialsValue = 0;
  for (const res of await all(db, "SELECT * FROM stock_reservations WHERE user_id=? AND project_id=? AND status='active'", userId, project.id)) {
    let unitC: number | null = null;
    if (res.batch_id) {
      const b = await one(db, "SELECT unit_cost FROM material_batches WHERE id=?", res.batch_id);
      unitC = b?.unit_cost ?? null;
    }
    if (unitC === null && res.material_id) {
      const fifo = await one(
        db,
        "SELECT unit_cost FROM material_batches WHERE user_id=? AND material_id=? AND unit_cost IS NOT NULL ORDER BY purchased_at, created_at LIMIT 1",
        userId, res.material_id,
      );
      unitC = fifo?.unit_cost ?? null;
    }
    if (unitC !== null) reservedMaterialsValue += Number(res.qty || 0) * Number(unitC);
  }
  const plannedLaborEff = plannedLabor !== null ? plannedLabor : labor;
  const plannedLaborSource = plannedLabor !== null ? "planned" : (labor > 0 ? "actual" : null);
  const actualTotal = round2(actualMaterials + labor + expenses + patternShare);
  const plannedTotal = round2(plannedMaterials + plannedLaborEff + expenses + patternShare);
  return {
    currency: settings?.currency || "KZT",
    has_unknown_costs: unknown,
    planned_materials: round2(plannedMaterials), planned_material_lines: plannedLines,
    planned_labor: plannedLabor, planned_labor_source: plannedLaborSource,
    planned_duration_seconds: project.planned_duration_seconds ?? null,
    planned_total: plannedTotal,
    actual_materials: round2(actualMaterials),
    reserved_materials_value: round2(reservedMaterialsValue),
    actual_material_lines: actualLines,
    actual_duration_seconds: actualSeconds, labor_cost: round2(labor),
    expenses_total: round2(expenses), pattern_cost_share: round2(patternShare),
    actual_total: actualTotal, delta_total: round2(actualTotal - plannedTotal),
  };
}
const TRANSITIONS: Record<string, string[]> = {
  idea: ["planned", "waiting_materials", "in_progress", "cancelled", "archived"],
  planned: ["waiting_materials", "in_progress", "cancelled", "archived", "idea"],
  waiting_materials: ["planned", "in_progress", "cancelled", "archived"],
  in_progress: ["paused", "completed", "cancelled", "archived"],
  paused: ["in_progress", "completed", "cancelled", "archived"],
  completed: ["archived", "in_progress"],
  archived: ["idea", "planned", "in_progress"],
  cancelled: ["idea", "archived"],
};
async function completeProject(db: D1Database, userId: string, project: any, consumptions: any[]) {
  const snap = await one(db, "SELECT * FROM project_cost_snapshots WHERE project_id=?", project.id);
  if (project.status === "completed" && snap) return project;
  const sess = await activeSession(db, userId);
  if (sess && sess.project_id === project.id) {
    throw err("project_has_active_timer", "Завершите или приостановите активную рабочую сессию перед завершением изделия", 409);
  }
  for (const item of consumptions) {
    await consumeMaterial(db, userId, project, item);
  }
  for (const res of await all(db, "SELECT * FROM stock_reservations WHERE user_id=? AND project_id=? AND status='active'", userId, project.id)) {
    await releaseReservation(db, res);
  }
  await updateById(db, "projects", project.id, {
    status: "completed", completed_at: nowISO(), archived: 0, version: Number(project.version || 1) + 1, updated_at: nowISO(),
  });
  const fresh = await one(db, "SELECT * FROM projects WHERE id=?", project.id);
  const cost = await projectCost(db, userId, fresh);
  await insert(db, "project_cost_snapshots", {
    id: uuid(), user_id: userId, project_id: project.id, version_no: 1,
    currency: cost.currency, breakdown: cost, total_cost: cost.actual_total,
    has_unknown_costs: cost.has_unknown_costs, created_at: nowISO(),
  });
  return fresh;
}
async function refreshCostSnapshotIfCompleted(db: D1Database, userId: string, project: any) {
  const existing = await one(db, "SELECT * FROM project_cost_snapshots WHERE project_id=?", project.id);
  if (project.status !== "completed" && !existing) return null;
  const fresh = await one(db, "SELECT * FROM projects WHERE id=?", project.id);
  if (!fresh) return null;
  const cost = await projectCost(db, userId, fresh);
  if (existing) {
    await updateById(db, "project_cost_snapshots", existing.id, {
      currency: cost.currency,
      breakdown: cost,
      total_cost: cost.actual_total,
      has_unknown_costs: cost.has_unknown_costs,
      version_no: Number(existing.version_no || 1) + 1,
    });
    return one(db, "SELECT * FROM project_cost_snapshots WHERE id=?", existing.id);
  }
  return insert(db, "project_cost_snapshots", {
    id: uuid(), user_id: userId, project_id: project.id, version_no: 1,
    currency: cost.currency, breakdown: cost, total_cost: cost.actual_total,
    has_unknown_costs: cost.has_unknown_costs, created_at: nowISO(),
  });
}

/* ---------------- сериализаторы ---------------- */
async function materialExtra(db: D1Database, m: any) {
  // Запросы независимы: идут параллельно, задержка D1 платится один раз, а не восемь
  const [batches, lastUsed, cuts, media, actual, reserved] = await Promise.all([
    all(db, "SELECT * FROM material_batches WHERE material_id=? ORDER BY purchased_at, created_at", m.id),
    one(db, "SELECT MAX(created_at) AS d FROM stock_movements WHERE material_id=? AND type='consumption'", m.id),
    all(db, "SELECT * FROM fabric_cuts WHERE material_id=? AND status='active'", m.id),
    m.primary_media_id ? one(db, "SELECT width, height FROM media_assets WHERE id=?", m.primary_media_id) : Promise.resolve(null),
    actualStock(db, m.user_id, m.id),
    reservedStock(db, m.user_id, m.id),
  ]);
  const batchStocks = await Promise.all(batches.map((b: any) => actualStock(db, m.user_id, m.id, b.id)));
  const pricedInStock = batches
    .filter((b: any, i: number) => b.unit_cost !== null && batchStocks[i] > 0)
    .map((b: any) => Number(b.unit_cost));
  const pricedAll = batches.filter((b: any) => b.unit_cost !== null).map((b: any) => Number(b.unit_cost));
  const priced = pricedInStock.length ? pricedInStock : pricedAll;
  const unitCost = priced.length ? priced[0] : null;
  const minUnitCost = priced.length ? Math.min(...priced) : null;
  const maxUnitCost = priced.length ? Math.max(...priced) : null;
  const dims: any = media ? { primary_media_width: media.width, primary_media_height: media.height } : {};
  return {
    actual_qty: actual,
    reserved_qty: reserved,
    free_qty: actual - reserved,
    unit_cost: unitCost,
    min_unit_cost: minUnitCost,
    max_unit_cost: maxUnitCost, ...dims,
    primary_media_url: mediaUrl(m.primary_media_id),
    cuts, last_used_at: lastUsed?.d || null, batches_count: batches.length,
  };
}
// То же, что materialExtra, но для списка: 7 запросов на весь каталог вместо 6 на каждый материал
async function materialExtrasBulk(db: D1Database, userId: string, rows: any[]): Promise<Map<string, any>> {
  const [batches, lastUsed, cuts, media, moves, reserved, batchMoves] = await Promise.all([
    all(db, "SELECT * FROM material_batches WHERE user_id=? ORDER BY purchased_at, created_at", userId),
    all(db, "SELECT material_id, MAX(created_at) AS d FROM stock_movements WHERE user_id=? AND type='consumption' GROUP BY material_id", userId),
    all(db, "SELECT * FROM fabric_cuts WHERE user_id=? AND status='active'", userId),
    all(db, "SELECT a.id, a.width, a.height FROM media_assets a JOIN materials m ON m.primary_media_id=a.id WHERE m.user_id=?", userId),
    all(db, "SELECT material_id, type, SUM(qty) AS q FROM stock_movements WHERE user_id=? AND type NOT IN ('reserve','release_reserve') GROUP BY material_id, type", userId),
    all(db, "SELECT material_id, SUM(qty) AS q FROM stock_reservations WHERE user_id=? AND status='active' GROUP BY material_id", userId),
    all(db, "SELECT batch_id, type, SUM(qty) AS q FROM stock_movements WHERE user_id=? AND batch_id IS NOT NULL AND type NOT IN ('reserve','release_reserve') GROUP BY batch_id, type", userId),
  ]);
  const group = (list: any[]) => {
    const g = new Map<string, any[]>();
    for (const r of list) { const k = r.material_id; (g.get(k) || g.set(k, []).get(k)!).push(r); }
    return g;
  };
  const bBy = group(batches), cBy = group(cuts), mvBy = group(moves);
  const lastBy = new Map(lastUsed.map((r: any) => [r.material_id, r.d]));
  const resBy = new Map(reserved.map((r: any) => [r.material_id, Number(r.q || 0)]));
  const mediaBy = new Map(media.map((r: any) => [r.id, r]));
  const batchActual = new Map<string, number>();
  for (const r of batchMoves) {
    const sign = ["receipt", "return", "adjustment"].includes(r.type) ? 1 : -1;
    batchActual.set(r.batch_id, (batchActual.get(r.batch_id) || 0) + sign * Number(r.q || 0));
  }
  const out = new Map<string, any>();
  for (const m of rows) {
    const mb = bBy.get(m.id) || [];
    let actual = 0;
    for (const r of mvBy.get(m.id) || []) {
      if (["receipt", "return", "adjustment"].includes(r.type)) actual += Number(r.q); else actual -= Number(r.q);
    }
    const res = resBy.get(m.id) || 0;
    const md = m.primary_media_id ? mediaBy.get(m.primary_media_id) : null;
    const pricedInStock = mb.filter((b: any) => b.unit_cost !== null && (batchActual.get(b.id) || 0) > 0).map((b: any) => Number(b.unit_cost));
    const pricedAll = mb.filter((b: any) => b.unit_cost !== null).map((b: any) => Number(b.unit_cost));
    const priced = pricedInStock.length ? pricedInStock : pricedAll;
    out.set(m.id, {
      actual_qty: actual, reserved_qty: res, free_qty: actual - res,
      unit_cost: priced.length ? priced[0] : null,
      min_unit_cost: priced.length ? Math.min(...priced) : null,
      max_unit_cost: priced.length ? Math.max(...priced) : null,
      ...(md ? { primary_media_width: md.width, primary_media_height: md.height } : {}),
      primary_media_url: mediaUrl(m.primary_media_id),
      cuts: cBy.get(m.id) || [], last_used_at: lastBy.get(m.id) || null, batches_count: mb.length,
    });
  }
  return out;
}
async function projectExtra(db: D1Database, p: any) {
  const sessions = await all(db, "SELECT * FROM work_sessions WHERE project_id=?", p.id);
  const spent = sessions.reduce((sum, s) => sum + elapsedSeconds(s), 0);
  const countRow = await one(db, "SELECT COUNT(*) AS c FROM project_materials WHERE project_id=?", p.id);
  let orderClientName: string | null = null;
  let orderDeadline: string | null = null;
  const link = await one(db, "SELECT order_id FROM order_projects WHERE project_id=?", p.id);
  if (link?.order_id) {
    const ord = await one(db, "SELECT client_name, deadline, archived, status FROM orders WHERE id=? AND user_id=?", link.order_id, p.user_id);
    if (ord && !ord.archived && ord.status !== "cancelled") {
      orderClientName = ord.client_name || null;
      orderDeadline = ord.deadline || null;
    }
  }
  return {
    primary_media_url: mediaUrl(p.primary_media_id),
    total_work_seconds: spent, materials_count: Number(countRow?.c || 0),
    order_client_name: orderClientName, order_deadline: orderDeadline,
  };
}
async function sessionSer(c: any, s: any, userId: string) {
  const project = await one(c.env.DB, "SELECT * FROM projects WHERE id=?", s.project_id);
  const settings = await one(c.env.DB, "SELECT * FROM user_settings WHERE user_id=?", userId);
  const secs = elapsedSeconds(s);
  return {
    ...s, elapsed_seconds: secs,
    labor_cost: s.hourly_rate === null ? null : round2((secs / 3600) * Number(s.hourly_rate)),
    is_long_running: s.status === "running" && secs > Number(settings?.long_session_warn_hours || 8) * 3600,
    project_name: project?.name || "",
    project_media_url: mediaUrl(project?.primary_media_id),
  };
}
async function collectionExtra(db: D1Database, col: any) {
  const items = await all(db, "SELECT * FROM collection_items WHERE collection_id=? ORDER BY sort_order", col.id);
  const thumbs: string[] = [];
  for (const it of items.slice(0, 6)) {
    let mid = it.media_id;
    if (!mid && it.ref_id) {
      const table = it.kind === "material" ? "materials" : it.kind === "project" ? "projects" : it.kind === "pattern" ? "patterns" : null;
      if (table) mid = (await one(db, `SELECT primary_media_id FROM ${table} WHERE id=?`, it.ref_id))?.primary_media_id;
    }
    if (mid) thumbs.push(mediaUrl(mid)!);
  }
  const link = await one(db, "SELECT * FROM pinterest_board_links WHERE user_id=? AND collection_id=? LIMIT 1", col.user_id, col.id);
  return {
    items_count: items.length,
    thumb_urls: thumbs,
    pinterest_link_id: link ? link.id : null,
    pinterest_board_id: link ? link.board_id : null,
    pinterest_board_name: link ? link.board_name : null,
    pinterest_url: link && link.board_url ? String(link.board_url) : null,
    pinterest_auto_sync: link ? Boolean(link.auto_sync) : null,
    pinterest_last_synced_at: link ? (link.last_synced_at || null) : null,
    cover_url: mediaUrl(col.cover_media_id) || thumbs[0] || null,
  };
}
function descendantIds(cats: any[], root: string): Set<string> {
  const ids = new Set([root]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const cat of cats) if (cat.parent_id && ids.has(cat.parent_id) && !ids.has(cat.id)) { ids.add(cat.id); changed = true; }
  }
  return ids;
}

/* ---------------- auth ---------------- */
app.get("/api/v1/health", (c) => c.json({ status: "ok" }));
function normalizeEmail(raw: unknown): string | null {
  if (raw === null || raw === undefined) return null;
  const val = String(raw).trim().toLowerCase();
  if (!val) return null;
  if (!val.includes("@") || !val.split("@").pop()?.includes(".")) {
    throw err("invalid_email", "Некорректный адрес электронной почты");
  }
  return val;
}
app.get("/api/v1/auth/state", async (c) => {
  const row = await one(c.env.DB, "SELECT COUNT(*) AS c FROM users");
  const allowReg = String(c.env.ALLOW_REGISTRATION ?? "true").toLowerCase() !== "false";
  return c.json({
    needs_setup: Number(row?.c || 0) === 0,
    allow_registration: allowReg,
    password_reset_enabled: false,
  });
});
async function registerOrLogin(c: any, mode: "bootstrap" | "register" | "login") {
  const body = await c.req.json();
  const username = String(body.username || "").trim();
  const password = String(body.password || "");
  if (!username || !password) throw err("validation_error", "Укажите логин и пароль", 422);
  const db = c.env.DB as D1Database;
  if (mode === "bootstrap") {
    const count = await one(db, "SELECT COUNT(*) AS c FROM users");
    if (Number(count?.c || 0) > 0) throw err("bootstrap_disabled", "Владелец уже создан", 409);
    if (password.length < 8) throw err("weak_password", "Пароль должен содержать не менее 8 символов");
    const email = normalizeEmail(body.email);
    const user = await insert(db, "users", { id: uuid(), username, email, password_hash: await hashPassword(password), display_name: "", created_at: nowISO() });
    const fresh = await one(db, "SELECT * FROM users WHERE id=?", user.id);
    await seedDefaults(db, fresh.id);
    await issueSession(c, db, fresh.id);
    return c.json({ username, email, needs_setup: false });
  }
  if (mode === "register") {
    const allowReg = String(c.env.ALLOW_REGISTRATION ?? "true").toLowerCase() !== "false";
    if (!allowReg) throw err("registration_disabled", "Регистрация отключена администратором", 403);
    if (username.length < 2) throw err("invalid_username", "Логин должен содержать не менее 2 символов");
    if (password.length < 8) throw err("weak_password", "Пароль должен содержать не менее 8 символов");
    const key = `reg:${c.req.raw.headers.get("cf-connecting-ip") || "local"}`;
    const recent = (loginAttempts.get(key) || []).filter((t) => Date.now() - t < 5 * 60_000);
    if (recent.length >= 10) throw err("too_many_attempts", "Слишком много попыток. Попробуйте позже", 429);
    const email = normalizeEmail(body.email);
    if (await one(db, "SELECT id FROM users WHERE username=?", username)) {
      recent.push(Date.now());
      loginAttempts.set(key, recent);
      throw err("username_taken", "Этот логин уже занят", 409);
    }
    if (email && await one(db, "SELECT id FROM users WHERE email=?", email)) {
      recent.push(Date.now());
      loginAttempts.set(key, recent);
      throw err("email_taken", "Этот email уже используется", 409);
    }
    const user = await insert(db, "users", {
      id: uuid(),
      username,
      email,
      password_hash: await hashPassword(password),
      display_name: String(body.display_name || "").trim(),
      created_at: nowISO(),
    });
    const fresh = await one(db, "SELECT * FROM users WHERE id=?", user.id);
    await seedDefaults(db, fresh.id);
    await issueSession(c, db, fresh.id);
    loginAttempts.delete(key);
    return c.json({ username, email });
  }
  const key = `${c.req.raw.headers.get("cf-connecting-ip") || "local"}:${username}`;
  const recent = (loginAttempts.get(key) || []).filter((t) => Date.now() - t < 5 * 60_000);
  if (recent.length >= 10) throw err("too_many_attempts", "Слишком много попыток входа. Попробуйте позже", 429);
  let user = await one(db, "SELECT * FROM users WHERE username=?", username);
  if (!user && username.includes("@")) {
    user = await one(db, "SELECT * FROM users WHERE email=?", username.toLowerCase());
  }
  if (!user || !(await verifyPassword(user.password_hash, password))) {
    recent.push(Date.now());
    loginAttempts.set(key, recent);
    throw err("invalid_credentials", "Неверный логин или пароль", 401);
  }
  loginAttempts.delete(key);
  await issueSession(c, db, user.id);
  return c.json({ username: user.username });
}
app.post("/api/v1/auth/bootstrap", (c) => registerOrLogin(c, "bootstrap"));
app.post("/api/v1/auth/register", (c) => registerOrLogin(c, "register"));
app.post("/api/v1/auth/login", (c) => registerOrLogin(c, "login"));
app.post("/api/v1/auth/password-reset/request", async () => {
  throw err("smtp_disabled", "Сброс пароля по почте недоступен (SMTP не настроен)", 503);
});
app.post("/api/v1/auth/password-reset/confirm", async (c) => {
  const b = await c.req.json();
  const newPassword = String(b.new_password || "");
  if (newPassword.length < 8) throw err("weak_password", "Пароль должен содержать не менее 8 символов");
  const th = await sha256hex(String(b.token || "").trim());
  const db = c.env.DB as D1Database;
  const rec = await one(db, "SELECT * FROM password_reset_tokens WHERE token_hash=?", th);
  const now = nowISO();
  if (!rec || rec.used_at || rec.expires_at < now) {
    throw err("invalid_token", "Код сброса недействителен или истёк", 400);
  }
  const user = await one(db, "SELECT * FROM users WHERE id=?", rec.user_id);
  if (!user) throw err("not_found", "Пользователь не найден", 404);
  await updateById(db, "users", user.id, { password_hash: await hashPassword(newPassword), version: Number(user.version || 1) + 1 });
  await updateById(db, "password_reset_tokens", rec.id, { used_at: now });
  await run(db, "DELETE FROM user_sessions WHERE user_id=?", user.id);
  await issueSession(c, db, user.id);
  return c.json({ ok: true, username: user.username });
});
app.post("/api/v1/auth/change-password", async (c) => {
  const db = c.env.DB as D1Database;
  const userId = uid(c);
  const b = await c.req.json();
  const user = await one(db, "SELECT * FROM users WHERE id=?", userId);
  if (!user || !(await verifyPassword(user.password_hash, String(b.current_password || "")))) {
    throw err("invalid_credentials", "Текущий пароль неверен", 401);
  }
  const newPassword = String(b.new_password || "");
  if (newPassword.length < 8) throw err("weak_password", "Пароль должен содержать не менее 8 символов");
  await updateById(db, "users", userId, { password_hash: await hashPassword(newPassword), version: Number(user.version || 1) + 1 });
  await run(db, "DELETE FROM user_sessions WHERE user_id=?", userId);
  await issueSession(c, db, userId);
  return c.json({ ok: true });
});
app.post("/api/v1/auth/logout", async (c) => {
  const db = c.env.DB as D1Database;
  const token = getCookie(c, "swatch_session");
  if (token) await run(db, "DELETE FROM user_sessions WHERE token_hash=?", await sha256hex(token));
  deleteCookie(c, "swatch_session", { path: "/" });
  deleteCookie(c, "swatch_csrf", { path: "/" });
  return c.json({ ok: true });
});
app.get("/api/v1/auth/me", async (c) => {
  const userId = uid(c);
  const user = await one(c.env.DB, "SELECT * FROM users WHERE id=?", userId);
  const settings = await one(c.env.DB, "SELECT * FROM user_settings WHERE user_id=?", userId);
  return c.json({ id: user.id, username: user.username, email: user.email || null, display_name: user.display_name, settings: settings || {} });
});
app.get("/api/v1/settings", async (c) => c.json(await one(c.env.DB, "SELECT * FROM user_settings WHERE user_id=?", uid(c))));
app.patch("/api/v1/settings", async (c) => {
  const db = c.env.DB as D1Database;
  const userId = uid(c);
  const body = await c.req.json();
  const settingsPatch: any = {};
  for (const k of ["currency", "timezone", "hourly_rate", "theme", "length_unit", "width_unit", "project_types", "long_session_warn_hours"]) {
    if (body[k] !== undefined) settingsPatch[k] = body[k];
  }
  const userPatch: any = {};
  if (body.display_name !== undefined) userPatch.display_name = body.display_name;
  if (body.email !== undefined) {
    const newEmail = normalizeEmail(body.email);
    if (newEmail) {
      const exists = await one(db, "SELECT id FROM users WHERE email=? AND id<>?", newEmail, userId);
      if (exists) throw err("email_taken", "Этот email уже используется", 409);
    }
    userPatch.email = newEmail;
  }
  if (Object.keys(userPatch).length) await updateById(db, "users", userId, userPatch);
  if (Object.keys(settingsPatch).length) {
    const current = await one(db, "SELECT * FROM user_settings WHERE user_id=?", userId);
    await updateById(db, "user_settings", current.id, { ...settingsPatch, version: Number(current.version || 1) + 1 });
  }
  return c.json(await one(db, "SELECT * FROM user_settings WHERE user_id=?", userId));
});

/* ---------------- словари ---------------- */
app.get("/api/v1/categories", async (c) => {
  const include = c.req.query("include_archived") === "true";
  const rows = await all(c.env.DB,
    `SELECT * FROM categories WHERE user_id=? ${include ? "" : "AND archived=0"} ORDER BY sort_order, name`, uid(c));
  const ids = new Set(rows.map((r: any) => r.id));
  const byParent = new Map<string | null, any[]>();
  for (const r of rows) {
    const key = r.parent_id && ids.has(r.parent_id) ? r.parent_id : null;
    if (!byParent.has(key)) byParent.set(key, []);
    byParent.get(key)!.push(r);
  }
  const ordered: any[] = [];
  const walk = (pid: string | null) => {
    for (const cat of byParent.get(pid) || []) { ordered.push(cat); walk(cat.id); }
  };
  walk(null);
  return c.json(ordered);
});
app.post("/api/v1/categories", async (c) => {
  const b = await c.req.json();
  const row = await insert(c.env.DB, "categories", { id: uuid(), user_id: uid(c), name: String(b.name || "").trim(), parent_id: b.parent_id || null, sort_order: b.sort_order || 0, created_at: nowISO() });
  return c.json(await one(c.env.DB, "SELECT * FROM categories WHERE id=?", row.id));
});
app.patch("/api/v1/categories/:id", async (c) => {
  const row = await own(c.env.DB, "categories", uid(c), c.req.param("id"), "Категория");
  const b = await c.req.json();
  await updateById(c.env.DB, "categories", row.id, { name: String(b.name || row.name).trim(), parent_id: b.parent_id !== undefined ? b.parent_id : row.parent_id, sort_order: b.sort_order ?? row.sort_order, version: Number(row.version || 1) + 1 });
  return c.json(await one(c.env.DB, "SELECT * FROM categories WHERE id=?", row.id));
});
app.delete("/api/v1/categories/:id", async (c) => {
  const row = await own(c.env.DB, "categories", uid(c), c.req.param("id"), "Категория");
  await updateById(c.env.DB, "categories", row.id, { archived: true, version: Number(row.version || 1) + 1 });
  return c.json(await one(c.env.DB, "SELECT * FROM categories WHERE id=?", row.id));
});
app.get("/api/v1/storage-locations", async (c) =>
  c.json(await all(c.env.DB, "SELECT * FROM storage_locations WHERE user_id=? AND archived=0", uid(c))));
app.post("/api/v1/storage-locations", async (c) => {
  const b = await c.req.json();
  const row = await insert(c.env.DB, "storage_locations", { id: uuid(), user_id: uid(c), name: String(b.name || "").trim() });
  return c.json(await one(c.env.DB, "SELECT * FROM storage_locations WHERE id=?", row.id));
});
app.patch("/api/v1/storage-locations/:id", async (c) => {
  const row = await own(c.env.DB, "storage_locations", uid(c), c.req.param("id"), "Место хранения");
  const b = await c.req.json();
  await updateById(c.env.DB, "storage_locations", row.id, { name: String(b.name || row.name).trim() });
  return c.json(await one(c.env.DB, "SELECT * FROM storage_locations WHERE id=?", row.id));
});
app.delete("/api/v1/storage-locations/:id", async (c) => {
  const row = await own(c.env.DB, "storage_locations", uid(c), c.req.param("id"), "Место хранения");
  await updateById(c.env.DB, "storage_locations", row.id, { archived: 1 });
  return c.json({ ok: true });
});
app.get("/api/v1/tags", async (c) => {
  const db = c.env.DB as D1Database; const userId = uid(c);
  const known = new Set<string>((await all(db, "SELECT name FROM tags WHERE user_id=?", userId)).map((t: any) => t.name));
  for (const table of ["materials", "projects", "collections"]) {
    for (const row of await all(db, `SELECT tags FROM ${table} WHERE user_id=?`, userId)) {
      for (const t of row.tags || []) known.add(t);
    }
  }
  return c.json([...known].sort());
});
app.get("/api/v1/work-stages", async (c) =>
  c.json(await all(c.env.DB, "SELECT * FROM work_stages WHERE user_id=? AND archived=0 ORDER BY sort_order", uid(c))));
app.post("/api/v1/work-stages", async (c) => {
  const b = await c.req.json();
  const row = await insert(c.env.DB, "work_stages", { id: uuid(), user_id: uid(c), name: String(b.name || "").trim(), sort_order: b.sort_order || 0 });
  return c.json(await one(c.env.DB, "SELECT * FROM work_stages WHERE id=?", row.id));
});
app.delete("/api/v1/work-stages/:id", async (c) => {
  const row = await own(c.env.DB, "work_stages", uid(c), c.req.param("id"), "Этап");
  await updateById(c.env.DB, "work_stages", row.id, { archived: true });
  return c.json({ ok: true });
});

/* ---------------- материалы ---------------- */
app.get("/api/v1/materials", async (c) => {
  const db = c.env.DB as D1Database; const userId = uid(c);
  const q = (c.req.query("q") || "").toLowerCase();
  const archived = c.req.query("archived") === "true";
  let rows = await all(db, "SELECT * FROM materials WHERE user_id=? AND archived=?", userId, archived ? 1 : 0);
  if (c.req.query("category_id")) {
    const cats = await all(db, "SELECT * FROM categories WHERE user_id=?", userId);
    const ids = descendantIds(cats, c.req.query("category_id")!);
    rows = rows.filter((m) => m.category_id && ids.has(m.category_id));
  }
  if (c.req.query("min_width_mm")) rows = rows.filter((m) => Number(m.width_mm || 0) >= Number(c.req.query("min_width_mm")));
  const sortKey = c.req.query("sort") || "created_desc";
  const needsExtras = ["has_stock", "min_cut_length_mm", "min_price", "max_price"].some((k) => c.req.query(k))
    || !["created_desc", "name"].includes(sortKey);
  if (!needsExtras) {
    const tagQ = c.req.query("tag");
    const list = rows.filter((m) => {
      const hay = [m.name, m.composition, m.fabric_type, m.manufacturer, ...(m.colors || []), ...(m.tags || [])].join(" ").toLowerCase();
      return (!q || hay.includes(q)) && (!tagQ || (m.tags || []).includes(tagQ));
    });
    if (sortKey === "name") {
      list.sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
      const { page, size } = pageParams(c);
      const slice = list.slice((page - 1) * size, page * size);
      const ex = await materialExtrasBulk(db, userId, slice);
      const items = slice.map((m) => ({ ...m, ...ex.get(m.id) }));
      return c.json({ items, total: list.length, page, page_size: size });
    }
    const exMap = await materialExtrasBulk(db, userId, list);
    const merged = list.map((m) => ({ ...m, ...exMap.get(m.id) }));
    merged.sort((a, b) => {
      const stockDiff = (b.actual_qty > 0 ? 1 : 0) - (a.actual_qty > 0 ? 1 : 0);
      if (stockDiff !== 0) return stockDiff;
      const photoDiff = (b.primary_media_id ? 1 : 0) - (a.primary_media_id ? 1 : 0);
      if (photoDiff !== 0) return photoDiff;
      return String(b.created_at).localeCompare(String(a.created_at));
    });
    const { page, size } = pageParams(c);
    return c.json({ items: merged.slice((page - 1) * size, page * size), total: merged.length, page, page_size: size });
  }
  const out: any[] = [];
  const exMap = await materialExtrasBulk(db, userId, rows);
  for (const m of rows) {
    const extra = exMap.get(m.id);
    const hay = [m.name, m.composition, m.fabric_type, m.manufacturer, ...(m.colors || []), ...(m.tags || [])].join(" ").toLowerCase();
    if (q && !hay.includes(q)) continue;
    if (c.req.query("tag") && !(m.tags || []).includes(c.req.query("tag"))) continue;
    if (c.req.query("has_stock") === "true" && extra.actual_qty <= 0) continue;
    if (c.req.query("has_stock") === "false" && extra.actual_qty > 0) continue;
    if (c.req.query("min_cut_length_mm") && !extra.cuts.some((cut: any) => cut.remaining_length_mm >= Number(c.req.query("min_cut_length_mm")))) continue;
    if (c.req.query("min_price") && (extra.unit_cost === null || extra.unit_cost < Number(c.req.query("min_price")))) continue;
    if (c.req.query("max_price") && (extra.unit_cost === null || extra.unit_cost > Number(c.req.query("max_price")))) continue;
    out.push({ ...m, ...extra });
  }
  const sort = c.req.query("sort") || "created_desc";
  const keys: Record<string, (x: any) => any> = {
    created_desc: (x) => x.created_at, name: (x) => x.name.toLowerCase(),
    price: (x) => x.unit_cost ?? -1, qty: (x) => x.actual_qty, last_used: (x) => x.last_used_at || "",
  };
  out.sort((a, b) => {
    if (sort === "created_desc") {
      const stockDiff = (b.actual_qty > 0 ? 1 : 0) - (a.actual_qty > 0 ? 1 : 0);
      if (stockDiff !== 0) return stockDiff;
      const photoDiff = (b.primary_media_id ? 1 : 0) - (a.primary_media_id ? 1 : 0);
      if (photoDiff !== 0) return photoDiff;
      return String(b.created_at).localeCompare(String(a.created_at));
    }
    const ka = keys[sort] ? keys[sort](a) : keys.created_desc(a);
    const kb = keys[sort] ? keys[sort](b) : keys.created_desc(b);
    const cmp = typeof ka === "string" ? ka.localeCompare(String(kb)) : Number(ka) - Number(kb);
    return sort === "name" ? cmp : -cmp;
  });
  return paged(c, out, out.length);
});
app.post("/api/v1/materials/quick", async (c) => {
  const db = c.env.DB as D1Database; const userId = uid(c);
  const b = await c.req.json();
  let unitCost = b.unit_cost ?? null;
  if (unitCost === null && b.total_cost !== undefined && b.total_cost !== null && Number(b.qty) > 0) {
    unitCost = Number(b.total_cost) / Number(b.qty);
  }
  const material = await insert(db, "materials", {
    id: uuid(), user_id: userId, name: String(b.name || "").trim(),
    category_id: b.category_id || null, material_type: b.material_type || "fabric",
    base_unit: b.unit || "m", width_mm: b.width_mm || null, primary_media_id: b.media_id || null,
    created_at: nowISO(), updated_at: nowISO(),
  });
  const fresh = await one(db, "SELECT * FROM materials WHERE id=?", material.id);
  if (Number(b.qty) > 0) {
    let cuts = b.cuts || [];
    if (b.material_type === "fabric" && (b.unit || "m") === "m" && !cuts.length && b.width_mm) {
      cuts = [{ length_mm: Math.round(Number(b.qty) * 1000), width_mm: b.width_mm }];
    }
    await receiveBatch(db, userId, fresh, { qty: b.qty, unit: b.unit || "m", unit_cost: unitCost, cuts });
  }
  const saved = await one(db, "SELECT * FROM materials WHERE id=?", fresh.id);
  return c.json({ ...saved, ...(await materialExtra(db, saved)) });
});
app.post("/api/v1/materials", async (c) => {
  const db = c.env.DB as D1Database; const userId = uid(c);
  const b = await c.req.json();
  const fields = ["name", "category_id", "material_type", "base_unit", "units_per_package", "description", "colors", "tags", "manufacturer", "sku", "storage_location_id", "supplier", "product_url", "notes", "fabric_type", "composition", "width_mm", "density_gm2", "stretch", "stretch_direction", "shrinkage_percent", "repeat_mm", "transparency", "season", "care", "decatized", "cutting_notes", "primary_media_id"];
  const obj: any = { id: uuid(), user_id: userId, created_at: nowISO(), updated_at: nowISO() };
  for (const f of fields) if (b[f] !== undefined) obj[f] = b[f];
  const row = await insert(db, "materials", obj);
  const saved = await one(db, "SELECT * FROM materials WHERE id=?", row.id);
  for (const t of saved.tags || []) {
    const ex = await one(db, "SELECT id FROM tags WHERE user_id=? AND name=?", userId, t);
    if (!ex) await insert(db, "tags", { id: uuid(), user_id: userId, name: t });
  }
  return c.json({ ...saved, ...(await materialExtra(db, saved)) });
});
app.get("/api/v1/materials/:id", async (c) => {
  const db = c.env.DB as D1Database; const userId = uid(c);
  const m = await getMaterial(db, userId, c.req.param("id"));
  const batchesRaw = await all(db, "SELECT * FROM material_batches WHERE material_id=? ORDER BY purchased_at, created_at", m.id);
  const activeRes = await all(db, "SELECT * FROM stock_reservations WHERE user_id=? AND material_id=? AND status='active' AND batch_id IS NOT NULL", userId, m.id);
  const projNameMap = new Map<string, string>();
  const batchResMap = new Map<string, Map<string, number>>();
  for (const r of activeRes) {
    if (!r.batch_id || !r.project_id) continue;
    if (!projNameMap.has(r.project_id)) {
      const pr = await one(db, "SELECT name FROM projects WHERE id=?", r.project_id);
      projNameMap.set(r.project_id, pr?.name || "");
    }
    const pm = batchResMap.get(r.batch_id) || new Map<string, number>();
    pm.set(r.project_id, (pm.get(r.project_id) || 0) + Number(r.qty || 0));
    batchResMap.set(r.batch_id, pm);
  }
  const batches = await Promise.all(batchesRaw.map(async (b: any) => ({
    ...b,
    remaining_qty: await actualStock(db, userId, m.id, b.id),
    reserved_qty: await reservedStock(db, userId, m.id, b.id),
    reserved_projects: Array.from((batchResMap.get(b.id) || new Map()).entries()).map(([project_id, qty]) => ({
      project_id,
      project_name: projNameMap.get(project_id) || "",
      qty,
    })),
  })));
  const cuts = await all(db, "SELECT * FROM fabric_cuts WHERE material_id=?", m.id);
  const media = await all(db, "SELECT * FROM media_assets WHERE user_id=? AND owner_type='material' AND owner_id=? ORDER BY sort_order", userId, m.id);
  const usage = await all(db, "SELECT * FROM stock_movements WHERE material_id=? AND type='consumption' ORDER BY created_at DESC LIMIT 50", m.id);
  return c.json({
    ...m, ...(await materialExtra(db, m)), batches, all_cuts: cuts,
    media: media.map((x: any) => ({ ...x, url: mediaUrl(x.id) })), usage,
  });
});
app.patch("/api/v1/materials/:id", async (c) => {
  const db = c.env.DB as D1Database; const userId = uid(c);
  const m = await getMaterial(db, userId, c.req.param("id"));
  const b = await c.req.json();
  const patch: any = { updated_at: nowISO(), version: Number(m.version || 1) + 1 };
  for (const [k, v] of Object.entries(b)) if (v !== undefined) patch[k] = v;
  await updateById(db, "materials", m.id, patch);
  const saved = await one(db, "SELECT * FROM materials WHERE id=?", m.id);
  return c.json({ ...saved, ...(await materialExtra(db, saved)) });
});
app.post("/api/v1/materials/:id/batches", async (c) => {
  const db = c.env.DB as D1Database; const userId = uid(c);
  const m = await getMaterial(db, userId, c.req.param("id"));
  const batch = await receiveBatch(db, userId, m, await c.req.json());
  return c.json(batch);
});
app.get("/api/v1/materials/:id/batches", async (c) => {
  const m = await getMaterial(c.env.DB, uid(c), c.req.param("id"));
  return c.json(await all(c.env.DB, "SELECT * FROM material_batches WHERE material_id=?", m.id));
});
app.post("/api/v1/materials/:id/cuts", async (c) => {
  const db = c.env.DB as D1Database; const userId = uid(c);
  const m = await getMaterial(db, userId, c.req.param("id"));
  const b = await c.req.json();
  const row = await insert(db, "fabric_cuts", {
    id: uuid(), user_id: userId, material_id: m.id, batch_id: b.batch_id || null,
    length_mm: Number(b.length_mm), width_mm: Number(b.width_mm),
    remaining_length_mm: Number(b.length_mm), is_irregular: !!b.is_irregular,
    description: b.description || "", status: "active", created_at: nowISO(),
  });
  return c.json(await one(db, "SELECT * FROM fabric_cuts WHERE id=?", row.id));
});
app.post("/api/v1/fabric-cuts/:id/split", async (c) => {
  const db = c.env.DB as D1Database; const userId = uid(c);
  const cut = await own(db, "fabric_cuts", userId, c.req.param("id"), "Отрез");
  const b = await c.req.json();
  const newLen = Number(b.new_length_mm || 0);
  if (newLen <= 0 || newLen >= cut.remaining_length_mm) throw err("invalid_fabric_cut", "Некорректная длина новой части отреза");
  await updateById(db, "fabric_cuts", cut.id, { remaining_length_mm: cut.remaining_length_mm - newLen, version: Number(cut.version || 1) + 1 });
  const row = await insert(db, "fabric_cuts", {
    id: uuid(), user_id: userId, material_id: cut.material_id, batch_id: cut.batch_id,
    length_mm: newLen, width_mm: cut.width_mm, remaining_length_mm: newLen,
    is_irregular: cut.is_irregular, description: b.description || cut.description, status: "active", created_at: nowISO(),
  });
  return c.json(await one(db, "SELECT * FROM fabric_cuts WHERE id=?", row.id));
});
app.post("/api/v1/stock-movements/adjustment", async (c) => {
  const db = c.env.DB as D1Database; const userId = uid(c);
  const b = await c.req.json();
  const material = await getMaterial(db, userId, b.material_id);
  checkUnit(material, b.unit);
  const batch = b.batch_id ? await own(db, "material_batches", userId, b.batch_id, "Партия") : null;
  const newQty = (await actualStock(db, userId, material.id, batch?.id || null)) + Number(b.qty_delta);
  if (newQty < 0) throw err("insufficient_stock", "Корректировка уводит остаток в минус");
  const mv = await addMovement(db, {
    user_id: userId, material_id: material.id, batch_id: batch?.id || null, type: "adjustment",
    qty: Number(b.qty_delta), unit: b.unit, comment: b.comment || "", idempotency_key: b.idempotency_key || null,
  });
  return c.json(await one(db, "SELECT * FROM stock_movements WHERE id=?", mv.id));
});
app.get("/api/v1/stock-movements", async (c) => {
  const db = c.env.DB as D1Database; const userId = uid(c);
  let sql = "SELECT * FROM stock_movements WHERE user_id=?";
  const params: any[] = [userId];
  if (c.req.query("material_id")) { sql += " AND material_id=?"; params.push(c.req.query("material_id")); }
  if (c.req.query("project_id")) { sql += " AND project_id=?"; params.push(c.req.query("project_id")); }
  sql += " ORDER BY created_at DESC";
  const rows = await all(db, sql, ...params);
  const enriched = await Promise.all(rows.map(async (r: any) => {
    const mat = r.material_id ? await one(db, "SELECT name FROM materials WHERE id=?", r.material_id) : null;
    const proj = r.project_id ? await one(db, "SELECT name FROM projects WHERE id=?", r.project_id) : null;
    return { ...r, material_name: mat?.name || "", project_name: proj?.name || "" };
  }));
  return paged(c, enriched, enriched.length);
});
app.post("/api/v1/reservations", async (c) => {
  const res = await createReservation(c.env.DB, uid(c), await c.req.json());
  return c.json(res);
});
app.get("/api/v1/reservations", async (c) => {
  const db = c.env.DB as D1Database; const userId = uid(c);
  let sql = "SELECT * FROM stock_reservations WHERE user_id=?";
  const params: any[] = [userId];
  if (c.req.query("project_id")) { sql += " AND project_id=?"; params.push(c.req.query("project_id")); }
  if (c.req.query("status")) { sql += " AND status=?"; params.push(c.req.query("status")); }
  return c.json(await all(db, sql, ...params));
});
app.delete("/api/v1/reservations/:id", async (c) => {
  const db = c.env.DB as D1Database;
  const res = await own(db, "stock_reservations", uid(c), c.req.param("id"), "Резерв");
  await releaseReservation(db, res);
  return c.json(await one(db, "SELECT * FROM stock_reservations WHERE id=?", res.id));
});

/* ---------------- проекты ---------------- */
async function getProject(db: D1Database, userId: string, id: string) {
  return own(db, "projects", userId, id, "Изделие");
}
async function changeProjectStatus(db: D1Database, userId: string, project: any, newStatus: string) {
  if (newStatus === project.status) return project;
  if (!(TRANSITIONS[project.status] || []).includes(newStatus)) {
    throw err("invalid_project_status", `Переход ${project.status} → ${newStatus} запрещён`, 409);
  }
  if (newStatus === "completed") return completeProject(db, userId, project, []);
  if (newStatus === "cancelled") {
    for (const res of await all(db, "SELECT * FROM stock_reservations WHERE user_id=? AND project_id=? AND status='active'", userId, project.id)) {
      await releaseReservation(db, res);
    }
  }
  await updateById(db, "projects", project.id, {
    status: newStatus, archived: newStatus === "archived" ? 1 : 0,
    version: Number(project.version || 1) + 1, updated_at: nowISO(),
  });
  return one(db, "SELECT * FROM projects WHERE id=?", project.id);
}
app.get("/api/v1/projects", async (c) => {
  const db = c.env.DB as D1Database; const userId = uid(c);
  let sql = "SELECT * FROM projects WHERE user_id=?";
  const params: any[] = [userId];
  if (c.req.query("status")) { sql += " AND status=?"; params.push(c.req.query("status")); }
  sql += c.req.query("archived") === "true" ? " AND archived=1" : " AND archived=0";
  sql += " ORDER BY created_at DESC";
  let rows = await all(db, sql, ...params);
  const q = (c.req.query("q") || "").toLowerCase();
  if (q) rows = rows.filter((p) => p.name.toLowerCase().includes(q));
  const { page, size } = pageParams(c);
  const slice = rows.slice((page - 1) * size, page * size);
  const items = await Promise.all(slice.map(async (p) => ({ ...p, ...(await projectExtra(db, p)) })));
  return c.json({ items, total: rows.length, page, page_size: size });
});
app.post("/api/v1/projects", async (c) => {
  const db = c.env.DB as D1Database; const userId = uid(c);
  const b = await c.req.json();
  const settings = await one(db, "SELECT * FROM user_settings WHERE user_id=?", userId);
  const row = await insert(db, "projects", {
    id: uuid(), user_id: userId, name: String(b.name || "").trim(),
    project_type: b.project_type || "Прочее", size: b.size || "", description: b.description || "",
    status: b.status || "idea", planned_deadline: b.planned_deadline || null,
    tags: b.tags || [], notes: b.notes || "",
    hourly_rate: b.hourly_rate ?? settings?.hourly_rate ?? null,
    planned_duration_seconds: b.planned_duration_seconds ?? null,
    primary_media_id: b.primary_media_id || null, created_at: nowISO(), updated_at: nowISO(),
  });
  const saved = await one(db, "SELECT * FROM projects WHERE id=?", row.id);
  return c.json({ ...saved, ...(await projectExtra(db, saved)) });
});
app.get("/api/v1/projects/:id", async (c) => {
  const db = c.env.DB as D1Database; const userId = uid(c);
  const p = await getProject(db, userId, c.req.param("id"));
  const materials: any[] = [];
  for (const pm of await all(db, "SELECT * FROM project_materials WHERE project_id=?", p.id)) {
    const extra: any = {};
    if (pm.material_id) {
      const material = await one(db, "SELECT * FROM materials WHERE id=?", pm.material_id);
      if (material) {
        const me = await materialExtra(db, material);
        Object.assign(extra, {
          material_name: material.name, actual_qty: me.actual_qty, free_qty: me.free_qty,
          reserved_qty: me.reserved_qty, unit_cost: me.unit_cost,
          min_unit_cost: me.min_unit_cost, max_unit_cost: me.max_unit_cost,
          primary_media_url: me.primary_media_url,
        });
      }
    }
    const resRow = await one(db,
      "SELECT COALESCE(SUM(qty),0) AS s FROM stock_reservations WHERE project_id=? AND project_material_id=? AND status='active'",
      p.id, pm.id);
    materials.push({ ...pm, ...extra, reserved_qty: Number(resRow?.s || 0) });
  }
  const sessions = await all(db, "SELECT * FROM work_sessions WHERE project_id=? ORDER BY created_at DESC", p.id);
  const snap = await one(db, "SELECT * FROM project_cost_snapshots WHERE project_id=?", p.id);
  let orderInfo: any = null;
  const link = await one(db, "SELECT * FROM order_projects WHERE project_id=?", p.id);
  if (link) {
    const order = await one(db, "SELECT * FROM orders WHERE id=? AND user_id=?", link.order_id, userId);
    if (order) {
      orderInfo = {
        id: order.id,
        client_name: order.client_name,
        contact: order.contact,
        status: order.status,
        deadline: order.deadline || null,
        total_price: order.total_price !== null && order.total_price !== undefined ? Number(order.total_price) : null,
        prepayment: order.prepayment !== null && order.prepayment !== undefined ? Number(order.prepayment) : null,
        currency: order.currency,
        archived: !!order.archived,
        is_current: !!link.is_current,
      };
    }
  }
  return c.json({
    ...p, ...(await projectExtra(db, p)), materials,
    consumptions: await all(db, "SELECT * FROM material_consumptions WHERE project_id=?", p.id),
    expenses: await all(db, "SELECT * FROM project_expenses WHERE project_id=?", p.id),
    sessions: await Promise.all(sessions.map((s: any) => sessionSer(c, s, userId))),
    journal: await all(db, "SELECT * FROM journal_entries WHERE project_id=? ORDER BY created_at", p.id),
    pattern_links: await all(db, "SELECT * FROM project_patterns WHERE project_id=?", p.id),
    cost_snapshot: snap, cost: await projectCost(db, userId, p),
    order: orderInfo,
  });
});
app.patch("/api/v1/projects/:id", async (c) => {
  const db = c.env.DB as D1Database; const userId = uid(c);
  let p = await getProject(db, userId, c.req.param("id"));
  const b = await c.req.json();
  if (b.status && b.status !== p.status) p = await changeProjectStatus(db, userId, p, b.status);
  const patch: any = { updated_at: nowISO(), version: Number(p.version || 1) + 1 };
  for (const k of ["name", "project_type", "size", "description", "planned_deadline", "tags", "notes", "hourly_rate", "planned_duration_seconds", "primary_media_id", "archived"]) {
    if (b[k] !== undefined) patch[k] = b[k];
  }
  await updateById(db, "projects", p.id, patch);
  const saved = await one(db, "SELECT * FROM projects WHERE id=?", p.id);
  if (b.hourly_rate !== undefined || b.planned_duration_seconds !== undefined) {
    await refreshCostSnapshotIfCompleted(db, userId, saved);
  }
  return c.json({ ...saved, ...(await projectExtra(db, saved)) });
});
app.post("/api/v1/projects/:id/duplicate", async (c) => {
  const db = c.env.DB as D1Database; const userId = uid(c);
  const p = await getProject(db, userId, c.req.param("id"));
  const row = await insert(db, "projects", {
    id: uuid(), user_id: userId, name: `${p.name} (копия)`, project_type: p.project_type,
    size: p.size, description: p.description, status: "idea", tags: p.tags || [], notes: p.notes,
    hourly_rate: p.hourly_rate, planned_duration_seconds: p.planned_duration_seconds,
    primary_media_id: p.primary_media_id, created_at: nowISO(), updated_at: nowISO(),
  });
  for (const pm of await all(db, "SELECT * FROM project_materials WHERE project_id=?", p.id)) {
    await insert(db, "project_materials", {
      id: uuid(), user_id: userId, project_id: row.id, material_id: pm.material_id,
      temp_name: pm.temp_name, planned_qty: pm.planned_qty, unit: pm.unit,
      planned_unit_cost: pm.planned_unit_cost, comment: pm.comment, created_at: nowISO(),
    });
  }
  const saved = await one(db, "SELECT * FROM projects WHERE id=?", row.id);
  return c.json({ ...saved, ...(await projectExtra(db, saved)) });
});
app.post("/api/v1/projects/:id/materials", async (c) => {
  const db = c.env.DB as D1Database; const userId = uid(c);
  const p = await getProject(db, userId, c.req.param("id"));
  const b = await c.req.json();
  const matId = b.material_id || null;
  const incomingQty = Number(b.planned_qty || 0);
  const tempName = String(b.temp_name || "").trim();
  if (matId) {
    const existing = await one(
      db,
      "SELECT * FROM project_materials WHERE project_id=? AND material_id=? LIMIT 1",
      p.id, matId,
    );
    if (existing) {
      const existingQty = Number(existing.planned_qty || 0);
      const ageMs = Date.now() - Date.parse(existing.created_at || "");
      if (existingQty === 0 && incomingQty > 0) {
        await updateById(db, "project_materials", existing.id, {
          planned_qty: incomingQty,
          ...(b.planned_unit_cost !== undefined && b.planned_unit_cost !== null
            ? { planned_unit_cost: b.planned_unit_cost }
            : {}),
        });
        await refreshCostSnapshotIfCompleted(db, userId, p);
        return c.json(await one(db, "SELECT * FROM project_materials WHERE id=?", existing.id));
      }
      if (existingQty === incomingQty && Number.isFinite(ageMs) && ageMs >= 0 && ageMs <= 10_000) {
        return c.json(existing);
      }
      throw err("duplicate_project_material", "Этот материал уже есть в изделии — измените количество через «План»", 409);
    }
  } else if (tempName) {
    const temps = await all(
      db,
      "SELECT * FROM project_materials WHERE project_id=? AND material_id IS NULL",
      p.id,
    );
    const needle = tempName.toLowerCase();
    for (const ex of temps) {
      const ageMs = Date.now() - Date.parse(ex.created_at || "");
      if (String(ex.temp_name || "").trim().toLowerCase() === needle && Number.isFinite(ageMs) && ageMs >= 0 && ageMs <= 10_000) {
        return c.json(ex);
      }
    }
  }
  const row = await insert(db, "project_materials", {
    id: uuid(), user_id: userId, project_id: p.id, material_id: matId,
    batch_id: b.batch_id || null, cut_id: b.cut_id || null, temp_name: tempName,
    planned_qty: incomingQty, unit: b.unit || "m",
    planned_unit_cost: b.planned_unit_cost ?? null, comment: b.comment || "", created_at: nowISO(),
  });
  await refreshCostSnapshotIfCompleted(db, userId, p);
  return c.json(await one(db, "SELECT * FROM project_materials WHERE id=?", row.id));
});
app.patch("/api/v1/projects/:id/materials/:pmId", async (c) => {
  const db = c.env.DB as D1Database; const userId = uid(c);
  const p = await getProject(db, userId, c.req.param("id"));
  const pm = await own(db, "project_materials", userId, c.req.param("pmId"), "Материал изделия");
  if (pm.project_id !== p.id) throw err("not_found", "Материал изделия не найден", 404);
  const b = await c.req.json();
  const patch: any = {};
  for (const k of ["material_id", "batch_id", "cut_id", "temp_name", "planned_qty", "unit", "planned_unit_cost", "comment"]) {
    if (b[k] !== undefined) patch[k] = b[k];
  }
  await updateById(db, "project_materials", pm.id, patch);
  await refreshCostSnapshotIfCompleted(db, userId, p);
  return c.json(await one(db, "SELECT * FROM project_materials WHERE id=?", pm.id));
});
app.delete("/api/v1/projects/:id/materials/:pmId", async (c) => {
  const db = c.env.DB as D1Database; const userId = uid(c);
  const p = await getProject(db, userId, c.req.param("id"));
  const pm = await own(db, "project_materials", userId, c.req.param("pmId"), "Материал изделия");
  if (pm.project_id !== p.id) throw err("not_found", "Материал изделия не найден", 404);
  for (const res of await all(db, "SELECT * FROM stock_reservations WHERE project_material_id=?", pm.id)) {
    if (res.status === "active") await releaseReservation(db, res);
  }
  await run(db, "UPDATE stock_reservations SET project_material_id=NULL WHERE project_material_id=?", pm.id);
  const toRevert: any[] = await all(db, "SELECT * FROM material_consumptions WHERE project_material_id=?", pm.id);
  if (pm.material_id) {
    const otherPm = await one(db, "SELECT id FROM project_materials WHERE project_id=? AND material_id=? AND id<>? LIMIT 1", p.id, pm.material_id, pm.id);
    if (!otherPm) {
      const legacy = await all(db, "SELECT * FROM material_consumptions WHERE project_id=? AND material_id=? AND project_material_id IS NULL", p.id, pm.material_id);
      toRevert.push(...legacy);
    }
  }
  for (const cons of toRevert) {
    const qty = Number(cons.actual_qty || 0);
    if (cons.material_id && qty > 0) {
      await addMovement(db, {
        user_id: userId, material_id: cons.material_id, batch_id: cons.batch_id || null,
        cut_id: cons.cut_id || null, project_id: p.id, type: "return", qty, unit: cons.unit,
        unit_cost_snapshot: cons.unit_cost_snapshot ?? null, currency: cons.currency || "KZT",
        comment: "Возврат при удалении материала из изделия",
      });
      if (cons.cut_id && cons.unit === "m") {
        const cut = await one(db, "SELECT * FROM fabric_cuts WHERE id=? AND user_id=?", cons.cut_id, userId);
        if (cut) {
          const addMm = Math.round(qty * 1000);
          const nextMm = Math.min(Number(cut.length_mm), Number(cut.remaining_length_mm) + addMm);
          await updateById(db, "fabric_cuts", cut.id, {
            remaining_length_mm: nextMm,
            status: nextMm > 0 ? "active" : cut.status,
            version: Number(cut.version || 1) + 1,
          });
        }
      }
    }
    await run(db, "DELETE FROM material_consumptions WHERE id=?", cons.id);
  }
  await run(db, "DELETE FROM project_materials WHERE id=?", pm.id);
  await refreshCostSnapshotIfCompleted(db, userId, p);
  return c.json({ ok: true });
});
app.post("/api/v1/projects/:id/reservations", async (c) => {
  const db = c.env.DB as D1Database; const userId = uid(c);
  const p = await getProject(db, userId, c.req.param("id"));
  const b = await c.req.json();
  return c.json(await createReservation(db, userId, { ...b, project_id: p.id }));
});
app.post("/api/v1/projects/:id/consumptions", async (c) => {
  const db = c.env.DB as D1Database; const userId = uid(c);
  const p = await getProject(db, userId, c.req.param("id"));
  const cons = await consumeMaterial(db, userId, p, await c.req.json());
  await refreshCostSnapshotIfCompleted(db, userId, p);
  return c.json(cons);
});
app.get("/api/v1/projects/:id/consumptions", async (c) => {
  const p = await getProject(c.env.DB, uid(c), c.req.param("id"));
  return c.json(await all(c.env.DB, "SELECT * FROM material_consumptions WHERE project_id=?", p.id));
});
app.post("/api/v1/projects/:id/expenses", async (c) => {
  const db = c.env.DB as D1Database; const userId = uid(c);
  const p = await getProject(db, userId, c.req.param("id"));
  const b = await c.req.json();
  const row = await insert(db, "project_expenses", {
    id: uuid(), user_id: userId, project_id: p.id, name: String(b.name || "").trim(),
    amount: Number(b.amount), currency: b.currency || "KZT", comment: b.comment || "", occurred_at: nowISO(),
  });
  await refreshCostSnapshotIfCompleted(db, userId, p);
  return c.json(await one(db, "SELECT * FROM project_expenses WHERE id=?", row.id));
});
app.delete("/api/v1/projects/:id/expenses/:expId", async (c) => {
  const db = c.env.DB as D1Database; const userId = uid(c);
  const p = await getProject(db, userId, c.req.param("id"));
  const e = await own(db, "project_expenses", userId, c.req.param("expId"), "Расход");
  if (e.project_id !== p.id) throw err("not_found", "Расход не найден", 404);
  await run(db, "DELETE FROM project_expenses WHERE id=?", e.id);
  await refreshCostSnapshotIfCompleted(db, userId, p);
  return c.json({ ok: true });
});
app.get("/api/v1/projects/:id/cost", async (c) => {
  const p = await getProject(c.env.DB, uid(c), c.req.param("id"));
  return c.json(await projectCost(c.env.DB, uid(c), p));
});
app.post("/api/v1/projects/:id/complete", async (c) => {
  const db = c.env.DB as D1Database; const userId = uid(c);
  const p = await getProject(db, userId, c.req.param("id"));
  const b = await c.req.json().catch(() => ({ consumptions: [] }));
  await completeProject(db, userId, p, b.consumptions || []);
  const fresh = await one(db, "SELECT * FROM projects WHERE id=?", p.id);
  const snap = await one(db, "SELECT * FROM project_cost_snapshots WHERE project_id=?", p.id);
  return c.json({ project: { ...fresh, ...(await projectExtra(db, fresh)) }, cost_snapshot: snap });
});
app.post("/api/v1/projects/:id/journal", async (c) => {
  const db = c.env.DB as D1Database; const userId = uid(c);
  const p = await getProject(db, userId, c.req.param("id"));
  const b = await c.req.json();
  const row = await insert(db, "journal_entries", {
    id: uuid(), user_id: userId, project_id: p.id, text: b.text || "", kind: b.kind || "note",
    media_ids: (b.media_ids || []).filter(Boolean), stage_id: b.stage_id || null, created_at: nowISO(),
  });
  return c.json(await one(db, "SELECT * FROM journal_entries WHERE id=?", row.id));
});
app.get("/api/v1/projects/:id/journal", async (c) => {
  const p = await getProject(c.env.DB, uid(c), c.req.param("id"));
  return c.json(await all(c.env.DB, "SELECT * FROM journal_entries WHERE project_id=? ORDER BY created_at", p.id));
});
app.delete("/api/v1/projects/:id/journal/:entryId", async (c) => {
  const db = c.env.DB as D1Database; const userId = uid(c);
  const p = await getProject(db, userId, c.req.param("id"));
  const entry = await own(db, "journal_entries", userId, c.req.param("entryId"), "Запись дневника");
  if (entry.project_id !== p.id) throw err("not_found", "Запись дневника не найдена", 404);
  await run(db, "DELETE FROM journal_entries WHERE id=?", entry.id);
  return c.json({ ok: true });
});
app.post("/api/v1/projects/:id/patterns", async (c) => {
  const db = c.env.DB as D1Database; const userId = uid(c);
  const p = await getProject(db, userId, c.req.param("id"));
  const b = await c.req.json();
  const pattern = await own(db, "patterns", userId, b.pattern_id, "Выкройка");
  const row = await insert(db, "project_patterns", {
    id: uuid(), user_id: userId, project_id: p.id, pattern_id: pattern.id,
    cost_share: b.cost_share !== undefined && b.cost_share !== null ? Number(b.cost_share) : null,
  });
  await refreshCostSnapshotIfCompleted(db, userId, p);
  return c.json(await one(db, "SELECT * FROM project_patterns WHERE id=?", row.id));
});
app.delete("/api/v1/projects/:id/patterns/:linkId", async (c) => {
  const db = c.env.DB as D1Database; const userId = uid(c);
  const p = await getProject(db, userId, c.req.param("id"));
  const link = await own(db, "project_patterns", userId, c.req.param("linkId"), "Привязка выкройки");
  if (link.project_id !== p.id) throw err("not_found", "Привязка выкройки не найдена", 404);
  await run(db, "DELETE FROM project_patterns WHERE id=?", link.id);
  await refreshCostSnapshotIfCompleted(db, userId, p);
  return c.json({ ok: true });
});

/* ---------------- заказы клиентов ---------------- */
const ORDER_STATUSES = new Set(["new", "confirmed", "waiting_materials", "in_work", "ready", "issued", "cancelled"]);
function orderMoney(v: any): number | null {
  if (v === undefined || v === null || v === "") return null;
  const n = Number(String(v).replace(/\s/g, "").replace(",", "."));
  if (!Number.isFinite(n) || n < 0) throw err("invalid_order_price", "Цена и предоплата не могут быть отрицательными", 400);
  return round2(n);
}
async function validateOrder(db: D1Database, userId: string, data: any, currentId: string | null = null) {
  const client = String(data.client_name || "").trim();
  if (!client) throw err("invalid_order", "Укажите имя клиента", 400);
  const status = data.status || "new";
  if (!ORDER_STATUSES.has(status)) throw err("invalid_order_status", `Неизвестный статус заказа: ${status}`, 400);
  const total = orderMoney(data.total_price);
  const prepay = orderMoney(data.prepayment);
  if (total !== null && prepay !== null && prepay > total) {
    throw err("prepayment_exceeds_price", "Предоплата больше цены заказа", 400);
  }
  let currency = String(data.currency || "").toUpperCase();
  if (!currency) {
    const settings = await one(db, "SELECT currency FROM user_settings WHERE user_id=?", userId);
    currency = settings?.currency || "KZT";
  }
  return {
    client_name: client, contact: data.contact || "", description: data.description || "",
    status, deadline: data.deadline || null,
    total_price: total, prepayment: prepay, currency: currency.slice(0, 8), notes: data.notes || "",
  };
}
async function orderProjectLinks(db: D1Database, orderId: string) {
  return all(db, "SELECT * FROM order_projects WHERE order_id=? ORDER BY sort_order, created_at", orderId);
}
async function resolveOrderProjects(db: D1Database, userId: string, data: any,
  currentOrderId: string | null = null, existingIds: string[] = [], existingCurrent: string | null = null) {
  let rawIds: any[] | null = null;
  if (data.project_ids !== undefined && data.project_ids !== null) rawIds = [...data.project_ids];
  else if (data.project_id) rawIds = [data.project_id];
  else if (existingIds.length) rawIds = [...existingIds];
  else rawIds = [];
  if (data.project_id && rawIds && !rawIds.map(String).includes(String(data.project_id))) {
    rawIds.push(data.project_id);
  }
  const ids: string[] = [];
  for (const raw of rawIds) {
    const pid = String(raw || "");
    if (pid && !ids.includes(pid)) ids.push(pid);
  }
  for (const pid of ids) {
    await own(db, "projects", userId, pid, "Изделие");
    const ex = await one(db, "SELECT id FROM order_projects WHERE project_id=? AND order_id<>?", pid, currentOrderId || "");
    if (ex) throw err("order_for_project_exists", "У этого изделия уже есть заказ", 409);
  }
  let current = data.current_project_id ? String(data.current_project_id) : null;
  if (!current && existingCurrent && ids.includes(existingCurrent)) current = existingCurrent;
  if (!current && ids.length) current = ids[0];
  if (current && !ids.includes(current)) {
    throw err("invalid_order_current_project", "Текущее изделие должно быть в списке изделий заказа", 400);
  }
  return { ids, current };
}
async function syncOrderProjects(db: D1Database, userId: string, orderId: string, ids: string[], current: string | null) {
  await run(db, "DELETE FROM order_projects WHERE order_id=?", orderId);
  for (let i = 0; i < ids.length; i++) {
    await insert(db, "order_projects", {
      id: uuid(), user_id: userId, order_id: orderId, project_id: ids[i],
      sort_order: i, is_current: ids[i] === current, created_at: nowISO(),
    });
  }
}
async function orderExtra(db: D1Database, userId: string, o: any) {
  const extra: any = {
    project_id: null, current_project_id: null, project_name: null, project_status: null,
    project_ids: [], projects: [], balance_due: null,
    planned_cost: null, actual_cost: null, profit: null, profit_basis: null, has_unknown_costs: false,
  };
  if (o.total_price !== null && o.total_price !== undefined) {
    extra.balance_due = round2(Number(o.total_price) - Number(o.prepayment || 0));
  }
  const links = await orderProjectLinks(db, o.id);
  let plannedTotal = 0;
  let actualTotal = 0;
  let allSnapshot = links.length > 0;
  const loaded = await Promise.all(links.map(async (link: any) => {
    const p = await one(db, "SELECT * FROM projects WHERE id=? AND user_id=?", link.project_id, userId);
    if (!p) return { link, p: null as any, cost: null as any, snap: null as any };
    const [cost, snap] = await Promise.all([
      projectCost(db, userId, p),
      one(db, "SELECT * FROM project_cost_snapshots WHERE project_id=?", p.id),
    ]);
    return { link, p, cost, snap };
  }));
  for (const { link, p, cost, snap } of loaded) {
    if (!p) { allSnapshot = false; continue; }
    const planned = Number(cost.planned_total || 0);
    const actual = snap ? Number(snap.total_cost || 0) : Number(cost.actual_total || 0);
    plannedTotal += planned;
    actualTotal += actual;
    if (!snap) allSnapshot = false;
    if (cost.has_unknown_costs) extra.has_unknown_costs = true;
    extra.projects.push({
      id: p.id, project_id: p.id, name: p.name, status: p.status,
      is_current: !!link.is_current, sort_order: Number(link.sort_order || 0),
      planned_cost: round2(planned), actual_cost: round2(actual),
      has_snapshot: !!snap, primary_media_url: mediaUrl(p.primary_media_id),
    });
  }
  extra.project_ids = extra.projects.map((p: any) => p.project_id);
  if (extra.projects.length) {
    extra.planned_cost = round2(plannedTotal);
    extra.actual_cost = round2(actualTotal);
    const current = extra.projects.find((p: any) => p.is_current) || extra.projects[0];
    extra.project_id = current.project_id;
    extra.current_project_id = current.project_id;
    extra.project_name = current.name;
    extra.project_status = current.status;
    if (o.total_price !== null && o.total_price !== undefined) {
      extra.profit = round2(Number(o.total_price) - (allSnapshot ? actualTotal : plannedTotal));
      extra.profit_basis = allSnapshot ? "snapshot" : "planned";
    }
  }
  return extra;
}
app.get("/api/v1/orders", async (c) => {
  const db = c.env.DB as D1Database; const userId = uid(c);
  let sql = "SELECT * FROM orders WHERE user_id=?";
  const params: any[] = [userId];
  sql += c.req.query("archived") === "true" ? " AND archived=1" : " AND archived=0";
  if (c.req.query("status")) { sql += " AND status=?"; params.push(c.req.query("status")); }
  sql += " ORDER BY created_at DESC";
  let rows = await all(db, sql, ...params);
  const q = (c.req.query("q") || "").toLowerCase();
  if (q) rows = rows.filter((o) =>
    String(o.client_name || "").toLowerCase().includes(q) ||
    String(o.contact || "").toLowerCase().includes(q) ||
    String(o.description || "").toLowerCase().includes(q));
  const sort = c.req.query("sort") || "created_desc";
  if (sort === "deadline") {
    rows.sort((a: any, b: any) => {
      const da = a.deadline ? Date.parse(a.deadline) : Number.POSITIVE_INFINITY;
      const dbTime = b.deadline ? Date.parse(b.deadline) : Number.POSITIVE_INFINITY;
      if (da !== dbTime) return da - dbTime;
      return Date.parse(b.created_at || "") - Date.parse(a.created_at || "");
    });
  }
  const { page, size } = pageParams(c);
  const slice = rows.slice((page - 1) * size, page * size);
  const items = await Promise.all(slice.map(async (o) => ({ ...o, ...(await orderExtra(db, userId, o)) })));
  return c.json({ items, total: rows.length, page, page_size: size });
});
app.post("/api/v1/orders", async (c) => {
  const db = c.env.DB as D1Database; const userId = uid(c);
  const b = await c.req.json();
  const data = await validateOrder(db, userId, b);
  const { ids, current } = await resolveOrderProjects(db, userId, b);
  const row = await insert(db, "orders", {
    id: uuid(), user_id: userId, ...data, archived: !!b.archived,
    created_at: nowISO(), updated_at: nowISO(),
  });
  await syncOrderProjects(db, userId, row.id, ids, current);
  const saved = await one(db, "SELECT * FROM orders WHERE id=?", row.id);
  return c.json({ ...saved, ...(await orderExtra(db, userId, saved)) });
});
app.get("/api/v1/orders/:id", async (c) => {
  const db = c.env.DB as D1Database; const userId = uid(c);
  const o = await own(db, "orders", userId, c.req.param("id"), "Заказ");
  return c.json({ ...o, ...(await orderExtra(db, userId, o)) });
});
app.patch("/api/v1/orders/:id", async (c) => {
  const db = c.env.DB as D1Database; const userId = uid(c);
  const o = await own(db, "orders", userId, c.req.param("id"), "Заказ");
  const b = await c.req.json();
  const data = await validateOrder(db, userId, { ...o, ...b }, o.id);
  const links = await orderProjectLinks(db, o.id);
  const existingCurrent = links.find((l: any) => l.is_current)?.project_id || null;
  const { ids, current } = await resolveOrderProjects(
    db, userId, b, o.id, links.map((l: any) => l.project_id), existingCurrent);
  const patch: any = { ...data, updated_at: nowISO(), version: Number(o.version || 1) + 1 };
  if (b.archived !== undefined) patch.archived = b.archived;
  await updateById(db, "orders", o.id, patch);
  await syncOrderProjects(db, userId, o.id, ids, current);
  const saved = await one(db, "SELECT * FROM orders WHERE id=?", o.id);
  return c.json({ ...saved, ...(await orderExtra(db, userId, saved)) });
});
app.post("/api/v1/orders/:id/current-project", async (c) => {
  const db = c.env.DB as D1Database; const userId = uid(c);
  const o = await own(db, "orders", userId, c.req.param("id"), "Заказ");
  const b = await c.req.json();
  const target = String(b.project_id || "");
  const link = await one(db, "SELECT * FROM order_projects WHERE order_id=? AND project_id=?", o.id, target);
  if (!link) throw err("not_found", "Изделие не связано с заказом", 404);
  await run(db, "UPDATE order_projects SET is_current=0 WHERE order_id=?", o.id);
  await run(db, "UPDATE order_projects SET is_current=1 WHERE order_id=? AND project_id=?", o.id, target);
  await updateById(db, "orders", o.id, { updated_at: nowISO(), version: Number(o.version || 1) + 1 });
  const saved = await one(db, "SELECT * FROM orders WHERE id=?", o.id);
  return c.json({ ...saved, ...(await orderExtra(db, userId, saved)) });
});
app.delete("/api/v1/orders/:id", async (c) => {
  const db = c.env.DB as D1Database; const userId = uid(c);
  const o = await own(db, "orders", userId, c.req.param("id"), "Заказ");
  await updateById(db, "orders", o.id, { archived: 1, updated_at: nowISO(), version: Number(o.version || 1) + 1 });
  const saved = await one(db, "SELECT * FROM orders WHERE id=?", o.id);
  return c.json({ ...saved, ...(await orderExtra(db, userId, saved)) });
});

/* ---------------- таймер ---------------- */
async function rateFor(db: D1Database, userId: string, project: any, override: any) {
  if (override !== undefined && override !== null) return Number(override);
  if (project.hourly_rate !== null && project.hourly_rate !== undefined) return Number(project.hourly_rate);
  const s = await one(db, "SELECT hourly_rate FROM user_settings WHERE user_id=?", userId);
  return s?.hourly_rate ?? null;
}
async function startSession(db: D1Database, userId: string, project: any, stageId: any, hourlyRate: any) {
  if (await activeSession(db, userId)) throw err("active_session_exists", "Уже есть активная рабочая сессия. Завершите её перед запуском новой.", 409);
  let stageName = "";
  if (stageId) {
    const stage = await one(db, "SELECT * FROM work_stages WHERE id=? AND user_id=?", stageId, userId);
    if (stage) stageName = stage.name;
  }
  const row = await insert(db, "work_sessions", {
    id: uuid(), user_id: userId, project_id: project.id, stage_id: stageId || null, stage_name: stageName,
    status: "running", started_at: nowISO(), accumulated_seconds: 0,
    hourly_rate: await rateFor(db, userId, project, hourlyRate), source: "timer",
    created_at: nowISO(), updated_at: nowISO(),
  });
  if (["idea", "planned", "waiting_materials", "paused"].includes(project.status)) {
    await updateById(db, "projects", project.id, { status: "in_progress", updated_at: nowISO() });
  }
  return one(db, "SELECT * FROM work_sessions WHERE id=?", row.id);
}
async function completeSessionRow(db: D1Database, s: any) {
  if (s.status === "completed") return s;
  const secs = elapsedSeconds(s);
  await updateById(db, "work_sessions", s.id, {
    status: "completed", duration_seconds: secs, accumulated_seconds: secs,
    started_at: null, ended_at: nowISO(), updated_at: nowISO(), version: Number(s.version || 1) + 1,
  });
  return one(db, "SELECT * FROM work_sessions WHERE id=?", s.id);
}
app.get("/api/v1/work-sessions/active", async (c) => {
  const s = await activeSession(c.env.DB, uid(c));
  return c.json(s ? await sessionSer(c, s, uid(c)) : null);
});
app.get("/api/v1/work-sessions", async (c) => {
  const db = c.env.DB as D1Database; const userId = uid(c);
  let sql = "SELECT * FROM work_sessions WHERE user_id=?";
  const params: any[] = [userId];
  if (c.req.query("project_id")) { sql += " AND project_id=?"; params.push(c.req.query("project_id")); }
  sql += " ORDER BY created_at DESC";
  const rows = await all(db, sql, ...params);
  return c.json(await Promise.all(rows.map((s: any) => sessionSer(c, s, userId))));
});
app.post("/api/v1/work-sessions/start", async (c) => {
  const db = c.env.DB as D1Database; const userId = uid(c);
  const b = await c.req.json();
  const project = await getProject(db, userId, b.project_id);
  const s = await startSession(db, userId, project, b.stage_id || null, b.hourly_rate);
  return c.json(await sessionSer(c, s, userId));
});
app.post("/api/v1/work-sessions/manual", async (c) => {
  const db = c.env.DB as D1Database; const userId = uid(c);
  const b = await c.req.json();
  const project = await getProject(db, userId, b.project_id);
  const secs = Number(b.duration_seconds);
  if (!(secs > 0)) throw err("invalid_duration", "Продолжительность должна быть положительной");
  let stageName = "";
  if (b.stage_id) {
    const stage = await one(db, "SELECT * FROM work_stages WHERE id=? AND user_id=?", b.stage_id, userId);
    if (stage) stageName = stage.name;
  }
  const ended = new Date();
  const started = new Date(ended.getTime() - secs * 1000);
  const row = await insert(db, "work_sessions", {
    id: uuid(), user_id: userId, project_id: project.id, stage_id: b.stage_id || null, stage_name: stageName,
    status: "completed", started_at: started.toISOString(), ended_at: ended.toISOString(),
    accumulated_seconds: secs, duration_seconds: secs,
    hourly_rate: await rateFor(db, userId, project, b.hourly_rate), source: "manual",
    comment: b.comment || "", created_at: nowISO(), updated_at: nowISO(),
  });
  await refreshCostSnapshotIfCompleted(db, userId, project);
  return c.json(await sessionSer(c, await one(db, "SELECT * FROM work_sessions WHERE id=?", row.id), userId));
});
async function ownSession(c: any) {
  return own(c.env.DB, "work_sessions", uid(c), c.req.param("id"), "Рабочая сессия");
}
app.post("/api/v1/work-sessions/:id/pause", async (c) => {
  const db = c.env.DB as D1Database; const s = await ownSession(c);
  if (s.status !== "running") throw err("invalid_session_state", "Сессию можно приостановить только из состояния running", 409);
  await updateById(db, "work_sessions", s.id, {
    accumulated_seconds: elapsedSeconds(s), started_at: null, status: "paused",
    updated_at: nowISO(), version: Number(s.version || 1) + 1,
  });
  return c.json(await sessionSer(c, await one(db, "SELECT * FROM work_sessions WHERE id=?", s.id), uid(c)));
});
app.post("/api/v1/work-sessions/:id/resume", async (c) => {
  const db = c.env.DB as D1Database; const s = await ownSession(c);
  if (s.status !== "paused") throw err("invalid_session_state", "Продолжить можно только приостановленную сессию", 409);
  await updateById(db, "work_sessions", s.id, { started_at: nowISO(), status: "running", updated_at: nowISO(), version: Number(s.version || 1) + 1 });
  return c.json(await sessionSer(c, await one(db, "SELECT * FROM work_sessions WHERE id=?", s.id), uid(c)));
});
app.post("/api/v1/work-sessions/:id/complete", async (c) => {
  const s = await completeSessionRow(c.env.DB, await ownSession(c));
  return c.json(await sessionSer(c, s, uid(c)));
});
app.post("/api/v1/work-sessions/:id/change-stage", async (c) => {
  const db = c.env.DB as D1Database; const userId = uid(c);
  const b = await c.req.json().catch(() => ({}));
  const old = await completeSessionRow(db, await ownSession(c));
  const project = await getProject(db, userId, old.project_id);
  const s = await startSession(db, userId, project, b.stage_id || null, old.hourly_rate);
  return c.json(await sessionSer(c, s, userId));
});
app.patch("/api/v1/work-sessions/:id", async (c) => {
  const db = c.env.DB as D1Database; const s = await ownSession(c);
  if (s.status !== "completed") throw err("invalid_session_state", "Редактировать можно только завершённые сессии", 409);
  const b = await c.req.json();
  const patch: any = { updated_at: nowISO(), version: Number(s.version || 1) + 1 };
  if (b.duration_seconds !== undefined) { patch.duration_seconds = Number(b.duration_seconds); patch.accumulated_seconds = Number(b.duration_seconds); }
  if (b.hourly_rate !== undefined) patch.hourly_rate = b.hourly_rate;
  if (b.comment !== undefined) patch.comment = b.comment;
  if (b.stage_id !== undefined) patch.stage_id = b.stage_id;
  await updateById(db, "work_sessions", s.id, patch);
  const project = await one(db, "SELECT * FROM projects WHERE id=? AND user_id=?", s.project_id, uid(c));
  if (project) await refreshCostSnapshotIfCompleted(db, uid(c), project);
  return c.json(await sessionSer(c, await one(db, "SELECT * FROM work_sessions WHERE id=?", s.id), uid(c)));
});
app.delete("/api/v1/work-sessions/:id", async (c) => {
  const db = c.env.DB as D1Database; const userId = uid(c);
  const s = await ownSession(c);
  await run(db, "DELETE FROM work_sessions WHERE id=?", s.id);
  const project = await one(db, "SELECT * FROM projects WHERE id=? AND user_id=?", s.project_id, userId);
  if (project) await refreshCostSnapshotIfCompleted(db, userId, project);
  return c.json({ ok: true });
});

/* ---------------- подборки ---------------- */
app.get("/api/v1/collections", async (c) => {
  const db = c.env.DB as D1Database;
  const rows = await all(db, "SELECT * FROM collections WHERE user_id=? AND archived=0 ORDER BY created_at DESC", uid(c));
  const out = [];
  for (const col of rows) out.push({ ...col, ...(await collectionExtra(db, col)) });
  return c.json(out);
});
app.post("/api/v1/collections", async (c) => {
  const db = c.env.DB as D1Database;
  const b = await c.req.json();
  const baseTags: string[] = Array.isArray(b.tags) ? b.tags : [];
  const row = await insert(db, "collections", {
    id: uuid(), user_id: uid(c), name: String(b.name || "").trim() || "Идея", description: b.description || "",
    tags: baseTags, cover_media_id: b.cover_media_id || null, created_at: nowISO(), updated_at: nowISO(),
  });
  const saved = await one(db, "SELECT * FROM collections WHERE id=?", row.id);
  return c.json({ ...saved, ...(await collectionExtra(db, saved)) });
});
app.get("/api/v1/collections/:id", async (c) => {
  const db = c.env.DB as D1Database; const userId = uid(c);
  const col = await own(db, "collections", userId, c.req.param("id"), "Подборка");
  const items: any[] = [];
  for (const it of await all(db, "SELECT * FROM collection_items WHERE collection_id=? ORDER BY sort_order", col.id)) {
    let thumb: string | null = null;
    let refName = it.title || "";
    if (it.media_id) thumb = mediaUrl(it.media_id);
    else if (it.ref_id) {
      const table = it.kind === "material" ? "materials" : it.kind === "project" ? "projects" : it.kind === "pattern" ? "patterns" : null;
      if (table) {
        const obj = await one(db, `SELECT * FROM ${table} WHERE id=?`, it.ref_id);
        if (obj) { refName = obj.name || refName; thumb = mediaUrl(obj.primary_media_id); }
      }
    }
    items.push({ ...it, thumb_url: thumb, ref_name: refName });
  }
  return c.json({ ...col, ...(await collectionExtra(db, col)), items });
});
app.patch("/api/v1/collections/:id", async (c) => {
  const db = c.env.DB as D1Database;
  const col = await own(db, "collections", uid(c), c.req.param("id"), "Подборка");
  const b = await c.req.json();
  const nextTags = b.tags !== undefined ? (Array.isArray(b.tags) ? b.tags : []) : (Array.isArray(col.tags) ? col.tags : []);
  const patchData: any = {
    name: b.name !== undefined && String(b.name).trim() ? String(b.name).trim() : col.name,
    description: b.description !== undefined ? b.description : col.description,
    tags: nextTags,
    cover_media_id: b.cover_media_id !== undefined ? b.cover_media_id : col.cover_media_id,
    updated_at: nowISO(),
    version: Number(col.version || 1) + 1,
  };
  if (b.archived !== undefined && b.archived !== null) {
    patchData.archived = b.archived ? 1 : 0;
  }
  await updateById(db, "collections", col.id, patchData);
  const saved = await one(db, "SELECT * FROM collections WHERE id=?", col.id);
  return c.json({ ...saved, ...(await collectionExtra(db, saved)) });
});
app.delete("/api/v1/collections/:id", async (c) => {
  const col = await own(c.env.DB, "collections", uid(c), c.req.param("id"), "Подборка");
  await updateById(c.env.DB, "collections", col.id, { archived: true });
  return c.json({ ok: true });
});
app.post("/api/v1/collections/:id/items", async (c) => {
  const db = c.env.DB as D1Database; const userId = uid(c);
  const col = await own(db, "collections", userId, c.req.param("id"), "Подборка");
  const b = await c.req.json();
  if (b.kind === "material" && b.ref_id) {
    const existing = await one(
      db,
      "SELECT * FROM collection_items WHERE collection_id=? AND kind='material' AND ref_id=? LIMIT 1",
      col.id, b.ref_id,
    );
    if (existing) return c.json(existing);
  }
  const maxRow = await one(db, "SELECT COALESCE(MAX(sort_order),-1) AS m FROM collection_items WHERE collection_id=?", col.id);
  const row = await insert(db, "collection_items", {
    id: uuid(), user_id: userId, collection_id: col.id, kind: b.kind,
    ref_id: b.ref_id || null, media_id: b.media_id || null, url: b.url || "",
    title: b.title || "", text: b.text || "",
    sort_order: b.sort_order !== undefined && b.sort_order !== null ? Number(b.sort_order) : Number(maxRow?.m ?? -1) + 1,
  });
  return c.json(await one(db, "SELECT * FROM collection_items WHERE id=?", row.id));
});
app.patch("/api/v1/collections/:id/reorder", async (c) => {
  const db = c.env.DB as D1Database; const userId = uid(c);
  const col = await own(db, "collections", userId, c.req.param("id"), "Подборка");
  const b = await c.req.json();
  for (let i = 0; i < (b.item_ids || []).length; i++) {
    const it = await own(db, "collection_items", userId, b.item_ids[i], "Элемент");
    if (it.collection_id === col.id) await updateById(db, "collection_items", it.id, { sort_order: i });
  }
  return c.json({ ok: true });
});
app.delete("/api/v1/collections/:id/items/:itemId", async (c) => {
  const db = c.env.DB as D1Database; const userId = uid(c);
  const col = await own(db, "collections", userId, c.req.param("id"), "Подборка");
  const it = await own(db, "collection_items", userId, c.req.param("itemId"), "Элемент");
  if (it.collection_id !== col.id) throw err("not_found", "Элемент не найден", 404);
  await run(db, "DELETE FROM collection_items WHERE id=?", it.id);
  return c.json({ ok: true });
});
/* ---------------- Official Pinterest API v5 OAuth helpers ---------------- */
const PINTEREST_AUTH_URL = "https://www.pinterest.com/oauth/";
const PINTEREST_SCOPES = "user_accounts:read,boards:read,boards:read_secret,pins:read,pins:read_secret";
const PIN_UA = "SwatchAtelier/1.0 (+https://pinterest.com)";
const PIN_IMAGE_KEY_ORDER = ["1200x", "600x", "originals", "400x300"];

function pinConfig(env: Bindings) {
  const clientId = String(env.PINTEREST_CLIENT_ID || "").trim();
  const clientSecret = String(env.PINTEREST_CLIENT_SECRET || "").trim();
  const redirectUri = String(env.PINTEREST_REDIRECT_URI || "").trim();
  const apiBase = String(env.PINTEREST_API_BASE || "https://api.pinterest.com/v5").trim().replace(/\/+$/, "");
  return { clientId, clientSecret, redirectUri, apiBase, configured: Boolean(clientId && clientSecret) };
}
function pinRedirectUri(env: Bindings, reqUrl: string): string {
  const cfg = pinConfig(env);
  if (cfg.redirectUri) return cfg.redirectUri;
  return `${new URL(reqUrl).origin}/api/v1/pinterest/oauth/callback`;
}
function sanitizeReturnTo(raw: string | null | undefined): string {
  const val = String(raw || "").trim();
  if (!val.startsWith("/") || val.startsWith("//")) return "/profile?tab=settings";
  return val.slice(0, 255);
}
function appendQuery(path: string, params: Record<string, string>): string {
  const u = new URL(path, "https://swatch.local");
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  return `${u.pathname}${u.search}${u.hash}`;
}
function isAllowedPinterestUrl(raw: string): boolean {
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== "http:" && u.protocol !== "https:") return false;
    return /^(?:[a-z0-9-]+\.)?pinterest\.[a-z.]+$/i.test(u.hostname.toLowerCase());
  } catch { return false; }
}
function isAllowedPinimgUrl(raw: string): boolean {
  try {
    const u = new URL(raw.trim());
    return u.protocol === "https:" && /^[a-z0-9-]+\.pinimg\.com$/i.test(u.hostname.toLowerCase());
  } catch { return false; }
}
function pinBasicAuth(cfg: ReturnType<typeof pinConfig>): string {
  return `Basic ${btoa(`${cfg.clientId}:${cfg.clientSecret}`)}`;
}
function buildPinAuthUrl(clientId: string, redirectUri: string, state: string): string {
  const qs = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: PINTEREST_SCOPES,
    state,
  });
  return `${PINTEREST_AUTH_URL}?${qs.toString()}`;
}
async function pinApiJson(method: string, url: string, headers: Record<string, string>, body?: string) {
  const resp = await fetch(url, { method, headers, body, signal: AbortSignal.timeout(15_000) });
  const text = await resp.text();
  let data: any = {};
  try { data = text ? JSON.parse(text) : {}; } catch { data = { message: text.slice(0, 300) }; }
  return { status: resp.status, data };
}
async function fetchPinimgSafe(url: string, maxBytes = 10 * 1024 * 1024): Promise<{ buf: Uint8Array; ct: string }> {
  let current = url;
  for (let hop = 0; hop < 5; hop++) {
    if (!isAllowedPinimgUrl(current)) throw err("invalid_image_url", "Разрешены только изображения с pinimg.com", 400);
    const resp = await fetch(current, {
      redirect: "manual",
      headers: { "User-Agent": PIN_UA },
      signal: AbortSignal.timeout(10_000),
    });
    if (resp.status >= 300 && resp.status < 400) {
      const loc = resp.headers.get("location");
      if (!loc) break;
      current = new URL(loc, current).toString();
      continue;
    }
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const ct = resp.headers.get("content-type") || "";
    if (ct && !ct.toLowerCase().startsWith("image/")) throw err("invalid_file", "Ответ сервера не является изображением", 400);
    const arr = new Uint8Array(await resp.arrayBuffer());
    if (arr.length > maxBytes) throw err("file_too_large", "Файл превышает допустимый размер", 400);
    return { buf: arr, ct };
  }
  throw err("invalid_image_url", "Слишком много перенаправлений", 400);
}
async function exchangePinCode(env: Bindings, code: string, redirectUri: string) {
  const cfg = pinConfig(env);
  const body = new URLSearchParams({
    grant_type: "authorization_code",
    code,
    redirect_uri: redirectUri,
    continuous_refresh: "true",
  }).toString();
  const { status, data } = await pinApiJson("POST", `${cfg.apiBase}/oauth/token`, {
    Authorization: pinBasicAuth(cfg),
    "Content-Type": "application/x-www-form-urlencoded",
    "User-Agent": PIN_UA,
  }, body);
  if (status < 200 || status >= 300 || !data?.access_token) {
    throw err("pinterest_oauth_failed", String(data?.message || data?.error_description || "Не удалось получить токен Pinterest").slice(0, 240), 502);
  }
  return data;
}
async function getValidPinAccessToken(env: Bindings, conn: any): Promise<string> {
  const db = env.DB as D1Database;
  const now = Date.now();
  const expMs = conn.token_expires_at ? Date.parse(String(conn.token_expires_at)) : 0;
  if (conn.access_token && expMs > now + 5 * 60_000) return String(conn.access_token);
  const cfg = pinConfig(env);
  if (!cfg.configured) throw err("pinterest_not_configured", "Pinterest OAuth не настроен на сервере", 503);
  if (!conn.refresh_token) {
    await updateById(db, "pinterest_connections", conn.id, { last_error: "Сессия Pinterest истекла — войдите заново", updated_at: nowISO() });
    throw err("pinterest_reauth_required", "Сессия Pinterest истекла — войдите заново", 401);
  }
  const body = new URLSearchParams({
    grant_type: "refresh_token",
    refresh_token: String(conn.refresh_token),
  }).toString();
  const { status, data } = await pinApiJson("POST", `${cfg.apiBase}/oauth/token`, {
    Authorization: pinBasicAuth(cfg),
    "Content-Type": "application/x-www-form-urlencoded",
    "User-Agent": PIN_UA,
  }, body);
  if (status < 200 || status >= 300 || !data?.access_token) {
    await updateById(db, "pinterest_connections", conn.id, { last_error: "Сессия Pinterest истекла — войдите заново", updated_at: nowISO() });
    throw err("pinterest_reauth_required", "Сессия Pinterest истекла — войдите заново", 401);
  }
  const expiresIn = Number(data.expires_in || 2592000);
  const patchConn: Record<string, any> = {
    access_token: String(data.access_token),
    token_expires_at: new Date(now + expiresIn * 1000).toISOString(),
    last_error: "",
    updated_at: nowISO(),
  };
  if (data.refresh_token) patchConn.refresh_token = String(data.refresh_token);
  if (data.refresh_token_expires_in) patchConn.refresh_expires_at = new Date(now + Number(data.refresh_token_expires_in) * 1000).toISOString();
  if (data.scope) patchConn.scopes = String(data.scope).slice(0, 300);
  await updateById(db, "pinterest_connections", conn.id, patchConn);
  return String(data.access_token);
}
function collectPinImageDict(images: any, out: string[], seen: Set<string>) {
  if (!images || typeof images !== "object") return;
  const keys = [...PIN_IMAGE_KEY_ORDER.filter((k) => k in images), ...Object.keys(images).filter((k) => !PIN_IMAGE_KEY_ORDER.includes(k))];
  for (const k of keys) {
    const url = String(images[k]?.url || "").trim();
    if (url && !seen.has(url) && isAllowedPinimgUrl(url)) {
      seen.add(url);
      out.push(url);
    }
  }
}
function extractPinImageUrls(pin: any): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const media = pin?.media;
  if (media && typeof media === "object") {
    collectPinImageDict(media.images, out, seen);
    const cover = String(media.cover_image_url || "").trim();
    if (cover && !seen.has(cover) && isAllowedPinimgUrl(cover)) {
      seen.add(cover);
      out.push(cover);
    }
    if (Array.isArray(media.items) && media.items[0]?.images) {
      collectPinImageDict(media.items[0].images, out, seen);
    }
  }
  return out;
}
function normalizePinBoardUrl(b: any): string {
  const raw = String(b?.url || "").trim();
  if (raw) {
    if (raw.startsWith("/")) return `https://www.pinterest.com${raw}`;
    if (isAllowedPinterestUrl(raw)) return raw;
  }
  const username = String(b?.owner?.username || "").trim();
  return username ? `https://www.pinterest.com/${encodeURIComponent(username)}/` : "";
}
async function serializePinLink(db: D1Database, link: any) {
  const col = await one(db, "SELECT name, archived FROM collections WHERE id=?", link.collection_id);
  return {
    id: link.id,
    board_id: link.board_id,
    board_name: link.board_name,
    board_privacy: link.board_privacy || "PUBLIC",
    board_url: link.board_url || "",
    collection_id: link.collection_id,
    collection_name: col?.name || link.board_name,
    collection_archived: Boolean(col?.archived),
    auto_sync: Boolean(link.auto_sync),
    last_synced_at: link.last_synced_at || null,
    last_sync_count: Number(link.last_sync_count || 0),
    last_error: link.last_error || "",
  };
}
async function syncPinterestBoardLink(env: Bindings, userId: string, conn: any, link: any, limit = 12) {
  const db = env.DB as D1Database;
  const col = await one(db, "SELECT * FROM collections WHERE id=? AND user_id=?", link.collection_id, userId);
  if (!col) throw err("not_found", "Подборка не найдена", 404);
  const cfg = pinConfig(env);
  const accessToken = await getValidPinAccessToken(env, conn);
  const syncedRows = await all(db, "SELECT pin_id FROM pinterest_synced_pins WHERE link_id=?", link.id);
  const syncedIds = new Set<string>(syncedRows.map((r: any) => String(r.pin_id)));
  const existingRows = await all(db, "SELECT url FROM collection_items WHERE collection_id=? AND url<>''", col.id);
  const existingUrls = new Set<string>(existingRows.map((r: any) => String(r.url)));
  const maxRow = await one(db, "SELECT COALESCE(MAX(sort_order),-1) AS m FROM collection_items WHERE collection_id=?", col.id);
  let maxOrder = Number(maxRow?.m ?? -1);

  let added = 0;
  let skipped = 0;
  let hasMore = false;
  let bookmark: string | null = null;
  const maxPages = 6;
  const safeLimit = Math.max(1, Math.min(15, limit));

  for (let p = 0; p < maxPages; p++) {
    const qs = new URLSearchParams({ page_size: "50" });
    if (bookmark) qs.set("bookmark", bookmark);
    const { status, data } = await pinApiJson(
      "GET",
      `${cfg.apiBase}/boards/${encodeURIComponent(String(link.board_id))}/pins?${qs.toString()}`,
      { Authorization: `Bearer ${accessToken}`, "User-Agent": PIN_UA },
    );
    if (status === 401) {
      await updateById(db, "pinterest_connections", conn.id, { last_error: "Сессия Pinterest истекла — войдите заново", updated_at: nowISO() });
      await updateById(db, "pinterest_board_links", link.id, { last_error: "Сессия Pinterest истекла — войдите заново", updated_at: nowISO() });
      throw err("pinterest_reauth_required", "Сессия Pinterest истекла — войдите заново", 401);
    }
    if (status < 200 || status >= 300) {
      const msg = String(data?.message || "Не удалось получить пины доски").slice(0, 240);
      await updateById(db, "pinterest_board_links", link.id, { last_error: msg, updated_at: nowISO() });
      throw err("pinterest_api_error", msg, 502);
    }
    const pins: any[] = Array.isArray(data?.items) ? data.items : [];
    const nextBookmark: string | null = data?.bookmark || null;
    for (let i = 0; i < pins.length; i++) {
      const pin = pins[i];
      if (!pin?.id) continue;
      const pinId = String(pin.id);
      const pinUrl = `https://www.pinterest.com/pin/${pinId}/`;
      if (syncedIds.has(pinId)) { skipped++; continue; }
      if (existingUrls.has(pinUrl)) {
        await insert(db, "pinterest_synced_pins", { id: uuid(), user_id: userId, link_id: link.id, pin_id: pinId, created_at: nowISO() });
        syncedIds.add(pinId);
        skipped++;
        continue;
      }
      if (added >= safeLimit) { hasMore = true; break; }
      const candidates = extractPinImageUrls(pin);
      if (!candidates.length) {
        await insert(db, "pinterest_synced_pins", { id: uuid(), user_id: userId, link_id: link.id, pin_id: pinId, created_at: nowISO() });
        syncedIds.add(pinId);
        skipped++;
        continue;
      }
      let dl: { buf: Uint8Array; ct: string } | null = null;
      for (const cand of candidates) {
        try { dl = await fetchPinimgSafe(cand); break; } catch {}
      }
      if (!dl) { skipped++; continue; }
      const ext = dl.ct.toLowerCase().includes("png") ? ".png" : dl.ct.toLowerCase().includes("webp") ? ".webp" : ".jpg";
      const asset = await saveImageBuffer(env, userId, dl.buf, `pinterest${ext}`, dl.ct, "collection", col.id);
      maxOrder += 1;
      const title = String(pin.title || pin.description || "").trim().slice(0, 200);
      await insert(db, "collection_items", {
        id: uuid(), user_id: userId, collection_id: col.id, kind: "media",
        ref_id: null, media_id: asset.id, url: pinUrl.slice(0, 500),
        title, text: "", sort_order: maxOrder,
      });
      await insert(db, "pinterest_synced_pins", { id: uuid(), user_id: userId, link_id: link.id, pin_id: pinId, created_at: nowISO() });
      syncedIds.add(pinId);
      existingUrls.add(pinUrl);
      if (!col.cover_media_id) {
        await updateById(db, "collections", col.id, { cover_media_id: asset.id });
        col.cover_media_id = asset.id;
      }
      added++;
      if (added >= safeLimit && (i < pins.length - 1 || nextBookmark)) { hasMore = true; break; }
    }
    if (hasMore || !nextBookmark) break;
    if (p === maxPages - 1) { hasMore = true; break; }
    bookmark = nextBookmark;
  }
  const ts = nowISO();
  await updateById(db, "pinterest_board_links", link.id, {
    last_synced_at: ts, last_sync_count: added, last_error: "", updated_at: ts,
  });
  return { link_id: link.id, collection_id: link.collection_id, added, skipped, has_more: hasMore, last_synced_at: ts };
}
async function runScheduledPinterestSync(env: Bindings) {
  const cfg = pinConfig(env);
  if (!cfg.configured) return;
  const db = env.DB as D1Database;
  const rows = await all(
    db,
    `SELECT l.* FROM pinterest_board_links l
     JOIN collections c ON c.id = l.collection_id
     JOIN pinterest_connections pc ON pc.user_id = l.user_id
     WHERE l.auto_sync = 1 AND c.archived = 0
     ORDER BY COALESCE(l.last_synced_at, '') ASC
     LIMIT 3`,
  );
  for (const link of rows) {
    const conn = await one(db, "SELECT * FROM pinterest_connections WHERE user_id=?", link.user_id);
    if (!conn) continue;
    try {
      await syncPinterestBoardLink(env, link.user_id, conn, link, 10);
    } catch (e) {
      await updateById(db, "pinterest_board_links", link.id, { last_error: String(e).slice(0, 240), updated_at: nowISO() });
    }
  }
}
async function saveImageBuffer(env: any, userId: string, buf: Uint8Array, originalName: string, mimeHint: string, ownerType: string | null, ownerId: string | null) {
  const db = env.DB as D1Database;
  const stem = uuid();
  const isPdf = buf.length > 5 && String.fromCharCode(...buf.slice(0, 5)) === "%PDF-";
  let filename: string, thumbFilename: string | null = null, mime: string, kind: string;
  let width: number | null = null, height: number | null = null, sizeBytes = buf.length;
  if (isPdf) {
    filename = `${stem}.pdf`; mime = "application/pdf"; kind = "pdf";
    await env.MEDIA.put(`${userId}/${filename}`, buf, { httpMetadata: { contentType: mime } });
  } else {
    const size = imageSize(buf);
    width = size?.width ?? null; height = size?.height ?? null;
    filename = `${stem}.webp`; thumbFilename = `${stem}_thumb.webp`;
    mime = "image/webp"; kind = "image";
    try {
      const images = env.IMAGES as any;
      const toBytes = async (w: number) => {
        const out = await images.input(new Response(buf).body!).transform({ width: w, fit: "scale-down" }).output({ format: "image/webp", quality: 82 });
        return new Uint8Array(await out.response().arrayBuffer());
      };
      const fullBytes = await toBytes(1600);
      sizeBytes = fullBytes.length;
      await env.MEDIA.put(`${userId}/${filename}`, fullBytes, { httpMetadata: { contentType: mime } });
      const thumbBytes = await toBytes(480);
      await env.MEDIA.put(`${userId}/${thumbFilename}`, thumbBytes, { httpMetadata: { contentType: mime } });
    } catch (e) {
      console.error("images transform failed", String(e));
      mime = mimeHint || "application/octet-stream";
      filename = `${stem}_orig`;
      thumbFilename = null;
      await env.MEDIA.put(`${userId}/${filename}`, buf, { httpMetadata: { contentType: mime } });
    }
  }
  const row = await insert(db, "media_assets", {
    id: uuid(), user_id: userId, filename, thumb_filename: thumbFilename,
    original_name: originalName || "upload", mime, kind, width, height,
    size_bytes: sizeBytes, owner_type: ownerType, owner_id: ownerId,
    sort_order: 0, created_at: nowISO(),
  });
  const asset = await one(db, "SELECT * FROM media_assets WHERE id=?", row.id);
  const table = ownerType === "material" ? "materials" : ownerType === "project" ? "projects" : ownerType === "pattern" ? "patterns" : ownerType === "collection" ? "collections" : null;
  if (table && ownerId) {
    const obj = await one(db, `SELECT * FROM ${table} WHERE id=?`, ownerId);
    if (obj && obj.user_id === userId && !obj.primary_media_id && "primary_media_id" in obj) {
      await updateById(db, table, obj.id, { primary_media_id: asset.id });
    }
  }
  return asset;
}

app.get("/api/v1/pinterest/status", async (c) => {
  const db = c.env.DB as D1Database; const userId = uid(c);
  const cfg = pinConfig(c.env);
  const conn = await one(db, "SELECT * FROM pinterest_connections WHERE user_id=?", userId);
  const rows = await all(db, "SELECT * FROM pinterest_board_links WHERE user_id=? ORDER BY created_at DESC", userId);
  const links = [];
  for (const lk of rows) links.push(await serializePinLink(db, lk));
  return c.json({
    configured: cfg.configured,
    redirect_uri: pinRedirectUri(c.env, c.req.url),
    connected: Boolean(conn),
    username: conn?.pinterest_username || "",
    account_type: conn?.pinterest_account_type || "",
    last_error: conn?.last_error || "",
    links,
  });
});

app.post("/api/v1/pinterest/oauth/start", async (c) => {
  const db = c.env.DB as D1Database; const userId = uid(c);
  const cfg = pinConfig(c.env);
  if (!cfg.configured) {
    throw err("pinterest_not_configured", "Задайте PINTEREST_CLIENT_ID и PINTEREST_CLIENT_SECRET на сервере.", 503);
  }
  const b = await c.req.json().catch(() => ({}));
  await run(db, "DELETE FROM pinterest_oauth_states WHERE expires_at < ?", nowISO());
  const state = (uuid() + uuid()).replace(/-/g, "");
  const returnTo = sanitizeReturnTo(b?.return_to);
  const redirectUri = pinRedirectUri(c.env, c.req.url);
  await insert(db, "pinterest_oauth_states", {
    state, user_id: userId, return_to: returnTo,
    expires_at: new Date(Date.now() + 15 * 60_000).toISOString(),
    created_at: nowISO(),
  });
  return c.json({ authorize_url: buildPinAuthUrl(cfg.clientId, redirectUri, state) });
});

app.get("/api/v1/pinterest/oauth/callback", async (c) => {
  const db = c.env.DB as D1Database;
  const cfg = pinConfig(c.env);
  const code = String(c.req.query("code") || "").trim();
  const state = String(c.req.query("state") || "").trim();
  const oauthError = String(c.req.query("error") || "").trim();
  if (!state) return c.redirect(appendQuery("/profile?tab=settings", { pinterest: "error" }), 302);
  const stateRow = await one(db, "SELECT * FROM pinterest_oauth_states WHERE state=?", state);
  if (!stateRow || String(stateRow.expires_at) < nowISO()) {
    if (stateRow) await run(db, "DELETE FROM pinterest_oauth_states WHERE state=?", state);
    return c.redirect(appendQuery("/profile?tab=settings", { pinterest: "error" }), 302);
  }
  const returnTo = sanitizeReturnTo(stateRow.return_to);
  const targetUserId = String(stateRow.user_id);
  await run(db, "DELETE FROM pinterest_oauth_states WHERE state=?", state);

  const sessCookie = getCookie(c, "swatch_session");
  if (sessCookie) {
    const sess = await one(db, "SELECT * FROM user_sessions WHERE token_hash=?", await sha256hex(sessCookie));
    if (!sess || sess.expires_at < nowISO() || String(sess.user_id) !== targetUserId) {
      return c.redirect(appendQuery(returnTo, { pinterest: "error" }), 302);
    }
  }
  if (oauthError || !code) {
    return c.redirect(appendQuery(returnTo, { pinterest: oauthError === "access_denied" ? "cancelled" : "error" }), 302);
  }
  if (!cfg.configured) return c.redirect(appendQuery(returnTo, { pinterest: "error" }), 302);

  try {
    const redirectUri = pinRedirectUri(c.env, c.req.url);
    const tokens = await exchangePinCode(c.env, code, redirectUri);
    const accessToken = String(tokens.access_token);
    const accRes = await pinApiJson("GET", `${cfg.apiBase}/user_account`, {
      Authorization: `Bearer ${accessToken}`,
      "User-Agent": PIN_UA,
    });
    if (accRes.status < 200 || accRes.status >= 300) throw new Error("account fetch failed");
    const acc = accRes.data || {};
    const now = Date.now();
    const ts = nowISO();
    const expiresAt = new Date(now + Number(tokens.expires_in || 2592000) * 1000).toISOString();
    const refreshExpiresAt = tokens.refresh_token_expires_in
      ? new Date(now + Number(tokens.refresh_token_expires_in) * 1000).toISOString()
      : null;
    const existing = await one(db, "SELECT * FROM pinterest_connections WHERE user_id=?", targetUserId);
    if (existing) {
      const upd: Record<string, any> = {
        pinterest_username: String(acc.username || "").slice(0, 120),
        pinterest_account_type: String(acc.account_type || "").slice(0, 40),
        access_token: accessToken,
        token_expires_at: expiresAt,
        scopes: String(tokens.scope || "").slice(0, 300),
        last_error: "",
        updated_at: ts,
      };
      if (tokens.refresh_token) upd.refresh_token = String(tokens.refresh_token);
      if (refreshExpiresAt) upd.refresh_expires_at = refreshExpiresAt;
      await updateById(db, "pinterest_connections", existing.id, upd);
    } else {
      await insert(db, "pinterest_connections", {
        id: uuid(), user_id: targetUserId,
        pinterest_username: String(acc.username || "").slice(0, 120),
        pinterest_account_type: String(acc.account_type || "").slice(0, 40),
        access_token: accessToken,
        refresh_token: String(tokens.refresh_token || ""),
        token_expires_at: expiresAt,
        refresh_expires_at: refreshExpiresAt,
        scopes: String(tokens.scope || "").slice(0, 300),
        last_error: "",
        created_at: ts,
        updated_at: ts,
      });
    }
    return c.redirect(appendQuery(returnTo, { pinterest: "connected" }), 302);
  } catch {
    return c.redirect(appendQuery(returnTo, { pinterest: "error" }), 302);
  }
});

app.post("/api/v1/pinterest/disconnect", async (c) => {
  const db = c.env.DB as D1Database; const userId = uid(c);
  await run(db, "DELETE FROM pinterest_connections WHERE user_id=?", userId);
  await run(db, "DELETE FROM pinterest_oauth_states WHERE user_id=?", userId);
  return c.json({ ok: true });
});

app.get("/api/v1/pinterest/boards", async (c) => {
  const db = c.env.DB as D1Database; const userId = uid(c);
  const conn = await one(db, "SELECT * FROM pinterest_connections WHERE user_id=?", userId);
  if (!conn) throw err("pinterest_not_connected", "Сначала подключите аккаунт Pinterest", 400);
  const cfg = pinConfig(c.env);
  const token = await getValidPinAccessToken(c.env, conn);
  const boards: any[] = [];
  let bookmark: string | null = null;
  for (let p = 0; p < 5; p++) {
    const qs = new URLSearchParams({ privacy: "ALL", page_size: "100" });
    if (bookmark) qs.set("bookmark", bookmark);
    const { status, data } = await pinApiJson("GET", `${cfg.apiBase}/boards?${qs.toString()}`, {
      Authorization: `Bearer ${token}`, "User-Agent": PIN_UA,
    });
    if (status === 401) throw err("pinterest_reauth_required", "Сессия Pinterest истекла — войдите заново", 401);
    if (status < 200 || status >= 300) {
      throw err("pinterest_api_error", String(data?.message || "Не удалось получить список досок Pinterest").slice(0, 240), 502);
    }
    for (const item of data?.items || []) {
      if (!item?.id) continue;
      let cover = item.media?.image_cover_url || item.media?.pin_thumbnail_urls?.[0] || null;
      if (cover && !isAllowedPinimgUrl(String(cover))) cover = null;
      boards.push({
        id: String(item.id),
        name: String(item.name || "Доска Pinterest").slice(0, 200),
        description: String(item.description || "").slice(0, 400),
        privacy: String(item.privacy || "PUBLIC").toUpperCase(),
        pin_count: Number(item.pin_count || 0),
        cover_url: cover ? String(cover) : null,
        board_url: normalizePinBoardUrl(item),
      });
    }
    bookmark = data?.bookmark || null;
    if (!bookmark) break;
  }
  const linkRows = await all(db, "SELECT * FROM pinterest_board_links WHERE user_id=?", userId);
  const byBoard = new Map<string, any>();
  for (const lk of linkRows) byBoard.set(String(lk.board_id), await serializePinLink(db, lk));
  return c.json(boards.map((b) => {
    const lk = byBoard.get(b.id);
    return {
      ...b,
      linked_collection_id: lk ? lk.collection_id : null,
      link_id: lk ? lk.id : null,
      auto_sync: lk ? lk.auto_sync : false,
      last_synced_at: lk ? lk.last_synced_at : null,
    };
  }));
});

app.post("/api/v1/pinterest/links", async (c) => {
  const db = c.env.DB as D1Database; const userId = uid(c);
  const b = await c.req.json();
  const boardId = String(b.board_id || "").trim().slice(0, 128);
  if (!boardId) throw err("invalid_board", "Не указана доска Pinterest", 400);
  let boardUrl = String(b.board_url || "").trim().slice(0, 500);
  if (boardUrl && !isAllowedPinterestUrl(boardUrl)) boardUrl = "";
  const existing = await one(db, "SELECT * FROM pinterest_board_links WHERE user_id=? AND board_id=?", userId, boardId);
  if (existing) {
    await updateById(db, "pinterest_board_links", existing.id, {
      board_name: String(b.board_name || "").trim().slice(0, 200) || existing.board_name,
      board_privacy: String(b.board_privacy || existing.board_privacy).toUpperCase().slice(0, 32),
      board_url: boardUrl || existing.board_url,
      auto_sync: b.auto_sync === undefined ? existing.auto_sync : Boolean(b.auto_sync),
      updated_at: nowISO(),
    });
    const col = await one(db, "SELECT * FROM collections WHERE id=?", existing.collection_id);
    if (col && col.archived) await updateById(db, "collections", col.id, { archived: 0 });
    const fresh = await one(db, "SELECT * FROM pinterest_board_links WHERE id=?", existing.id);
    return c.json(await serializePinLink(db, fresh));
  }
  const colName = String(b.collection_name || b.board_name || "Доска Pinterest").trim().slice(0, 200);
  const colRow = await insert(db, "collections", {
    id: uuid(), user_id: userId, name: colName, description: "",
    tags: [], cover_media_id: null, created_at: nowISO(), updated_at: nowISO(),
  });
  const linkRow = await insert(db, "pinterest_board_links", {
    id: uuid(), user_id: userId, board_id: boardId,
    board_name: (String(b.board_name || "").trim() || colName).slice(0, 200),
    board_privacy: String(b.board_privacy || "PUBLIC").toUpperCase().slice(0, 32),
    board_url: boardUrl,
    collection_id: colRow.id,
    auto_sync: b.auto_sync === undefined ? true : Boolean(b.auto_sync),
    last_synced_at: null, last_sync_count: 0, last_error: "",
    created_at: nowISO(), updated_at: nowISO(),
  });
  const saved = await one(db, "SELECT * FROM pinterest_board_links WHERE id=?", linkRow.id);
  return c.json(await serializePinLink(db, saved));
});

app.patch("/api/v1/pinterest/links/:linkId", async (c) => {
  const db = c.env.DB as D1Database; const userId = uid(c);
  const link = await own(db, "pinterest_board_links", userId, c.req.param("linkId"), "Привязка доски");
  const b = await c.req.json();
  const patchData: Record<string, any> = { updated_at: nowISO() };
  if (b.auto_sync !== undefined) patchData.auto_sync = Boolean(b.auto_sync);
  await updateById(db, "pinterest_board_links", link.id, patchData);
  const saved = await one(db, "SELECT * FROM pinterest_board_links WHERE id=?", link.id);
  return c.json(await serializePinLink(db, saved));
});

app.delete("/api/v1/pinterest/links/:linkId", async (c) => {
  const db = c.env.DB as D1Database; const userId = uid(c);
  const link = await own(db, "pinterest_board_links", userId, c.req.param("linkId"), "Привязка доски");
  await run(db, "DELETE FROM pinterest_synced_pins WHERE link_id=?", link.id);
  await run(db, "DELETE FROM pinterest_board_links WHERE id=?", link.id);
  return c.json({ ok: true });
});

app.post("/api/v1/pinterest/links/:linkId/sync", async (c) => {
  const db = c.env.DB as D1Database; const userId = uid(c);
  const conn = await one(db, "SELECT * FROM pinterest_connections WHERE user_id=?", userId);
  if (!conn) throw err("pinterest_not_connected", "Сначала подключите аккаунт Pinterest", 400);
  const link = await own(db, "pinterest_board_links", userId, c.req.param("linkId"), "Привязка доски");
  const b = await c.req.json().catch(() => ({}));
  const limit = Math.max(1, Math.min(15, Number(b?.limit || 12)));
  return c.json(await syncPinterestBoardLink(c.env, userId, conn, link, limit));
});

app.post("/api/v1/pinterest/sync-all", async (c) => {
  const db = c.env.DB as D1Database; const userId = uid(c);
  const conn = await one(db, "SELECT * FROM pinterest_connections WHERE user_id=?", userId);
  if (!conn) return c.json({ synced: 0, added: 0, results: [] });
  const b = await c.req.json().catch(() => ({}));
  const force = Boolean(b?.force);
  const nowMs = Date.now();
  const links = await all(db, "SELECT * FROM pinterest_board_links WHERE user_id=? AND auto_sync=1 ORDER BY COALESCE(last_synced_at, '') ASC", userId);
  const results: any[] = [];
  let totalAdded = 0;
  for (const lk of links.slice(0, 3)) {
    const col = await one(db, "SELECT archived FROM collections WHERE id=?", lk.collection_id);
    if (!col || col.archived) continue;
    if (!force && lk.last_synced_at && Date.parse(String(lk.last_synced_at)) > nowMs - 10 * 60_000) continue;
    try {
      const res = await syncPinterestBoardLink(c.env, userId, conn, lk, 10);
      results.push(res);
      totalAdded += Number(res.added || 0);
    } catch (e) {
      const msg = String(e).slice(0, 240);
      await updateById(db, "pinterest_board_links", lk.id, { last_error: msg, updated_at: nowISO() });
      results.push({ link_id: lk.id, error: msg });
    }
  }
  return c.json({ synced: results.length, added: totalAdded, results });
});

app.post("/api/v1/collections/:id/to-project", async (c) => {
  const db = c.env.DB as D1Database; const userId = uid(c);
  const col = await own(db, "collections", userId, c.req.param("id"), "Подборка");
  const settings = await one(db, "SELECT * FROM user_settings WHERE user_id=?", userId);
  const row = await insert(db, "projects", {
    id: uuid(), user_id: userId, name: col.name, description: col.description,
    tags: col.tags || [], primary_media_id: col.cover_media_id, status: "idea",
    hourly_rate: settings?.hourly_rate ?? null, created_at: nowISO(), updated_at: nowISO(),
  });
  const seenMaterialIds = new Set<string>();
  for (const it of await all(db, "SELECT * FROM collection_items WHERE collection_id=? ORDER BY sort_order", col.id)) {
    if (it.kind === "material" && it.ref_id) {
      if (seenMaterialIds.has(it.ref_id)) continue;
      seenMaterialIds.add(it.ref_id);
      const mat = await one(db, "SELECT base_unit FROM materials WHERE id=?", it.ref_id);
      await insert(db, "project_materials", {
        id: uuid(), user_id: userId, project_id: row.id, material_id: it.ref_id,
        planned_qty: 0, unit: mat?.base_unit || "m", created_at: nowISO(),
      });
    }
    if (it.kind === "link" || it.kind === "note") {
      await insert(db, "journal_entries", { id: uuid(), user_id: userId, project_id: row.id, kind: "note", text: it.text || it.url, media_ids: [], created_at: nowISO() });
    }
    if (it.media_id) {
      await insert(db, "journal_entries", { id: uuid(), user_id: userId, project_id: row.id, kind: "photo", text: it.title || "", media_ids: [it.media_id], created_at: nowISO() });
    }
  }
  const saved = await one(db, "SELECT * FROM projects WHERE id=?", row.id);
  return c.json({ ...saved, ...(await projectExtra(db, saved)) });
});

/* ---------------- выкройки ---------------- */
app.get("/api/v1/patterns", async (c) => {
  const db = c.env.DB as D1Database; const userId = uid(c);
  let sql = "SELECT * FROM patterns WHERE user_id=? AND archived=0";
  const params: any[] = [userId];
  if (c.req.query("project_type")) { sql += " AND project_type=?"; params.push(c.req.query("project_type")); }
  const rows = await all(db, sql, ...params);
  return c.json(await Promise.all(rows.map(async (p: any) => {
    const asset = p.primary_media_id ? await one(db, "SELECT kind FROM media_assets WHERE id=?", p.primary_media_id) : null;
    return {
      ...p,
      primary_media_url: mediaUrl(p.primary_media_id),
      primary_media_kind: asset?.kind || null,
      primary_media_content_url: p.primary_media_id ? `/api/v1/media/${p.primary_media_id}/content` : null,
    };
  })));
});
app.post("/api/v1/patterns", async (c) => {
  const db = c.env.DB as D1Database;
  const b = await c.req.json();
  const row = await insert(db, "patterns", {
    id: uuid(), user_id: uid(c), name: String(b.name || "").trim(), project_type: b.project_type || "",
    author: b.author || "", sizes: b.sizes || "", purchase_cost: b.purchase_cost ?? null,
    recommended_usage: b.recommended_usage || "", recommended_width_mm: b.recommended_width_mm ?? null,
    recommended_materials: b.recommended_materials || "", url: b.url || "",
    instructions: b.instructions || "", notes: b.notes || "",
    primary_media_id: b.primary_media_id || null, created_at: nowISO(),
  });
  return c.json(await one(db, "SELECT * FROM patterns WHERE id=?", row.id));
});
app.patch("/api/v1/patterns/:id", async (c) => {
  const db = c.env.DB as D1Database;
  const pat = await own(db, "patterns", uid(c), c.req.param("id"), "Выкройка");
  const b = await c.req.json();
  const patch: any = { version: Number(pat.version || 1) + 1 };
  for (const [k, v] of Object.entries(b)) if (v !== undefined) patch[k] = v;
  await updateById(db, "patterns", pat.id, patch);
  return c.json(await one(db, "SELECT * FROM patterns WHERE id=?", pat.id));
});
app.delete("/api/v1/patterns/:id", async (c) => {
  const pat = await own(c.env.DB, "patterns", uid(c), c.req.param("id"), "Выкройка");
  await updateById(c.env.DB, "patterns", pat.id, { archived: true });
  return c.json({ ok: true });
});

/* ---------------- медиа (R2 + Images) ---------------- */
function imageSize(buf: Uint8Array): { width: number; height: number } | null {
  try {
    if (buf[0] === 0x89 && buf[1] === 0x50) { // PNG
      const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
      return { width: dv.getUint32(16), height: dv.getUint32(20) };
    }
    if (buf[0] === 0xff && buf[1] === 0xd8) { // JPEG
      let i = 2;
      const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
      while (i < buf.length - 9) {
        if (buf[i] !== 0xff) { i++; continue; }
        const marker = buf[i + 1];
        const len = dv.getUint16(i + 2);
        if ([0xc0, 0xc1, 0xc2].includes(marker)) {
          return { height: dv.getUint16(i + 5), width: dv.getUint16(i + 7) };
        }
        i += 2 + len;
      }
    }
    if (buf.length > 24 && String.fromCharCode(...buf.slice(0, 4)) === "RIFF") { // WebP
      const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
      const kind = String.fromCharCode(...buf.slice(12, 16));
      if (kind === "VP8X") return { width: 1 + (buf[24] | (buf[25] << 8) | (buf[26] << 16)), height: 1 + (buf[27] | (buf[28] << 8) | (buf[29] << 16)) };
      if (kind === "VP8 ") return { width: dv.getUint16(26) & 0x3fff, height: dv.getUint16(28) & 0x3fff };
      if (kind === "VP8L") {
        const bits = buf[21] | (buf[22] << 8) | (buf[23] << 16) | (buf[24] << 24);
        return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
      }
    }
  } catch { /* размер необязателен */ }
  return null;
}
app.post("/api/v1/media/upload", async (c) => {
  const userId = uid(c);
  const form = await c.req.formData();
  const file = form.get("file") as File | null;
  if (!file || typeof (file as any).arrayBuffer !== "function") throw err("invalid_file", "Файл не передан");
  const buf = new Uint8Array(await file.arrayBuffer());
  if (buf.length > 20 * 1024 * 1024) throw err("file_too_large", "Файл превышает допустимый размер");
  const ownerType = c.req.query("owner_type") || null;
  const ownerId = c.req.query("owner_id") || null;
  const asset = await saveImageBuffer(c.env, userId, buf, file.name || "upload", file.type || "application/octet-stream", ownerType, ownerId);
  return c.json({ ...asset, url: mediaUrl(asset.id) });
});
app.get("/api/v1/media", async (c) => {
  const db = c.env.DB as D1Database; const userId = uid(c);
  let sql = "SELECT * FROM media_assets WHERE user_id=?";
  const params: any[] = [userId];
  if (c.req.query("owner_type")) { sql += " AND owner_type=?"; params.push(c.req.query("owner_type")); }
  if (c.req.query("owner_id")) { sql += " AND owner_id=?"; params.push(c.req.query("owner_id")); }
  sql += " ORDER BY created_at DESC";
  const rows = await all(db, sql, ...params);
  return c.json(rows.map((r: any) => ({ ...r, url: mediaUrl(r.id) })));
});
app.get("/api/v1/media/:id/content", async (c) => {
  const userId = uid(c);
  const asset = await own(c.env.DB, "media_assets", userId, c.req.param("id"), "Файл");
  const variant = c.req.query("variant") || "full";
  // Старые загрузки лежат без миниатюры (оригинал на 1-5 МБ). Один раз делаем её по запросу и запоминаем.
  let dbg = "";
  if (variant === "thumb" && !asset.thumb_filename && asset.kind === "image") {
    try {
      const orig = await c.env.MEDIA.get(`${userId}/${asset.filename}`);
      if (orig) {
        const out = await (c.env.IMAGES as any).input(orig.body)
          .transform({ width: 480, fit: "scale-down" }).output({ format: "image/webp", quality: 82 });
        const bytes = new Uint8Array(await out.response().arrayBuffer());
        const thumbName = `${String(asset.filename).replace(/\.[^.]+$/, "").replace(/_orig$/, "")}_thumb.webp`;
        await c.env.MEDIA.put(`${userId}/${thumbName}`, bytes, { httpMetadata: { contentType: "image/webp" } });
        await updateById(c.env.DB, "media_assets", asset.id, { thumb_filename: thumbName });
        asset.thumb_filename = thumbName;
      }
    } catch (e) { console.error("lazy thumb failed", String(e)); dbg = String(e).slice(0, 160); }
  }
  const isThumb = variant === "thumb" && !!asset.thumb_filename;
  const key = isThumb ? asset.thumb_filename : asset.filename;
  const obj = await c.env.MEDIA.get(`${userId}/${key}`);
  if (!obj) throw err("not_found", "Файл не найден в хранилище", 404);
  return new Response(obj.body, { headers: { "Content-Type": isThumb ? "image/webp" : asset.mime, "Cache-Control": "private, max-age=31536000, immutable", ...(dbg ? { "X-Thumb-Error": dbg } : {}) } });
});
app.delete("/api/v1/media/:id", async (c) => {
  const db = c.env.DB as D1Database; const userId = uid(c);
  const asset = await own(db, "media_assets", userId, c.req.param("id"), "Файл");
  for (const name of [asset.filename, asset.thumb_filename]) {
    if (name) await c.env.MEDIA.delete(`${userId}/${name}`).catch(() => undefined);
  }
  await run(db, "DELETE FROM media_assets WHERE id=?", asset.id);
  return c.json({ ok: true });
});
app.post("/api/v1/media/reorder", async (c) => {
  const db = c.env.DB as D1Database;
  const b = await c.req.json();
  for (let i = 0; i < (b.ids || []).length; i++) {
    const asset = await own(db, "media_assets", uid(c), b.ids[i], "Файл");
    await updateById(db, "media_assets", asset.id, { sort_order: i });
  }
  return c.json({ ok: true });
});

/* ---------------- покупки ---------------- */
async function deficitItems(db: D1Database, userId: string): Promise<any[]> {
  const byMaterial = new Map<string, any>();
  const byTemp = new Map<string, any>();
  const projects = await all(db,
    "SELECT * FROM projects WHERE user_id=? AND status NOT IN ('completed','cancelled','archived')", userId);
  for (const p of projects) {
    const plannedByMat = new Map<string, { qty: number; unit: string }>();
    for (const pm of await all(db, "SELECT * FROM project_materials WHERE project_id=?", p.id)) {
      const qty = Number(pm.planned_qty || 0);
      if (qty <= 0) continue;
      if (pm.material_id) {
        const cur = plannedByMat.get(pm.material_id) || { qty: 0, unit: pm.unit };
        cur.qty += qty;
        plannedByMat.set(pm.material_id, cur);
      } else if (pm.temp_name) {
        const key = pm.temp_name.trim().toLowerCase();
        const entry = byTemp.get(key) || {
          auto_key: `deficit:temp:${key}`, name: pm.temp_name, material_id: null,
          qty: 0, unit: pm.unit,
          material_type: pm.unit === "m" ? "fabric" : "accessory", width_mm: null as number | null,
          projects: [] as string[], project_id: p.id, _free: 0,
        };
        entry.qty += qty;
        if (!entry.projects.includes(p.name)) entry.projects.push(p.name);
        byTemp.set(key, entry);
      }
    }
    for (const [matId, info] of plannedByMat.entries()) {
      const resRow = await one(db,
        "SELECT COALESCE(SUM(qty),0) AS s FROM stock_reservations WHERE project_id=? AND material_id=? AND status='active'",
        p.id, matId);
      const conRow = await one(db,
        "SELECT COALESCE(SUM(actual_qty),0) AS s FROM material_consumptions WHERE project_id=? AND material_id=?",
        p.id, matId);
      const uncovered = info.qty - Number(resRow?.s || 0) - Number(conRow?.s || 0);
      if (uncovered <= 0) continue;
      const entry = byMaterial.get(matId) || {
        auto_key: `deficit:material:${matId}`, name: "", material_id: matId,
        qty: 0, unit: info.unit, material_type: "fabric", width_mm: null as number | null,
        projects: [] as string[], project_id: p.id, _free: 0,
      };
      const mat = await one(db, "SELECT * FROM materials WHERE id=?", matId);
      entry.name = mat?.name || "Материал";
      entry.unit = mat?.base_unit || info.unit;
      entry.material_type = mat?.material_type || "fabric";
      entry.width_mm = mat?.width_mm ?? null;
      entry.qty += uncovered;
      entry._free = await freeStock(db, userId, matId);
      if (!entry.projects.includes(p.name)) entry.projects.push(p.name);
      byMaterial.set(matId, entry);
    }
  }
  const out: any[] = [];
  for (const e of [...byMaterial.values(), ...byTemp.values()]) {
    const need = e.qty - e._free;
    delete e._free;
    if (need > 0) out.push({ ...e, qty: need, source: "deficit" });
  }
  return out;
}
async function doPurchase(db: D1Database, userId: string, body: any, shoppingItem: any = null) {
  let material = null;
  if (body.material_id) material = await getMaterial(db, userId, body.material_id);
  else {
    const name = String(body.name || shoppingItem?.name || "").trim();
    if (!name) throw err("invalid_purchase", "Укажите название материала");
    material = await one(db, "SELECT * FROM materials WHERE user_id=? AND name=?", userId, name);
    if (!material) {
      const row = await insert(db, "materials", {
        id: uuid(), user_id: userId, name, material_type: body.material_type || "fabric",
        base_unit: body.unit, category_id: body.category_id || null,
        width_mm: body.width_mm || null, created_at: nowISO(), updated_at: nowISO(),
      });
      material = await one(db, "SELECT * FROM materials WHERE id=?", row.id);
    }
    const targetName = String(material.name || "").trim().toLowerCase();
    const activeProjects = await all(db,
      "SELECT id FROM projects WHERE user_id=? AND status NOT IN ('completed','cancelled','archived')", userId);
    for (const p of activeProjects) {
      for (const pm of await all(db, "SELECT * FROM project_materials WHERE project_id=? AND material_id IS NULL", p.id)) {
        if (String(pm.temp_name || "").trim().toLowerCase() === targetName) {
          const patchPm: any = { material_id: material.id };
          if ((pm.planned_unit_cost === null || pm.planned_unit_cost === undefined) && body.unit_cost !== undefined && body.unit_cost !== null) {
            patchPm.planned_unit_cost = body.unit_cost;
          }
          await updateById(db, "project_materials", pm.id, patchPm);
        }
      }
    }
  }
  let cuts: any[] = [];
  if (material.material_type === "fabric" && body.unit === "m" && body.width_mm) {
    cuts = [{ length_mm: Math.round(Number(body.qty) * 1000), width_mm: body.width_mm }];
  }
  const batch = await receiveBatch(db, userId, material, {
    qty: body.qty, unit: body.unit, unit_cost: body.unit_cost ?? null, cuts,
  });
  if (body.project_id && body.reserve_for_project) {
    const pm = await one(db,
      "SELECT id FROM project_materials WHERE project_id=? AND material_id=? LIMIT 1",
      body.project_id, material.id);
    await createReservation(db, userId, {
      project_id: body.project_id, material_id: material.id, qty: body.qty,
      unit: body.unit, batch_id: batch.id, project_material_id: pm?.id || null,
    });
  }
  if (shoppingItem) {
    await updateById(db, "shopping_items", shoppingItem.id, { status: "purchased", version: Number(shoppingItem.version || 1) + 1 });
  }
  return {
    material: await one(db, "SELECT * FROM materials WHERE id=?", material.id),
    batch: await one(db, "SELECT * FROM material_batches WHERE id=?", batch.id),
  };
}
app.get("/api/v1/shopping", async (c) => {
  const db = c.env.DB as D1Database; const userId = uid(c);
  const rows = await all(db, "SELECT * FROM shopping_items WHERE user_id=?", userId);
  return c.json({
    items: rows.map((r: any) => ({ ...r, source: "manual" })),
    deficit: await deficitItems(db, userId),
  });
});
app.post("/api/v1/shopping", async (c) => {
  const b = await c.req.json();
  const row = await insert(c.env.DB, "shopping_items", {
    id: uuid(), user_id: uid(c), name: String(b.name || "").trim(),
    material_id: b.material_id || null, project_id: b.project_id || null,
    qty: b.qty ?? null, unit: b.unit || "m", estimated_cost: b.estimated_cost ?? null,
    store: b.store || "", url: b.url || "", status: "needed", created_at: nowISO(),
  });
  return c.json(await one(c.env.DB, "SELECT * FROM shopping_items WHERE id=?", row.id));
});
app.patch("/api/v1/shopping/:id", async (c) => {
  const db = c.env.DB as D1Database;
  const item = await own(db, "shopping_items", uid(c), c.req.param("id"), "Позиция");
  const b = await c.req.json();
  const patch: any = { version: Number(item.version || 1) + 1 };
  for (const k of ["name", "material_id", "project_id", "qty", "unit", "estimated_cost", "store", "url"]) {
    if (b[k] !== undefined) patch[k] = b[k];
  }
  await updateById(db, "shopping_items", item.id, patch);
  return c.json(await one(db, "SELECT * FROM shopping_items WHERE id=?", item.id));
});
app.delete("/api/v1/shopping/:id", async (c) => {
  const item = await own(c.env.DB, "shopping_items", uid(c), c.req.param("id"), "Позиция");
  await run(c.env.DB, "DELETE FROM shopping_items WHERE id=?", item.id);
  return c.json({ ok: true });
});
app.post("/api/v1/shopping/:id/purchase", async (c) => {
  const db = c.env.DB as D1Database; const userId = uid(c);
  const item = await own(db, "shopping_items", userId, c.req.param("id"), "Позиция");
  const result = await doPurchase(db, userId, await c.req.json(), item);
  return c.json({ ...result, shopping_item: await one(db, "SELECT * FROM shopping_items WHERE id=?", item.id) });
});
app.post("/api/v1/shopping/purchase-deficit", async (c) => {
  const result = await doPurchase(c.env.DB, uid(c), await c.req.json());
  return c.json(result);
});

/* ---------------- статистика ---------------- */
app.get("/api/v1/analytics", async (c) => {
  const db = c.env.DB as D1Database; const userId = uid(c);
  const period = c.req.query("period") || "all";
  const now = new Date();
  let start: Date | null = null;
  let end: Date | null = null;
  if (period === "month") start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  else if (period === "quarter") start = new Date(Date.UTC(now.getUTCFullYear(), Math.floor(now.getUTCMonth() / 3) * 3, 1));
  else if (period === "year") start = new Date(Date.UTC(now.getUTCFullYear(), 0, 1));
  else if (period === "custom") {
    if (c.req.query("from")) start = new Date(c.req.query("from")!);
    if (c.req.query("to")) end = new Date(c.req.query("to")!);
  }
  const inPeriod = (iso: string | null) => {
    if (!iso) return start === null && end === null;
    const t = Date.parse(iso);
    return (start === null || t >= start.getTime()) && (end === null || t <= end.getTime());
  };
  const materials = await all(db, "SELECT * FROM materials WHERE user_id=? AND archived=0", userId);
  let inventoryValue = 0, reservedValue = 0, fabricMetres = 0, fabricReservedMetres = 0, fabricFreeMetres = 0, outOfStockCount = 0;
  const byCategory: Record<string, number> = {};
  const staleDays = Number(c.req.query("stale_days") || 180);
  const stale: any[] = [];
  const perMaterial = await Promise.all(materials.map(async (m: any) => {
    const [cat, batches, actual, matReservations, lastUseRow] = await Promise.all([
      m.category_id ? one(db, "SELECT name FROM categories WHERE id=?", m.category_id) : Promise.resolve(null),
      all(db, "SELECT * FROM material_batches WHERE material_id=? ORDER BY purchased_at, created_at", m.id),
      actualStock(db, userId, m.id),
      all(db, "SELECT * FROM stock_reservations WHERE user_id=? AND material_id=? AND status='active'", userId, m.id),
      one(db, "SELECT MAX(created_at) AS d FROM stock_movements WHERE material_id=?", m.id),
    ]);
    const batchQty = await Promise.all(batches.map((b: any) => actualStock(db, userId, m.id, b.id)));
    return { m, cat, batches, batchQty, actual, matReservations, lastUseRow };
  }));
  for (const { m, cat, batches, batchQty, actual, matReservations, lastUseRow } of perMaterial) {
    const catName = cat?.name || "Без категории";
    byCategory[catName] = (byCategory[catName] || 0) + 1;
    const batchCostMap = new Map<string, number>();
    batches.forEach((b: any, i: number) => {
      if (b.unit_cost !== null) {
        batchCostMap.set(b.id, Number(b.unit_cost));
        if (batchQty[i] > 0) inventoryValue += batchQty[i] * Number(b.unit_cost);
      }
    });
    const fifoCost = batches.find((b: any) => b.unit_cost !== null)?.unit_cost;
    let matReserved = 0;
    for (const r of matReservations) {
      matReserved += Number(r.qty || 0);
      const unitC = (r.batch_id && batchCostMap.has(r.batch_id))
        ? batchCostMap.get(r.batch_id)!
        : (fifoCost !== undefined && fifoCost !== null ? Number(fifoCost) : null);
      if (unitC !== null) reservedValue += Number(r.qty) * unitC;
    }
    if (actual <= 0) outOfStockCount += 1;
    if (m.material_type === "fabric" && m.base_unit === "m") {
      fabricMetres += actual;
      fabricReservedMetres += matReserved;
      fabricFreeMetres += Math.max(0, actual - matReserved);
    }
    const ref = lastUseRow?.d || m.created_at;
    if (actual > 0 && ref && (Date.now() - Date.parse(ref)) / 86400000 > staleDays) {
      stale.push({ ...m, primary_media_url: mediaUrl(m.primary_media_id), days_unused: Math.floor((Date.now() - Date.parse(ref)) / 86400000) });
    }
  }
  const projects = await all(db, "SELECT * FROM projects WHERE user_id=?", userId);
  const completed = projects.filter((p: any) => p.status === "completed" && inPeriod(p.completed_at || p.created_at));
  const completedIds = new Set(completed.map((p: any) => p.id));
  const allSnaps = await all(db, "SELECT * FROM project_cost_snapshots WHERE user_id=?", userId);
  const snaps = allSnaps.filter((s: any) => completedIds.has(s.project_id));
  const snapByProj = new Map<string, any>(snaps.map((s: any) => [s.project_id, s]));
  const avgCost = snaps.length ? snaps.reduce((s: number, x: any) => s + Number(x.total_cost || 0), 0) / snaps.length : null;
  const completedSorted = [...completed].sort(
    (a: any, b: any) => Date.parse(b.completed_at || b.created_at || "") - Date.parse(a.completed_at || a.created_at || ""),
  );
  const completedProjectsSummary: any[] = [];
  for (const p of completedSorted.slice(0, 3)) {
    const snap = snapByProj.get(p.id);
    if (snap) {
      const bd = typeof snap.breakdown === "string" ? JSON.parse(snap.breakdown || "{}") : (snap.breakdown || {});
      completedProjectsSummary.push({
        id: p.id,
        name: p.name,
        total_cost: round2(Number(snap.total_cost || 0)),
        material_cost: round2(Number(bd.actual_materials || 0)),
        labor_cost: round2(Number(bd.labor_cost || 0)),
      });
    } else {
      const pc = await projectCost(db, userId, p);
      completedProjectsSummary.push({
        id: p.id,
        name: p.name,
        total_cost: round2(Number(pc.actual_total || 0)),
        material_cost: round2(Number(pc.actual_materials || 0)),
        labor_cost: round2(Number(pc.labor_cost || 0)),
      });
    }
  }
  const allSessions = await all(db, "SELECT * FROM work_sessions WHERE user_id=?", userId);
  const sessions = allSessions.filter((s: any) => inPeriod(s.created_at));
  const totalSeconds = sessions.reduce((s: number, x: any) => s + elapsedSeconds(x), 0);
  const completedSeconds = allSessions.filter((s: any) => completedIds.has(s.project_id)).reduce((s: number, x: any) => s + elapsedSeconds(x), 0);
  const byStage: Record<string, number> = {};
  for (const s of sessions) byStage[s.stage_name || "Без этапа"] = (byStage[s.stage_name || "Без этапа"] || 0) + elapsedSeconds(s);
  const purchasesByMonth: Record<string, number> = {};
  for (const mv of await all(db, "SELECT * FROM stock_movements WHERE user_id=? AND type='receipt'", userId)) {
    if (inPeriod(mv.created_at) && mv.unit_cost_snapshot !== null) {
      const key = String(mv.created_at).slice(0, 7);
      purchasesByMonth[key] = (purchasesByMonth[key] || 0) + Number(mv.qty) * Number(mv.unit_cost_snapshot);
    }
  }
  let consumedValue = 0;
  for (const mv of await all(db, "SELECT * FROM stock_movements WHERE user_id=? AND type='consumption'", userId)) {
    if (inPeriod(mv.created_at) && mv.unit_cost_snapshot !== null) consumedValue += Number(mv.qty) * Number(mv.unit_cost_snapshot);
  }
  const laborValue = sessions.reduce((sum: number, s: any) =>
    sum + (s.hourly_rate !== null ? (elapsedSeconds(s) / 3600) * Number(s.hourly_rate) : 0), 0);
  const activeOrderStatuses = new Set(["new", "confirmed", "waiting_materials", "in_work", "ready"]);
  const nonArchivedOrders = await all(db, "SELECT * FROM orders WHERE user_id=? AND archived=0", userId);
  const nonCancelledOrders = nonArchivedOrders.filter((o: any) => o.status !== "cancelled");
  const activeOrders = nonArchivedOrders.filter((o: any) => activeOrderStatuses.has(o.status));
  const activeRevenue = activeOrders.reduce((s: number, o: any) => s + (o.total_price !== null && o.total_price !== undefined ? Number(o.total_price) : 0), 0);
  const overdueOrders = activeOrders.filter((o: any) => {
    if (!o.deadline) return false;
    const d = new Date(o.deadline);
    d.setUTCHours(23, 59, 59, 999);
    return d.getTime() < now.getTime();
  });
  let ordersBalanceDue = 0;
  for (const o of nonCancelledOrders) {
    if (o.total_price !== null && o.total_price !== undefined) {
      ordersBalanceDue += Math.max(0, Number(o.total_price) - Number(o.prepayment || 0));
    }
  }
  const periodOrders = nonCancelledOrders.filter((o: any) => inPeriod(o.created_at));
  const ordersIssued = periodOrders.filter((o: any) => o.status === "issued").length;
  let ordersRevenue = 0;
  let ordersPaid = 0;
  let ordersProfitSum = 0;
  let ordersHasProfit = false;
  let ordersProfitFact = 0;
  let ordersHasProfitFact = false;
  let ordersProfitPlanned = 0;
  let ordersHasProfitPlanned = false;
  const issuedOrdersSummary: any[] = [];
  const orderExtras = new Map<string, any>();
  for (const o of periodOrders) {
    if (o.total_price !== null && o.total_price !== undefined) ordersRevenue += Number(o.total_price);
    if (o.prepayment !== null && o.prepayment !== undefined) ordersPaid += Number(o.prepayment);
    const ex = await orderExtra(db, userId, o);
    orderExtras.set(String(o.id), ex);
    const hasCostBasis = ex.profit_basis === "snapshot" || Number(ex.planned_cost || 0) > 0;
    if (ex.profit !== null && ex.profit !== undefined && hasCostBasis) {
      const pv = Number(ex.profit);
      ordersProfitSum += pv;
      ordersHasProfit = true;
      if (ex.profit_basis === "snapshot") { ordersProfitFact += pv; ordersHasProfitFact = true; }
      else { ordersProfitPlanned += pv; ordersHasProfitPlanned = true; }
    }
    if (o.status === "issued" && issuedOrdersSummary.length < 3) {
      issuedOrdersSummary.push({
        id: o.id,
        client_name: o.client_name,
        total_price: o.total_price !== null && o.total_price !== undefined ? round2(Number(o.total_price)) : null,
        profit: ex.profit !== null && ex.profit !== undefined && hasCostBasis ? round2(Number(ex.profit)) : null,
      });
    }
  }
  let unplannedActiveOrders = 0;
  for (const o of activeOrders) {
    const ex = orderExtras.get(String(o.id)) || (await orderExtra(db, userId, o));
    const hasCostBasis = ex.profit_basis === "snapshot" || Number(ex.planned_cost || 0) > 0;
    if (!hasCostBasis) unplannedActiveOrders += 1;
  }
  const settings = await one(db, "SELECT * FROM user_settings WHERE user_id=?", userId);
  return c.json({
    currency: settings?.currency || "KZT",
    inventory_value: round2(inventoryValue), reserved_value: round2(reservedValue),
    free_inventory_value: round2(Math.max(0, inventoryValue - reservedValue)),
    out_of_stock_count: outOfStockCount,
    fabric_metres: round2(fabricMetres),
    fabric_free_metres: round2(fabricFreeMetres),
    fabric_reserved_metres: round2(fabricReservedMetres),
    materials_total: materials.length, by_category: byCategory,
    active_projects: projects.filter((p: any) => ["in_progress", "planned", "waiting_materials", "paused"].includes(p.status)).length,
    completed_projects: completed.length,
    completed_projects_summary: completedProjectsSummary,
    avg_project_cost: avgCost === null ? null : round2(avgCost),
    total_work_seconds: totalSeconds,
    avg_project_seconds: completed.length ? Math.floor(completedSeconds / completed.length) : 0,
    by_stage: byStage, purchases_by_month: purchasesByMonth,
    consumed_material_value: round2(consumedValue), labor_value: round2(laborValue),
    stale_materials: stale,
    orders: {
      total: nonCancelledOrders.length,
      active: activeOrders.length,
      active_revenue: round2(activeRevenue),
      overdue: overdueOrders.length,
      unplanned_active_orders: unplannedActiveOrders,
      issued: ordersIssued,
      revenue: round2(ordersRevenue),
      paid: round2(ordersPaid),
      balance_due: round2(ordersBalanceDue),
      profit: ordersHasProfit ? round2(ordersProfitSum) : null,
      profit_fact: ordersHasProfitFact ? round2(ordersProfitFact) : null,
      profit_planned: ordersHasProfitPlanned ? round2(ordersProfitPlanned) : null,
      issued_orders_summary: issuedOrdersSummary,
    },
  });
});

/* ---------------- CSV + бэкап JSON ---------------- */
function csvResponse(rows: any[][], filename: string) {
  const esc = (v: any) => {
    const s = String(v ?? "");
    return /[",\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
  };
  const body = "﻿" + rows.map((r) => r.map(esc).join(",")).join("\r\n");
  return new Response(body, {
    headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${filename}"` },
  });
}
app.get("/api/v1/export/materials.csv", async (c) => {
  const db = c.env.DB as D1Database; const userId = uid(c);
  const rows: any[][] = [["Название", "Тип", "Единица", "Фактический остаток", "Резерв", "Свободно", "Цена за единицу", "Категория", "Архив"]];
  for (const m of await all(db, "SELECT * FROM materials WHERE user_id=?", userId)) {
    const extra = await materialExtra(db, m);
    const cat = m.category_id ? await one(db, "SELECT name FROM categories WHERE id=?", m.category_id) : null;
    rows.push([m.name, m.material_type, m.base_unit, extra.actual_qty, extra.reserved_qty, extra.free_qty, extra.unit_cost ?? "", cat?.name || "", m.archived ? "да" : "нет"]);
  }
  return csvResponse(rows, "materials.csv");
});
app.get("/api/v1/export/stock-movements.csv", async (c) => {
  const db = c.env.DB as D1Database; const userId = uid(c);
  const rows: any[][] = [["Дата", "Операция", "Материал", "Количество", "Единица", "Цена за единицу", "Изделие", "Комментарий"]];
  for (const mv of await all(db, "SELECT * FROM stock_movements WHERE user_id=? ORDER BY created_at", userId)) {
    const mat = await one(db, "SELECT name FROM materials WHERE id=?", mv.material_id);
    const proj = mv.project_id ? await one(db, "SELECT name FROM projects WHERE id=?", mv.project_id) : null;
    rows.push([mv.created_at || "", mv.type, mat?.name || "", mv.qty, mv.unit, mv.unit_cost_snapshot ?? "", proj?.name || "", mv.comment || ""]);
  }
  return csvResponse(rows, "stock-movements.csv");
});
app.get("/api/v1/export/projects.csv", async (c) => {
  const db = c.env.DB as D1Database; const userId = uid(c);
  const rows: any[][] = [["Название", "Тип", "Статус", "Создано", "Завершено", "Рабочее время, сек", "Фактическая себестоимость"]];
  for (const p of await all(db, "SELECT * FROM projects WHERE user_id=? ORDER BY created_at", userId)) {
    const cost = await projectCost(db, userId, p);
    rows.push([p.name, p.project_type, p.status, p.created_at || "", p.completed_at || "", cost.actual_duration_seconds, cost.actual_total]);
  }
  return csvResponse(rows, "projects.csv");
});
const BACKUP_TABLES = [
  "user_settings", "categories", "storage_locations", "tags", "media_assets", "materials",
  "material_batches", "fabric_cuts", "projects", "project_materials", "stock_movements",
  "stock_reservations", "work_stages", "work_sessions", "project_expenses",
  "material_consumptions", "project_cost_snapshots", "collections", "collection_items",
  "patterns", "project_patterns", "journal_entries", "shopping_items", "orders", "order_projects",
];
app.get("/api/v1/backup/status", async (c) => {
  return c.json({
    storage_engine: "d1",
    media_dir: "R2 bucket (swatch-media)",
    auto_backup_enabled: false,
    last_auto_backup_at: null,
    backup_count: 0,
  });
});
app.get("/api/v1/backup/export", async (c) => {
  const db = c.env.DB as D1Database; const userId = uid(c);
  const tables: Record<string, any[]> = {};
  for (const t of BACKUP_TABLES) {
    tables[t] = await all(db, `SELECT * FROM ${t} WHERE user_id=?`, userId);
  }
  const payload = { format: "swatch-backup-v1", exported_at: nowISO(), tables };
  return new Response(JSON.stringify(payload, null, 1), {
    headers: { "Content-Type": "application/json", "Content-Disposition": 'attachment; filename="swatch-backup.json"' },
  });
});
app.post("/api/v1/backup/import", async (c) => {
  const db = c.env.DB as D1Database; const userId = uid(c);
  const payload = await c.req.json().catch(() => null);
  if (!payload || payload.format !== "swatch-backup-v1") throw err("invalid_backup", "Неподдерживаемый формат резервной копии");
  const imported: Record<string, number> = {};
  for (const table of BACKUP_TABLES) {
    let count = 0;
    for (const row of payload.tables?.[table] || []) {
      if (!row.id) continue;
      const exists = await one(db, `SELECT id FROM ${table} WHERE id=?`, row.id);
      if (exists) continue;
      try {
        await insert(db, table, { ...row, user_id: userId });
        count++;
      } catch { /* строка не прошла ограничения — пропускаем */ }
    }
    imported[table] = count;
  }
  return c.json({ imported });
});

app.get("/api/v1/admin/export-r2", async (c) => {
  const expected = String(c.env.MIGRATION_TOKEN || "").trim();
  if (!expected) return c.json({ error: { code: "not_found", message: "Эндпоинт не найден" } }, 404);
  const provided = String(c.req.header("x-migration-token") || "");
  if (!provided || (await sha256hex(provided)) !== (await sha256hex(expected))) {
    return c.json({ error: { code: "forbidden", message: "Неверный токен миграции" } }, 403);
  }
  const key = String(c.req.query("key") || "");
  const parts = key.split("/");
  if (!key || key.startsWith("/") || key.includes("..") || parts.length !== 2 || !parts[0] || !parts[1]) {
    return c.json({ error: { code: "invalid_key", message: "Некорректный ключ" } }, 400);
  }
  const obj = await c.env.MEDIA.get(key);
  if (!obj) return c.json({ error: { code: "not_found", message: "Файл не найден" } }, 404);
  return new Response(obj.body, {
    headers: { "Content-Type": obj.httpMetadata?.contentType || "application/octet-stream" },
  });
});

app.notFound(async (c) => {
  if (c.req.path.startsWith("/api/")) {
    return c.json({ error: { code: "not_found", message: "Эндпоинт не найден" } }, 404);
  }
  return c.env.ASSETS.fetch(c.req.raw);
});

export default {
  fetch: app.fetch,
  async scheduled(_event: ScheduledEvent, env: Bindings, _ctx: ExecutionContext) {
    await runScheduledPinterestSync(env);
  },
};
