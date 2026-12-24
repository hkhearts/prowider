import mongoose from 'mongoose';
import { Counter, Provider, Service, Lead, LeadAssignment, Payment, WebhookEvent } from '@/models/Schema';
import { MONTHLY_QUOTA_LIMIT, SEED_PROVIDERS, SEED_SERVICES } from '@/lib/constants';

let cached = global.mongoose;

if (!cached) {
  cached = global.mongoose = { conn: null, promise: null, seeded: false };
}

async function seedMongoData() {
  // Upsert persistent service allocation rules
  for (const svc of SEED_SERVICES) {
    await Service.updateOne(
      { name: svc.name },
      { $setOnInsert: svc },
      { upsert: true }
    );
  }

  // Upsert 8 providers without overwriting live quotas/active status
  for (const prov of SEED_PROVIDERS) {
    await Provider.updateOne(
      { providerId: prov.providerId },
      {
        $setOnInsert: {
          providerId: prov.providerId,
          name: prov.name,
          monthlyQuotaLimit: MONTHLY_QUOTA_LIMIT,
          monthlyQuota: MONTHLY_QUOTA_LIMIT,
          leadsReceived: 0,
          isActive: true,
          subscriptionStatus: 'active',
          subscriptionUpdatedAt: new Date(),
          lastAssignedAt: new Date(0),
          lastAssignedSeq: 0,
        },
        $set: {
          services: prov.services,
        },
      },
      { upsert: true }
    );
  }

  // Ensure monotonic allocation sequence counter exists
  await Counter.updateOne(
    { key: 'allocation_seq' },
    { $setOnInsert: { key: 'allocation_seq', seq: 0 } },
    { upsert: true }
  );

  // Backfill services field / defaults on pre-existing providers from earlier schema
  await Provider.updateMany(
    { isActive: { $exists: false } },
    { $set: { isActive: true } }
  );
  await Provider.updateMany(
    { monthlyQuotaLimit: { $exists: false } },
    { $set: { monthlyQuotaLimit: MONTHLY_QUOTA_LIMIT } }
  );
  await Provider.updateMany(
    { lastAssignedSeq: { $exists: false } },
    { $set: { lastAssignedSeq: 0 } }
  );
  await Provider.updateMany(
    { subscriptionStatus: { $exists: false } },
    { $set: { subscriptionStatus: 'active' } }
  );

  // Ensure critical unique indexes are synced in Atlas
  await Promise.allSettled([
    Lead.createIndexes(),
    LeadAssignment.createIndexes(),
    Provider.createIndexes(),
    Service.createIndexes(),
    Payment.createIndexes(),
    WebhookEvent.createIndexes(),
    Counter.createIndexes(),
  ]);
}

async function dbConnect() {
  const MONGODB_URI = process.env.MONGODB_URI;
  if (!MONGODB_URI) {
    throw new Error('Please define the MONGODB_URI environment variable.');
  }

  if (cached.conn && cached.seeded) {
    return cached.conn;
  }

  if (!cached.promise) {
    cached.promise = mongoose
      .connect(MONGODB_URI, {
        bufferCommands: false,
        maxPoolSize: 20,
      })
      .then(async (m) => {
        if (!cached.seeded) {
          await seedMongoData();
          cached.seeded = true;
        }
        return m;
      })
      .catch((err) => {
        cached.promise = null;
        throw err;
      });
  }

  cached.conn = await cached.promise;
  return cached.conn;
}

export default dbConnect;
