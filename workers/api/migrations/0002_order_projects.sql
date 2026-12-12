-- Один заказ может вести несколько изделий; is_current — изделие, которое сейчас шьют.
-- Старая колонка orders.project_id остаётся в облачной БД, но кодом больше не используется.
CREATE TABLE IF NOT EXISTS order_projects (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL, order_id TEXT NOT NULL REFERENCES orders(id),
  project_id TEXT NOT NULL UNIQUE REFERENCES projects(id),
  sort_order INTEGER DEFAULT 0, is_current INTEGER DEFAULT 0, created_at TEXT,
  UNIQUE(order_id, project_id)
);
INSERT OR IGNORE INTO order_projects (id, user_id, order_id, project_id, sort_order, is_current, created_at)
SELECT hex(randomblob(16)), user_id, id, project_id, 0, 1, created_at
FROM orders WHERE project_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_order_projects_order ON order_projects(order_id);
