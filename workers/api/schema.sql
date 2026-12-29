-- Swatch D1 schema (SQLite). Деньги хранятся в тиинах (целые), API отдаёт тенге.
-- Количества ткани в отрезах — миллиметры (INT); прочие количества — REAL в базовой единице.

CREATE TABLE users (
  id TEXT PRIMARY KEY, username TEXT UNIQUE NOT NULL, email TEXT, password_hash TEXT NOT NULL,
  display_name TEXT DEFAULT '', created_at TEXT, version INTEGER DEFAULT 1
);
CREATE UNIQUE INDEX idx_users_email ON users(email) WHERE email IS NOT NULL;
CREATE TABLE password_reset_tokens (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id),
  token_hash TEXT UNIQUE NOT NULL, expires_at TEXT NOT NULL, used_at TEXT, created_at TEXT
);
CREATE INDEX idx_password_reset_tokens_user ON password_reset_tokens(user_id);
CREATE TABLE user_sessions (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id),
  token_hash TEXT UNIQUE NOT NULL, csrf_hash TEXT NOT NULL, created_at TEXT, expires_at TEXT NOT NULL
);
CREATE TABLE user_settings (
  id TEXT PRIMARY KEY, user_id TEXT UNIQUE NOT NULL REFERENCES users(id),
  currency TEXT DEFAULT 'KZT', timezone TEXT DEFAULT 'Asia/Almaty',
  hourly_rate INTEGER, theme TEXT DEFAULT 'system', length_unit TEXT DEFAULT 'm',
  width_unit TEXT DEFAULT 'cm', project_types TEXT DEFAULT '[]',
  long_session_warn_hours INTEGER DEFAULT 8, version INTEGER DEFAULT 1
);
CREATE TABLE categories (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL, name TEXT NOT NULL, parent_id TEXT,
  sort_order INTEGER DEFAULT 0, archived INTEGER DEFAULT 0, version INTEGER DEFAULT 1, created_at TEXT
);
CREATE TABLE storage_locations (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL, name TEXT NOT NULL, archived INTEGER DEFAULT 0
);
CREATE TABLE tags (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL, name TEXT NOT NULL, UNIQUE(user_id, name)
);
CREATE TABLE media_assets (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL, filename TEXT NOT NULL, thumb_filename TEXT,
  original_name TEXT DEFAULT '', mime TEXT DEFAULT 'image/webp', kind TEXT DEFAULT 'image',
  width INTEGER, height INTEGER, size_bytes INTEGER DEFAULT 0,
  owner_type TEXT, owner_id TEXT, sort_order INTEGER DEFAULT 0, created_at TEXT
);
CREATE TABLE materials (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL, category_id TEXT, name TEXT NOT NULL,
  material_type TEXT DEFAULT 'fabric', base_unit TEXT DEFAULT 'm', units_per_package REAL,
  description TEXT DEFAULT '', colors TEXT DEFAULT '[]', tags TEXT DEFAULT '[]',
  manufacturer TEXT DEFAULT '', sku TEXT DEFAULT '', storage_location_id TEXT,
  supplier TEXT DEFAULT '', product_url TEXT DEFAULT '', notes TEXT DEFAULT '',
  fabric_type TEXT DEFAULT '', composition TEXT DEFAULT '', width_mm INTEGER,
  density_gm2 INTEGER, stretch TEXT DEFAULT '', stretch_direction TEXT DEFAULT '',
  shrinkage_percent REAL, repeat_mm INTEGER, transparency TEXT DEFAULT '',
  season TEXT DEFAULT '', care TEXT DEFAULT '', decatized INTEGER DEFAULT 0,
  cutting_notes TEXT DEFAULT '', primary_media_id TEXT, archived INTEGER DEFAULT 0,
  created_at TEXT, updated_at TEXT, version INTEGER DEFAULT 1
);
CREATE TABLE material_batches (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL, material_id TEXT NOT NULL REFERENCES materials(id),
  qty_received REAL NOT NULL, unit TEXT NOT NULL, unit_cost INTEGER, currency TEXT DEFAULT 'KZT',
  supplier TEXT DEFAULT '', purchased_at TEXT, comment TEXT DEFAULT '',
  idempotency_key TEXT, created_at TEXT
);
CREATE TABLE fabric_cuts (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL, material_id TEXT NOT NULL,
  batch_id TEXT, length_mm INTEGER NOT NULL, width_mm INTEGER NOT NULL,
  remaining_length_mm INTEGER NOT NULL, is_irregular INTEGER DEFAULT 0,
  description TEXT DEFAULT '', media_id TEXT, status TEXT DEFAULT 'active',
  created_at TEXT, version INTEGER DEFAULT 1
);
CREATE TABLE stock_movements (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL, material_id TEXT NOT NULL,
  batch_id TEXT, cut_id TEXT, project_id TEXT, type TEXT NOT NULL, qty REAL NOT NULL,
  unit TEXT NOT NULL, unit_cost_snapshot INTEGER, currency TEXT DEFAULT 'KZT',
  comment TEXT DEFAULT '', idempotency_key TEXT, created_at TEXT,
  UNIQUE(user_id, idempotency_key)
);
CREATE TABLE stock_reservations (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL, material_id TEXT NOT NULL,
  batch_id TEXT, cut_id TEXT, project_id TEXT NOT NULL, project_material_id TEXT,
  qty REAL NOT NULL, unit TEXT NOT NULL, status TEXT DEFAULT 'active',
  created_at TEXT, updated_at TEXT
);
CREATE TABLE projects (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL, name TEXT NOT NULL,
  project_type TEXT DEFAULT 'Прочее', size TEXT DEFAULT '', description TEXT DEFAULT '',
  status TEXT DEFAULT 'idea', planned_deadline TEXT, completed_at TEXT,
  tags TEXT DEFAULT '[]', notes TEXT DEFAULT '', hourly_rate INTEGER,
  planned_duration_seconds INTEGER, primary_media_id TEXT, archived INTEGER DEFAULT 0,
  created_at TEXT, updated_at TEXT, version INTEGER DEFAULT 1
);
CREATE TABLE project_materials (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL, project_id TEXT NOT NULL REFERENCES projects(id),
  material_id TEXT, batch_id TEXT, cut_id TEXT, temp_name TEXT DEFAULT '',
  planned_qty REAL DEFAULT 0, unit TEXT DEFAULT 'm', planned_unit_cost INTEGER,
  comment TEXT DEFAULT '', created_at TEXT
);
CREATE TABLE material_consumptions (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL, project_id TEXT NOT NULL,
  project_material_id TEXT, material_id TEXT, batch_id TEXT, cut_id TEXT,
  actual_qty REAL NOT NULL, waste_qty REAL DEFAULT 0, unit TEXT NOT NULL,
  unit_cost_snapshot INTEGER, currency TEXT DEFAULT 'KZT', idempotency_key TEXT, created_at TEXT,
  UNIQUE(user_id, idempotency_key)
);
CREATE TABLE work_stages (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL, name TEXT NOT NULL,
  sort_order INTEGER DEFAULT 0, archived INTEGER DEFAULT 0
);
CREATE TABLE work_sessions (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL, project_id TEXT NOT NULL,
  stage_id TEXT, stage_name TEXT DEFAULT '', status TEXT DEFAULT 'running',
  started_at TEXT, accumulated_seconds INTEGER DEFAULT 0, ended_at TEXT,
  duration_seconds INTEGER DEFAULT 0, hourly_rate INTEGER, source TEXT DEFAULT 'timer',
  comment TEXT DEFAULT '', created_at TEXT, updated_at TEXT, version INTEGER DEFAULT 1
);
CREATE TABLE project_expenses (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL, project_id TEXT NOT NULL,
  name TEXT NOT NULL, amount INTEGER NOT NULL, currency TEXT DEFAULT 'KZT',
  comment TEXT DEFAULT '', occurred_at TEXT
);
CREATE TABLE project_cost_snapshots (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL, project_id TEXT UNIQUE NOT NULL,
  version_no INTEGER DEFAULT 1, currency TEXT DEFAULT 'KZT', breakdown TEXT DEFAULT '{}',
  total_cost INTEGER DEFAULT 0, has_unknown_costs INTEGER DEFAULT 0, created_at TEXT
);
CREATE TABLE collections (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL, name TEXT NOT NULL,
  description TEXT DEFAULT '', tags TEXT DEFAULT '[]', cover_media_id TEXT,
  archived INTEGER DEFAULT 0, created_at TEXT, updated_at TEXT, version INTEGER DEFAULT 1
);
CREATE TABLE collection_items (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL, collection_id TEXT NOT NULL REFERENCES collections(id),
  kind TEXT NOT NULL, ref_id TEXT, media_id TEXT, url TEXT DEFAULT '',
  title TEXT DEFAULT '', text TEXT DEFAULT '', sort_order INTEGER DEFAULT 0
);
CREATE TABLE patterns (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL, name TEXT NOT NULL,
  project_type TEXT DEFAULT '', author TEXT DEFAULT '', sizes TEXT DEFAULT '',
  purchase_cost INTEGER, recommended_usage TEXT DEFAULT '', recommended_width_mm INTEGER,
  recommended_materials TEXT DEFAULT '', url TEXT DEFAULT '', instructions TEXT DEFAULT '',
  notes TEXT DEFAULT '', primary_media_id TEXT, archived INTEGER DEFAULT 0,
  created_at TEXT, version INTEGER DEFAULT 1
);
CREATE TABLE project_patterns (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL, project_id TEXT NOT NULL,
  pattern_id TEXT NOT NULL, cost_share INTEGER
);
CREATE TABLE journal_entries (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL, project_id TEXT NOT NULL,
  kind TEXT DEFAULT 'note', text TEXT DEFAULT '', media_ids TEXT DEFAULT '[]',
  stage_id TEXT, created_at TEXT
);
CREATE TABLE orders (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL, client_name TEXT NOT NULL,
  contact TEXT DEFAULT '', description TEXT DEFAULT '',
  status TEXT DEFAULT 'new', deadline TEXT, total_price INTEGER, prepayment INTEGER,
  currency TEXT DEFAULT 'KZT', notes TEXT DEFAULT '', archived INTEGER DEFAULT 0,
  created_at TEXT, updated_at TEXT, version INTEGER DEFAULT 1
);
CREATE TABLE order_projects (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL, order_id TEXT NOT NULL REFERENCES orders(id),
  project_id TEXT NOT NULL UNIQUE REFERENCES projects(id),
  sort_order INTEGER DEFAULT 0, is_current INTEGER DEFAULT 0, created_at TEXT,
  UNIQUE(order_id, project_id)
);
CREATE TABLE shopping_items (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL, name TEXT NOT NULL, material_id TEXT,
  project_id TEXT, qty REAL, unit TEXT DEFAULT 'm', estimated_cost INTEGER,
  store TEXT DEFAULT '', url TEXT DEFAULT '', status TEXT DEFAULT 'needed',
  auto_key TEXT UNIQUE, created_at TEXT, version INTEGER DEFAULT 1
);
CREATE TABLE pinterest_connections (
  id TEXT PRIMARY KEY,
  user_id TEXT UNIQUE NOT NULL REFERENCES users(id),
  pinterest_username TEXT DEFAULT '',
  pinterest_account_type TEXT DEFAULT '',
  access_token TEXT NOT NULL,
  refresh_token TEXT DEFAULT '',
  token_expires_at TEXT NOT NULL,
  refresh_expires_at TEXT,
  scopes TEXT DEFAULT '',
  last_error TEXT DEFAULT '',
  created_at TEXT,
  updated_at TEXT
);
CREATE TABLE pinterest_oauth_states (
  state TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  return_to TEXT DEFAULT '/profile?tab=settings',
  expires_at TEXT NOT NULL,
  created_at TEXT
);
CREATE TABLE pinterest_board_links (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  board_id TEXT NOT NULL,
  board_name TEXT NOT NULL,
  board_privacy TEXT DEFAULT 'PUBLIC',
  board_url TEXT DEFAULT '',
  collection_id TEXT NOT NULL REFERENCES collections(id),
  auto_sync INTEGER DEFAULT 1,
  last_synced_at TEXT,
  last_sync_count INTEGER DEFAULT 0,
  last_error TEXT DEFAULT '',
  created_at TEXT,
  updated_at TEXT,
  UNIQUE(user_id, board_id)
);
CREATE TABLE pinterest_synced_pins (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  link_id TEXT NOT NULL REFERENCES pinterest_board_links(id),
  pin_id TEXT NOT NULL,
  created_at TEXT,
  UNIQUE(link_id, pin_id)
);
CREATE INDEX idx_materials_user ON materials(user_id, archived);
CREATE INDEX idx_movements_user_material ON stock_movements(user_id, material_id);
CREATE INDEX idx_reservations_project_status ON stock_reservations(project_id, status);
CREATE INDEX idx_sessions_user_status ON work_sessions(user_id, status);
CREATE INDEX idx_consumptions_project ON material_consumptions(project_id);
CREATE INDEX idx_project_materials_project ON project_materials(project_id);
CREATE INDEX idx_orders_user ON orders(user_id, archived);
CREATE INDEX idx_order_projects_order ON order_projects(order_id);
CREATE INDEX idx_pinterest_links_user ON pinterest_board_links(user_id);
CREATE INDEX idx_pinterest_links_collection ON pinterest_board_links(collection_id);
CREATE INDEX idx_pinterest_synced_link ON pinterest_synced_pins(link_id);
