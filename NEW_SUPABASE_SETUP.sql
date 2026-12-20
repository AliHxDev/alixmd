-- ============================================================================
-- AliXBot / MR ALI MD — NEW Supabase Project Setup (Sessions-Only Schema)
-- Copy and paste this script into your NEW Supabase project's SQL Editor and RUN.
--
-- PURPOSE:
--   Creates ONLY the required WhatsApp authentication session storage table
--   and optimal query indexes for safe migration from the old Supabase project.
--
--   Intentionally EXCLUDES unnecessary tables (Bot Creator snapshots, normalized
--   user mirrors, themes, logos, analytics, and cluster pool records) to minimize
--   Disk I/O usage and keep the new database lean and fast.
--
-- SAFE TO RE-RUN: Every statement is idempotent (CREATE IF NOT EXISTS).
-- ============================================================================

-- 1. Required Table: Permanent Encrypted WhatsApp Sessions
-- Matches the exact schema expected by src/server/supabaseVault.ts and
-- scripts/migrate-supabase-sessions.js.
CREATE TABLE IF NOT EXISTS public.alix_wa_sessions (
  scope TEXT NOT NULL DEFAULT 'primary',
  node_scope TEXT NOT NULL DEFAULT 'primary',
  phone TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'secondary',
  user_jid TEXT NOT NULL DEFAULT '',
  payload_enc TEXT NOT NULL,
  updated_at BIGINT NOT NULL,
  PRIMARY KEY (scope, node_scope, phone)
);

-- Optimal composite index matching pullNodeSessions():
--   WHERE scope = $1 AND node_scope = $2 ORDER BY updated_at DESC
CREATE INDEX IF NOT EXISTS idx_alix_wa_sessions_scope_node_updated
  ON public.alix_wa_sessions (scope, node_scope, updated_at DESC);

-- Secondary index matching scope-wide counts and recency scans:
--   WHERE scope = $1 ORDER BY updated_at DESC
CREATE INDEX IF NOT EXISTS idx_alix_wa_sessions_scope_updated
  ON public.alix_wa_sessions (scope, updated_at DESC);

-- Enable Row Level Security (RLS) so anon/public keys can NEVER read encrypted
-- WhatsApp sessions. Only your server's service_role / sb_secret_ key bypasses RLS.
ALTER TABLE public.alix_wa_sessions ENABLE ROW LEVEL SECURITY;

-- ============================================================================
-- OPTIONAL: Minimal Bot State Table (UNCOMMENT ONLY IF YOU WANT SUPABASE TO
-- ALSO SYNC SETTINGS, MAINTENANCE MODE, COMMAND METADATA & AUTO-JOINS)
-- Note: Bot Creator accounts, logos, themes, and analytics are NOT included here.
-- ============================================================================
/*
CREATE TABLE IF NOT EXISTS public.alix_bot_state (
  scope TEXT NOT NULL DEFAULT 'primary',
  state_key TEXT NOT NULL,
  payload_enc TEXT NOT NULL,
  updated_at BIGINT NOT NULL,
  PRIMARY KEY (scope, state_key)
);

ALTER TABLE public.alix_bot_state ENABLE ROW LEVEL SECURITY;
*/

-- ============================================================================
-- VERIFICATION QUERY (Run after migration finishes):
-- ============================================================================
-- SELECT
--   scope,
--   node_scope,
--   COUNT(*) AS total_sessions,
--   COUNT(*) FILTER (WHERE role = 'primary') AS primary_count,
--   MIN(updated_at) AS oldest_updated_at,
--   MAX(updated_at) AS newest_updated_at
-- FROM public.alix_wa_sessions
-- GROUP BY scope, node_scope
-- ORDER BY scope, node_scope;
