PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS listings (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 100),
  description TEXT NOT NULL CHECK (length(description) <= 800),
  sport TEXT NOT NULL,
  item_type TEXT NOT NULL,
  size TEXT NOT NULL,
  condition TEXT NOT NULL,
  exchange_type TEXT NOT NULL,
  price_cents INTEGER CHECK (price_cents IS NULL OR price_cents BETWEEN 1 AND 1000000),
  region TEXT NOT NULL CHECK (length(region) BETWEEN 1 AND 80),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS listings_browse_idx ON listings (status, sport, size, created_at DESC);
CREATE INDEX IF NOT EXISTS listings_owner_idx ON listings (owner_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS trade_requests (
  id TEXT PRIMARY KEY,
  listing_id TEXT NOT NULL REFERENCES listings(id) ON DELETE CASCADE,
  requester_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'declined')),
  message TEXT NOT NULL CHECK (length(message) BETWEEN 1 AND 500),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (listing_id, requester_id)
);
CREATE INDEX IF NOT EXISTS trade_requests_requester_idx ON trade_requests (requester_id, created_at DESC);
