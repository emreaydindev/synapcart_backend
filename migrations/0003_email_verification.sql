-- Email verification. The columns are nullable, so the previous server version keeps working.
-- verify_token is the SHA-256 of the emailed token (never the raw token).
ALTER TABLE users ADD COLUMN email_verified_at TEXT;
ALTER TABLE users ADD COLUMN verify_token TEXT;
ALTER TABLE users ADD COLUMN verify_token_expires TEXT;

-- Accounts created before this existed are not asked to verify.
UPDATE users SET email_verified_at = created_at;

CREATE INDEX idx_users_verify_token ON users (verify_token);
