-- When the user agreed to share chat data with the AI provider (Google Gemini) and the
-- product search (SerpApi). NULL = never asked or withdrawn; the AI routes then refuse.
ALTER TABLE users ADD COLUMN ai_consent_at TEXT;

-- AI answers reported by users from the apps (required by Google Play).
-- The answer is copied, so the report survives when the chat is deleted, but not the account.
CREATE TABLE answer_reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  -- 'chat' | 'compare'
  source TEXT NOT NULL,
  -- 'offensive' | 'wrong' | 'unsafe' | 'other'
  reason TEXT NOT NULL,
  comment TEXT,
  answer TEXT NOT NULL,
  -- 'open' until someone has looked at it.
  status TEXT NOT NULL DEFAULT 'open',
  created_at TEXT NOT NULL
);
CREATE INDEX ix_answer_reports_status ON answer_reports (status, id);
CREATE INDEX ix_answer_reports_user_id ON answer_reports (user_id);
