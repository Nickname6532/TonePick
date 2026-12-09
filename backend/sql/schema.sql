-- TonePick PostgreSQL Schema for Secure User Accounts & Sessions
-- Standards: OWASP Password Storage Cheat Sheet (Argon2id), NIST SP 800-63B Rev.4,
--            RFC 9106, AES-256-GCM (AEAD) + HMAC-SHA256 Blind Index

CREATE TABLE IF NOT EXISTS users (
    id UUID PRIMARY KEY,
    email_blind_index BYTEA UNIQUE NOT NULL CHECK (octet_length(email_blind_index) = 32),
    email_encrypted TEXT NOT NULL,
    display_name_encrypted TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    key_version SMALLINT NOT NULL DEFAULT 1 CHECK (key_version >= 1),
    failed_login_attempts INT NOT NULL DEFAULT 0 CHECK (failed_login_attempts >= 0),
    locked_until TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS user_sessions (
    token_hash BYTEA PRIMARY KEY CHECK (octet_length(token_hash) = 32),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_user_sessions_user_id ON user_sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_user_sessions_expires_at ON user_sessions(expires_at);
