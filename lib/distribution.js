// Legacy compatibility wrapper — active transactional distribution lives in
// lib/db/mongo.js and lib/db/postgres.js, orchestrated by lib/leadService.js.
export { createLeadWithDistribution, retryPendingAllocations } from '@/lib/db/repository';
