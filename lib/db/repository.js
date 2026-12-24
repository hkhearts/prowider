import * as mongoRepo from '@/lib/db/mongo';
import * as pgRepo from '@/lib/db/postgres';
import { isPostgresConfigured } from '@/lib/pgConnect';

export function getActiveDbProvider() {
  const requested = (process.env.DB_PROVIDER || '').trim().toLowerCase();
  if (requested === 'postgres' || requested === 'postgresql' || requested === 'pg') {
    return 'postgres';
  }
  if (requested === 'mongodb' || requested === 'mongo' || requested === 'mongoose') {
    return 'mongodb';
  }
  // Auto-select based on configured environment variables
  if (process.env.MONGODB_URI) return 'mongodb';
  if (isPostgresConfigured()) return 'postgres';
  return 'mongodb';
}

function repo() {
  return getActiveDbProvider() === 'postgres' ? 'postgres' : 'mongodb';
}

export async function createLeadWithDistribution(payload) {
  return repo() === 'postgres'
    ? pgRepo.pgCreateLeadWithDistribution(payload)
    : mongoRepo.mongoCreateLeadWithDistribution(payload);
}

export async function updateAssignmentNotification(assignmentId, result) {
  return repo() === 'postgres'
    ? pgRepo.pgUpdateAssignmentNotification(assignmentId, result)
    : mongoRepo.mongoUpdateAssignmentNotification(assignmentId, result);
}

export async function retryPendingAllocations(opts) {
  return repo() === 'postgres'
    ? pgRepo.pgRetryPendingAllocations(opts)
    : mongoRepo.mongoRetryPendingAllocations(opts);
}

export async function getAssignmentsForNotificationRetry(opts) {
  return repo() === 'postgres'
    ? pgRepo.pgGetAssignmentsForNotificationRetry(opts)
    : mongoRepo.mongoGetAssignmentsForNotificationRetry(opts);
}

export async function getDashboardData(opts) {
  return repo() === 'postgres'
    ? pgRepo.pgGetDashboardData(opts)
    : mongoRepo.mongoGetDashboardData(opts);
}

export async function getLeadsList(opts) {
  return repo() === 'postgres'
    ? pgRepo.pgGetLeadsList(opts)
    : mongoRepo.mongoGetLeadsList(opts);
}

export async function toggleProviderActive(providerId, isActive) {
  return repo() === 'postgres'
    ? pgRepo.pgToggleProviderActive(providerId, isActive)
    : mongoRepo.mongoToggleProviderActive(providerId, isActive);
}

export async function createSubscription(payload) {
  return repo() === 'postgres'
    ? pgRepo.pgCreateSubscription(payload)
    : mongoRepo.mongoCreateSubscription(payload);
}

export async function recordRejectedWebhook(payload) {
  return repo() === 'postgres'
    ? pgRepo.pgRecordRejectedWebhook(payload)
    : mongoRepo.mongoRecordRejectedWebhook(payload);
}

export async function processPaymentWebhookRecord(payload) {
  return repo() === 'postgres'
    ? pgRepo.pgProcessPaymentWebhook(payload)
    : mongoRepo.mongoProcessPaymentWebhook(payload);
}

export async function getPaymentHistory() {
  return repo() === 'postgres'
    ? pgRepo.pgGetPaymentHistory()
    : mongoRepo.mongoGetPaymentHistory();
}

export async function resetAllQuotas() {
  return repo() === 'postgres'
    ? pgRepo.pgResetAllQuotas()
    : mongoRepo.mongoResetAllQuotas();
}

export async function getDatabaseHealth() {
  const active = getActiveDbProvider();
  const status = {
    activeProvider: active,
    mongodb: { configured: Boolean(process.env.MONGODB_URI), connected: false },
    postgres: { configured: isPostgresConfigured(), connected: false },
  };

  if (status.mongodb.configured) {
    try {
      const m = await mongoRepo.mongoHealthCheck();
      status.mongodb = { configured: true, ...m };
    } catch (err) {
      status.mongodb = { configured: true, connected: false, error: err.message };
    }
  }

  if (status.postgres.configured) {
    try {
      const p = await pgRepo.pgHealthCheck();
      status.postgres = { configured: true, ...p };
    } catch (err) {
      status.postgres = { configured: true, connected: false, error: err.message };
    }
  }

  return status;
}
