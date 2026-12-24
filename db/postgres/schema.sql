-- Prowider Lead Generation & Automatic Distribution System
-- PostgreSQL Schema (compatible with Neon, Supabase, Vercel Postgres, PostgreSQL 14+)

CREATE SEQUENCE IF NOT EXISTS allocation_seq START 1 INCREMENT 1;

CREATE TABLE IF NOT EXISTS services (
  name TEXT PRIMARY KEY,
  description TEXT NOT NULL,
  mandatory_provider_ids INTEGER[] NOT NULL,
  pool_provider_ids INTEGER[] NOT NULL,
  slots_required INTEGER NOT NULL DEFAULT 3 CHECK (slots_required = 3),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS providers (
  provider_id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  services TEXT[] NOT NULL DEFAULT '{}',
  monthly_quota_limit INTEGER NOT NULL DEFAULT 10 CHECK (monthly_quota_limit > 0),
  monthly_quota INTEGER NOT NULL DEFAULT 10 CHECK (monthly_quota >= 0),
  leads_received INTEGER NOT NULL DEFAULT 0 CHECK (leads_received >= 0),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  subscription_status TEXT NOT NULL DEFAULT 'active' CHECK (subscription_status IN ('active', 'pending', 'expired', 'failed')),
  subscription_updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_assigned_at TIMESTAMPTZ NOT NULL DEFAULT '1970-01-01T00:00:00.000Z',
  last_assigned_seq BIGINT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS leads (
  id TEXT PRIMARY KEY,
  customer_name TEXT NOT NULL,
  phone TEXT NOT NULL,
  city TEXT NOT NULL,
  service_type TEXT NOT NULL REFERENCES services(name),
  description TEXT NOT NULL,
  assigned_providers INTEGER[] NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'pending_allocation'
    CHECK (status IN ('assigned', 'pending_allocation', 'contacted', 'converted', 'failed')),
  pending_reason TEXT,
  allocation_attempts INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT leads_phone_service_unique UNIQUE (phone, service_type)
);

CREATE TABLE IF NOT EXISTS lead_assignments (
  id TEXT PRIMARY KEY,
  lead_id TEXT NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  provider_id INTEGER NOT NULL REFERENCES providers(provider_id),
  service_type TEXT NOT NULL,
  is_mandatory BOOLEAN NOT NULL DEFAULT FALSE,
  notification_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (notification_status IN ('pending', 'sent', 'failed')),
  notification_error TEXT,
  notification_attempts INTEGER NOT NULL DEFAULT 0,
  last_notification_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT lead_assignments_unique UNIQUE (lead_id, provider_id)
);

CREATE TABLE IF NOT EXISTS payments (
  payment_id TEXT PRIMARY KEY,
  provider_id INTEGER NOT NULL REFERENCES providers(provider_id),
  plan_name TEXT NOT NULL DEFAULT 'Monthly Lead Pack (10 Leads)',
  amount NUMERIC(10, 2) NOT NULL DEFAULT 999.00,
  currency TEXT NOT NULL DEFAULT 'INR',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'succeeded', 'failed')),
  webhook_event_id TEXT,
  failure_reason TEXT,
  paid_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS webhook_events (
  event_id TEXT PRIMARY KEY,
  event_type TEXT NOT NULL,
  payment_id TEXT,
  provider_id INTEGER,
  status TEXT NOT NULL CHECK (status IN ('processing', 'processed', 'failed_payment', 'duplicate_payment', 'rejected_signature', 'error')),
  message TEXT,
  payload JSONB,
  processed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Indexes for dashboard, filtering, and round-robin performance
CREATE INDEX IF NOT EXISTS idx_providers_rotation ON providers (is_active, monthly_quota, last_assigned_seq, provider_id);
CREATE INDEX IF NOT EXISTS idx_leads_status_created ON leads (status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_leads_service_created ON leads (service_type, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_assignments_provider_created ON lead_assignments (provider_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_assignments_notification ON lead_assignments (notification_status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_payments_provider_created ON payments (provider_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_webhook_events_processed ON webhook_events (processed_at DESC);

-- Idempotent seed data
INSERT INTO services (name, description, mandatory_provider_ids, pool_provider_ids, slots_required)
VALUES
  ('Service 1', 'Primary service routed to Provider 1 (mandatory) plus 2 rotated providers from Providers 2, 3, 4.', ARRAY[1], ARRAY[2, 3, 4], 3),
  ('Service 2', 'Primary service routed to Provider 5 (mandatory) plus 2 rotated providers from Providers 6, 7, 8.', ARRAY[5], ARRAY[6, 7, 8], 3),
  ('Service 3', 'Cross-team service routed to Providers 1 & 4 (mandatory) plus 1 rotated provider from Providers 2, 3, 5, 6, 7, 8.', ARRAY[1, 4], ARRAY[2, 3, 5, 6, 7, 8], 3)
ON CONFLICT (name) DO UPDATE SET
  description = EXCLUDED.description,
  mandatory_provider_ids = EXCLUDED.mandatory_provider_ids,
  pool_provider_ids = EXCLUDED.pool_provider_ids,
  slots_required = EXCLUDED.slots_required;

INSERT INTO providers (provider_id, name, services, monthly_quota_limit, monthly_quota, leads_received, is_active, subscription_status)
VALUES
  (1, 'Provider 1', ARRAY['Service 1', 'Service 3'], 10, 10, 0, TRUE, 'active'),
  (2, 'Provider 2', ARRAY['Service 1', 'Service 3'], 10, 10, 0, TRUE, 'active'),
  (3, 'Provider 3', ARRAY['Service 1', 'Service 3'], 10, 10, 0, TRUE, 'active'),
  (4, 'Provider 4', ARRAY['Service 1', 'Service 3'], 10, 10, 0, TRUE, 'active'),
  (5, 'Provider 5', ARRAY['Service 2', 'Service 3'], 10, 10, 0, TRUE, 'active'),
  (6, 'Provider 6', ARRAY['Service 2', 'Service 3'], 10, 10, 0, TRUE, 'active'),
  (7, 'Provider 7', ARRAY['Service 2', 'Service 3'], 10, 10, 0, TRUE, 'active'),
  (8, 'Provider 8', ARRAY['Service 2', 'Service 3'], 10, 10, 0, TRUE, 'active')
ON CONFLICT (provider_id) DO NOTHING;
