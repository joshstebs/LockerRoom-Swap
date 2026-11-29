PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS trade_messages (
  id TEXT PRIMARY KEY,
  request_id TEXT NOT NULL REFERENCES trade_requests(id) ON DELETE CASCADE,
  author_id TEXT NOT NULL,
  body TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 800),
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS trade_messages_request_idx ON trade_messages (request_id, created_at);
