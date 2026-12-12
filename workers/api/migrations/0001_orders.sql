-- Заказы клиентов (добавлено после первичного деплоя D1 из schema.sql).
CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL, client_name TEXT NOT NULL,
  contact TEXT DEFAULT '', description TEXT DEFAULT '', project_id TEXT UNIQUE,
  status TEXT DEFAULT 'new', deadline TEXT, total_price INTEGER, prepayment INTEGER,
  currency TEXT DEFAULT 'KZT', notes TEXT DEFAULT '', archived INTEGER DEFAULT 0,
  created_at TEXT, updated_at TEXT, version INTEGER DEFAULT 1
);
CREATE INDEX IF NOT EXISTS idx_orders_user ON orders(user_id, archived);
