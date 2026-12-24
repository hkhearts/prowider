import { Pool } from 'pg';
import { MONTHLY_QUOTA_LIMIT, SEED_PROVIDERS, SEED_SERVICES } from '@/lib/constants';

let cached = global.pgPoolCache;

if (!cached) {
  cached = global.pgPoolCache = { pool: null, initPromise: null, initialized: false };
}

export function getPostgresUrl() {
  return (
    process.env.POSTGRES_URL ||
    process.env.DATABASE_URL ||
    process.env.POSTGRES_URL_NON_POOLING ||
    null
  );
}

export function isPostgresConfigured() {
  return Boolean(getPostgresUrl());
}

function createPool(connectionString) {
  const isLocal =
    connectionString.includes('localhost') || connectionString.includes('127.0.0.1');
  return new Pool({
    connectionString,
    max: 15,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 10000,
    ssl: isLocal ? false : { rejectUnauthorized: false },
  });
}

async function bootstrapSchemaAndSeed(pool) {
  const client = await pool.connect();
  try {
    await client.query(`CREATE SEQUENCE IF NOT EXISTS allocation_seq START 1 INCREMENT 1;`);

    await client.query(`
      CREATE TABLE IF NOT EXISTS services (
        name TEXT PRIMARY KEY,
        description TEXT NOT NULL,
        mandatory_provider_ids INTEGER[] NOT NULL,
        pool_provider_ids INTEGER[] NOT NULL,
        slots_required INTEGER NOT NULL DEFAULT 3 CHECK (slots_required = 3),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);

    await client.query(`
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
    `);

    await client.query(`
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
    `);

    await client.query(`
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
    `);

    await client.query(`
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
    `);

    await client.query(`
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
    `);

    await client.query(`CREATE INDEX IF NOT EXISTS idx_providers_rotation ON providers (is_active, monthly_quota, last_assigned_seq, provider_id);`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_leads_status_created ON leads (status, created_at DESC);`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_leads_service_created ON leads (service_type, created_at DESC);`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_assignments_provider_created ON lead_assignments (provider_id, created_at DESC);`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_assignments_notification ON lead_assignments (notification_status, created_at DESC);`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_payments_provider_created ON payments (provider_id, created_at DESC);`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_webhook_events_processed ON webhook_events (processed_at DESC);`);

    for (const svc of SEED_SERVICES) {
      await client.query(
        `INSERT INTO services (name, description, mandatory_provider_ids, pool_provider_ids, slots_required)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (name) DO UPDATE SET
           description = EXCLUDED.description,
           mandatory_provider_ids = EXCLUDED.mandatory_provider_ids,
           pool_provider_ids = EXCLUDED.pool_provider_ids,
           slots_required = EXCLUDED.slots_required`,
        [svc.name, svc.description, svc.mandatoryProviderIds, svc.poolProviderIds, svc.slotsRequired]
      );
    }

    for (const prov of SEED_PROVIDERS) {
      await client.query(
        `INSERT INTO providers (provider_id, name, services, monthly_quota_limit, monthly_quota, leads_received, is_active, subscription_status)
         VALUES ($1, $2, $3, $4, $4, 0, TRUE, 'active')
         ON CONFLICT (provider_id) DO UPDATE SET services = EXCLUDED.services`,
        [prov.providerId, prov.name, prov.services, MONTHLY_QUOTA_LIMIT]
      );
    }
  } finally {
    client.release();
  }
}

export async function getPgPool() {
  const connectionString = getPostgresUrl();
  if (!connectionString) {
    throw new Error('Please define POSTGRES_URL or DATABASE_URL environment variable.');
  }

  if (!cached.pool) {
    cached.pool = createPool(connectionString);
  }

  if (!cached.initialized) {
    if (!cached.initPromise) {
      cached.initPromise = bootstrapSchemaAndSeed(cached.pool)
        .then(() => {
          cached.initialized = true;
        })
        .catch((err) => {
          cached.initPromise = null;
          throw err;
        });
    }
    await cached.initPromise;
  }

  return cached.pool;
}

export default getPgPool;
