-- Official Pinterest OAuth v5 integration: connections, states, board links, synced pin tombstones.
CREATE TABLE IF NOT EXISTS pinterest_connections (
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

CREATE TABLE IF NOT EXISTS pinterest_oauth_states (
  state TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  return_to TEXT DEFAULT '/profile?tab=settings',
  expires_at TEXT NOT NULL,
  created_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_pinterest_states_user ON pinterest_oauth_states(user_id);

CREATE TABLE IF NOT EXISTS pinterest_board_links (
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
CREATE INDEX IF NOT EXISTS idx_pinterest_links_user ON pinterest_board_links(user_id);
CREATE INDEX IF NOT EXISTS idx_pinterest_links_collection ON pinterest_board_links(collection_id);

CREATE TABLE IF NOT EXISTS pinterest_synced_pins (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  link_id TEXT NOT NULL REFERENCES pinterest_board_links(id),
  pin_id TEXT NOT NULL,
  created_at TEXT,
  UNIQUE(link_id, pin_id)
);
CREATE INDEX IF NOT EXISTS idx_pinterest_synced_link ON pinterest_synced_pins(link_id);
