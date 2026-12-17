-- ============================================================================
-- AliXBot / MR ALI MD — Complete Supabase Database Schema
-- Copy and paste this entire script into your Supabase SQL Editor and click RUN.
-- Supports 1,000+ permanent WhatsApp sessions, Bot Creator accounts,
-- cluster worker servers, custom commands metadata, and bot settings.
-- Safe to run multiple times (idempotent CREATE IF NOT EXISTS).
-- ============================================================================

-- 1. Permanent Encrypted WhatsApp Sessions (Primary, Secondary & Worker Nodes)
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

CREATE INDEX IF NOT EXISTS idx_alix_wa_sessions_scope_updated
  ON public.alix_wa_sessions (scope, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_alix_wa_sessions_scope_node
  ON public.alix_wa_sessions (scope, node_scope);

-- 2. Bot Settings, Commands Metadata & Auto-Join State
CREATE TABLE IF NOT EXISTS public.alix_bot_state (
  scope TEXT NOT NULL DEFAULT 'primary',
  state_key TEXT NOT NULL,
  payload_enc TEXT NOT NULL,
  updated_at BIGINT NOT NULL,
  PRIMARY KEY (scope, state_key)
);

-- 3. Bot Creator Full Platform Vault Snapshot
CREATE TABLE IF NOT EXISTS public.alix_bot_accounts_vault (
  scope TEXT PRIMARY KEY,
  snapshot_json TEXT NOT NULL,
  user_count INTEGER NOT NULL DEFAULT 0,
  updated_at BIGINT NOT NULL,
  writer_node TEXT NOT NULL DEFAULT ''
);

-- 4. Normalized Bot Creator Users & Paired Phone Registry
CREATE TABLE IF NOT EXISTS public.alix_bot_creator_users (
  id TEXT PRIMARY KEY,
  scope TEXT NOT NULL DEFAULT 'primary',
  username TEXT NOT NULL,
  email TEXT NOT NULL,
  bot_name TEXT NOT NULL DEFAULT '',
  custom_slug TEXT NOT NULL DEFAULT '',
  whatsapp_number TEXT NOT NULL DEFAULT '',
  paired_phones_json TEXT NOT NULL DEFAULT '[]',
  plan_tier TEXT NOT NULL DEFAULT 'free',
  connection_status TEXT NOT NULL DEFAULT 'disconnected',
  routed_node TEXT NOT NULL DEFAULT '',
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_alix_bot_creator_scope
  ON public.alix_bot_creator_users (scope);

CREATE INDEX IF NOT EXISTS idx_alix_bot_creator_slug
  ON public.alix_bot_creator_users (custom_slug);

CREATE INDEX IF NOT EXISTS idx_alix_bot_creator_phone
  ON public.alix_bot_creator_users (whatsapp_number);

-- 5. Cluster Worker Servers & Load-Balancing Strategy
CREATE TABLE IF NOT EXISTS public.alix_cluster_servers (
  scope TEXT PRIMARY KEY,
  worker_urls_json TEXT NOT NULL DEFAULT '[]',
  strategy TEXT NOT NULL DEFAULT 'least_loaded',
  primary_url TEXT NOT NULL DEFAULT '',
  explicit_empty BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at BIGINT NOT NULL
);
