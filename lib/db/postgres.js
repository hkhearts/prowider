import crypto from 'crypto';
import getPgPool from '@/lib/pgConnect';
import { MONTHLY_QUOTA_LIMIT } from '@/lib/constants';

function isTransientPgError(error) {
  return error?.code === '40001' || error?.code === '40P01';
}

async function runInPgTransaction(fn, maxRetries = 10) {
  const pool = await getPgPool();
  let attempt = 0;

  while (true) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      if (isTransientPgError(error) && attempt < maxRetries) {
        attempt++;
        const delay = Math.min(200, Math.pow(1.5, attempt) * 15) + Math.random() * 20;
        await new Promise((r) => setTimeout(r, delay));
        continue;
      }
      throw error;
    } finally {
      client.release();
    }
  }
}

/**
 * Locks all candidate providers in ascending provider_id order to prevent deadlocks
 * under heavy simultaneous requests.
 */
async function reserveProvidersPg(serviceType, client) {
  const svcRes = await client.query(`SELECT * FROM services WHERE name = $1`, [serviceType]);
  if (svcRes.rowCount === 0) {
    throw new Error(`Service rule not found in PostgreSQL: ${serviceType}`);
  }
  const service = svcRes.rows[0];
  const mandatoryIds = service.mandatory_provider_ids || [];
  const poolIds = service.pool_provider_ids || [];
  const slotsRequired = service.slots_required || 3;

  const allIds = Array.from(new Set([...mandatoryIds, ...poolIds])).sort((a, b) => a - b);

  // Deterministic lock ordering avoids deadlocks across concurrent transactions
  const provRes = await client.query(
    `SELECT * FROM providers WHERE provider_id = ANY($1::int[]) ORDER BY provider_id ASC FOR UPDATE`,
    [allIds]
  );

  const byId = new Map(provRes.rows.map((p) => [p.provider_id, p]));

  for (const mandatoryId of mandatoryIds) {
    const prov = byId.get(mandatoryId);
    if (!prov) {
      return {
        ok: false,
        reason: `Mandatory Provider ${mandatoryId} is missing from database for ${serviceType}.`,
      };
    }
    if (!prov.is_active) {
      return {
        ok: false,
        reason: `Mandatory Provider ${mandatoryId} is inactive and cannot receive new ${serviceType} leads.`,
      };
    }
    if (prov.monthly_quota <= 0) {
      return {
        ok: false,
        reason: `Mandatory Provider ${mandatoryId} has exhausted monthly quota (0/${prov.monthly_quota_limit}).`,
      };
    }
  }

  const slotsNeeded = slotsRequired - mandatoryIds.length;
  const eligiblePool = poolIds
    .filter((id) => !mandatoryIds.includes(id))
    .map((id) => byId.get(id))
    .filter((p) => p && p.is_active && p.monthly_quota > 0)
    .sort((a, b) => {
      const seqDiff = Number(a.last_assigned_seq) - Number(b.last_assigned_seq);
      if (seqDiff !== 0) return seqDiff;
      const timeDiff = new Date(a.last_assigned_at).getTime() - new Date(b.last_assigned_at).getTime();
      if (timeDiff !== 0) return timeDiff;
      return a.provider_id - b.provider_id;
    });

  if (eligiblePool.length < slotsNeeded) {
    return {
      ok: false,
      reason: `Insufficient active providers with remaining quota in ${serviceType} pool. Needed ${slotsNeeded}, found ${eligiblePool.length}.`,
    };
  }

  const selectedIds = [...mandatoryIds, ...eligiblePool.slice(0, slotsNeeded).map((p) => p.provider_id)];
  if (selectedIds.length !== 3 || new Set(selectedIds).size !== 3) {
    return {
      ok: false,
      reason: `Allocation invariant failed for ${serviceType}: expected 3 unique providers.`,
    };
  }

  for (const pid of selectedIds) {
    const seqRes = await client.query(`SELECT nextval('allocation_seq') AS seq`);
    const seq = Number(seqRes.rows[0].seq);
    const upd = await client.query(
      `UPDATE providers
       SET monthly_quota = monthly_quota - 1,
           leads_received = leads_received + 1,
           last_assigned_at = NOW(),
           last_assigned_seq = $2,
           updated_at = NOW()
       WHERE provider_id = $1 AND is_active = TRUE AND monthly_quota > 0`,
      [pid, seq]
    );
    if (upd.rowCount !== 1) {
      throw new Error(`Provider ${pid} quota update failed unexpectedly`);
    }
  }

  return {
    ok: true,
    assignedProviders: selectedIds,
    mandatorySet: new Set(mandatoryIds),
  };
}

export async function pgCreateLeadWithDistribution({
  customerName,
  phone,
  city,
  serviceType,
  description,
}) {
  try {
    return await runInPgTransaction(async (client) => {
      const reservation = await reserveProvidersPg(serviceType, client);
      const leadId = crypto.randomUUID();
      const status = reservation.ok ? 'assigned' : 'pending_allocation';
      const assigned = reservation.ok ? reservation.assignedProviders : [];
      const reason = reservation.ok ? null : reservation.reason;

      const leadRes = await client.query(
        `INSERT INTO leads (id, customer_name, phone, city, service_type, description, assigned_providers, status, pending_reason, allocation_attempts)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 1)
         RETURNING *`,
        [leadId, customerName, phone, city, serviceType, description, assigned, status, reason]
      );
      const row = leadRes.rows[0];

      const assignments = [];
      if (reservation.ok) {
        for (const pid of assigned) {
          const aid = crypto.randomUUID();
          await client.query(
            `INSERT INTO lead_assignments (id, lead_id, provider_id, service_type, is_mandatory, notification_status, notification_attempts)
             VALUES ($1, $2, $3, $4, $5, 'pending', 0)`,
            [aid, leadId, pid, serviceType, reservation.mandatorySet.has(pid)]
          );
          assignments.push({
            id: aid,
            leadId,
            providerId: pid,
            isMandatory: reservation.mandatorySet.has(pid),
            notificationStatus: 'pending',
          });
        }
      }

      return {
        status,
        lead: {
          id: row.id,
          customerName: row.customer_name,
          phone: row.phone,
          city: row.city,
          serviceType: row.service_type,
          description: row.description,
          assignedProviders: row.assigned_providers,
          status: row.status,
          pendingReason: row.pending_reason,
          createdAt: new Date(row.created_at).toISOString(),
        },
        providers: row.assigned_providers,
        pendingReason: row.pending_reason,
        assignments,
      };
    });
  } catch (error) {
    if (error?.code === '23505') {
      const dupErr = new Error(
        `An enquiry with mobile number ${phone} for ${serviceType} already exists.`
      );
      dupErr.code = 'DUPLICATE_LEAD';
      throw dupErr;
    }
    throw error;
  }
}

export async function pgUpdateAssignmentNotification(assignmentId, result) {
  const pool = await getPgPool();
  const status = result.ok ? 'sent' : 'failed';
  const errMsg = result.ok ? null : result.error || 'Notification delivery failed';

  const res = await pool.query(
    `UPDATE lead_assignments
     SET notification_status = $2,
         notification_error = $3,
         notification_attempts = notification_attempts + 1,
         last_notification_at = NOW(),
         updated_at = NOW()
     WHERE id = $1
     RETURNING *`,
    [assignmentId, status, errMsg]
  );

  if (res.rowCount === 0) return null;
  const r = res.rows[0];
  return {
    id: r.id,
    leadId: r.lead_id,
    providerId: r.provider_id,
    notificationStatus: r.notification_status,
    notificationError: r.notification_error,
    notificationAttempts: r.notification_attempts,
  };
}

export async function pgRetryPendingAllocations({ leadId = null, retryAll = false }) {
  const pool = await getPgPool();
  let targets = [];
  if (leadId) {
    const r = await pool.query(
      `SELECT id FROM leads WHERE id = $1 AND status = 'pending_allocation'`,
      [leadId]
    );
    targets = r.rows.map((x) => x.id);
  } else if (retryAll) {
    const r = await pool.query(
      `SELECT id FROM leads WHERE status = 'pending_allocation' ORDER BY created_at ASC`
    );
    targets = r.rows.map((x) => x.id);
  } else {
    throw new Error('Provide either leadId or retryAll: true');
  }

  const outcomes = [];
  for (const id of targets) {
    const outcome = await runInPgTransaction(async (client) => {
      const leadRes = await client.query(
        `SELECT * FROM leads WHERE id = $1 AND status = 'pending_allocation' FOR UPDATE`,
        [id]
      );
      if (leadRes.rowCount === 0) {
        return { leadId: id, status: 'skipped', message: 'Lead no longer pending', assignments: [] };
      }
      const lead = leadRes.rows[0];
      const reservation = await reserveProvidersPg(lead.service_type, client);

      if (!reservation.ok) {
        await client.query(
          `UPDATE leads SET pending_reason = $2, allocation_attempts = allocation_attempts + 1, updated_at = NOW() WHERE id = $1`,
          [id, reservation.reason]
        );
        return {
          leadId: id,
          serviceType: lead.service_type,
          status: 'still_pending',
          pendingReason: reservation.reason,
          assignments: [],
        };
      }

      await client.query(
        `UPDATE leads
         SET assigned_providers = $2,
             status = 'assigned',
             pending_reason = NULL,
             allocation_attempts = allocation_attempts + 1,
             updated_at = NOW()
         WHERE id = $1`,
        [id, reservation.assignedProviders]
      );

      const assignments = [];
      for (const pid of reservation.assignedProviders) {
        const aid = crypto.randomUUID();
        const ins = await client.query(
          `INSERT INTO lead_assignments (id, lead_id, provider_id, service_type, is_mandatory, notification_status, notification_attempts)
           VALUES ($1, $2, $3, $4, $5, 'pending', 0)
           ON CONFLICT (lead_id, provider_id) DO UPDATE SET updated_at = NOW()
           RETURNING *`,
          [aid, id, pid, lead.service_type, reservation.mandatorySet.has(pid)]
        );
        assignments.push({
          id: ins.rows[0].id,
          leadId: id,
          providerId: pid,
          notificationStatus: ins.rows[0].notification_status,
        });
      }

      return {
        leadId: id,
        serviceType: lead.service_type,
        lead: {
          id: lead.id,
          customerName: lead.customer_name,
          phone: lead.phone,
          city: lead.city,
          serviceType: lead.service_type,
          description: lead.description,
        },
        status: 'assigned',
        providers: reservation.assignedProviders,
        assignments,
      };
    });
    outcomes.push(outcome);
  }
  return outcomes;
}

export async function pgGetAssignmentsForNotificationRetry({
  assignmentId = null,
  leadId = null,
  retryAll = false,
}) {
  const pool = await getPgPool();
  const params = [];
  let where = `a.notification_status IN ('failed', 'pending')`;
  if (assignmentId) {
    params.push(assignmentId);
    where += ` AND a.id = $${params.length}`;
  } else if (leadId) {
    params.push(leadId);
    where += ` AND a.lead_id = $${params.length}`;
  } else if (!retryAll) {
    throw new Error('Provide assignmentId, leadId, or retryAll: true');
  }

  const res = await pool.query(
    `SELECT a.id AS assignment_id, a.provider_id, l.id AS lead_id, l.customer_name, l.phone, l.city, l.service_type, l.description
     FROM lead_assignments a
     JOIN leads l ON l.id = a.lead_id
     WHERE ${where}
     ORDER BY a.created_at ASC`,
    params
  );

  return res.rows.map((r) => ({
    id: r.assignment_id,
    providerId: r.provider_id,
    lead: {
      id: r.lead_id,
      customerName: r.customer_name,
      phone: r.phone,
      city: r.city,
      serviceType: r.service_type,
      description: r.description,
    },
  }));
}

export async function pgGetDashboardData({
  search = '',
  serviceFilter = '',
  page = 1,
  limit = 5,
}) {
  const pool = await getPgPool();
  const [svcRes, provRes, leadRes, assignRes] = await Promise.all([
    pool.query(`SELECT * FROM services ORDER BY name ASC`),
    pool.query(`SELECT * FROM providers ORDER BY provider_id ASC`),
    pool.query(`SELECT * FROM leads ORDER BY created_at DESC`),
    pool.query(`SELECT * FROM lead_assignments ORDER BY created_at DESC`),
  ]);

  const leadMap = new Map(leadRes.rows.map((l) => [l.id, l]));
  const query = search.trim().toLowerCase();

  const providers = provRes.rows.map((p) => {
    const provAssigns = assignRes.rows.filter((a) => a.provider_id === p.provider_id);
    const enriched = provAssigns
      .map((a) => {
        const l = leadMap.get(a.lead_id);
        if (!l) return null;
        return {
          assignmentId: a.id,
          leadId: l.id,
          customerName: l.customer_name,
          phone: l.phone,
          city: l.city,
          serviceType: l.service_type,
          description: l.description,
          status: l.status,
          isMandatory: a.is_mandatory,
          notificationStatus: a.notification_status,
          notificationError: a.notification_error,
          notificationAttempts: a.notification_attempts,
          receivedAt: new Date(a.created_at).toISOString(),
        };
      })
      .filter(Boolean);

    const filtered = enriched.filter((l) => {
      if (serviceFilter && serviceFilter !== 'All' && l.serviceType !== serviceFilter) return false;
      if (query) {
        return (
          l.customerName.toLowerCase().includes(query) ||
          l.phone.toLowerCase().includes(query) ||
          l.city.toLowerCase().includes(query) ||
          l.description.toLowerCase().includes(query) ||
          l.serviceType.toLowerCase().includes(query)
        );
      }
      return true;
    });

    const totalFiltered = filtered.length;
    const totalPages = Math.max(1, Math.ceil(totalFiltered / limit));
    const safePage = Math.min(Math.max(1, page), totalPages);
    const start = (safePage - 1) * limit;

    return {
      providerId: p.provider_id,
      name: p.name,
      services: p.services || [],
      monthlyQuotaLimit: p.monthly_quota_limit,
      monthlyQuota: p.monthly_quota,
      leadsReceived: p.leads_received,
      totalAssigned: enriched.length,
      failedNotifications: enriched.filter((l) => l.notificationStatus === 'failed').length,
      isActive: p.is_active,
      subscriptionStatus: p.subscription_status,
      subscriptionUpdatedAt: p.subscription_updated_at
        ? new Date(p.subscription_updated_at).toISOString()
        : null,
      lastAssignedAt: new Date(p.last_assigned_at).toISOString(),
      lastAssignedSeq: Number(p.last_assigned_seq),
      leads: filtered.slice(start, start + limit),
      pagination: { page: safePage, limit, total: totalFiltered, totalPages },
    };
  });

  const pendingLeads = leadRes.rows
    .filter((l) => l.status === 'pending_allocation')
    .map((l) => ({
      id: l.id,
      customerName: l.customer_name,
      phone: l.phone,
      city: l.city,
      serviceType: l.service_type,
      description: l.description,
      pendingReason: l.pending_reason,
      allocationAttempts: l.allocation_attempts,
      createdAt: new Date(l.created_at).toISOString(),
    }));

  const failedNotifications = assignRes.rows
    .filter((a) => a.notification_status === 'failed')
    .map((a) => {
      const l = leadMap.get(a.lead_id);
      return {
        assignmentId: a.id,
        leadId: a.lead_id,
        providerId: a.provider_id,
        serviceType: a.service_type,
        customerName: l?.customer_name || 'Unknown',
        phone: l?.phone || '',
        notificationError: a.notification_error,
        notificationAttempts: a.notification_attempts,
        lastNotificationAt: a.last_notification_at
          ? new Date(a.last_notification_at).toISOString()
          : null,
      };
    });

  return {
    dbProvider: 'postgres',
    timestamp: new Date().toISOString(),
    services: svcRes.rows.map((s) => ({
      name: s.name,
      description: s.description,
      mandatoryProviderIds: s.mandatory_provider_ids,
      poolProviderIds: s.pool_provider_ids,
      slotsRequired: s.slots_required,
    })),
    providers,
    pendingLeads,
    failedNotifications,
    stats: {
      totalLeads: leadRes.rowCount,
      assignedLeads: leadRes.rows.filter((l) => l.status === 'assigned').length,
      pendingAllocations: pendingLeads.length,
      totalQuotaRemaining: provRes.rows.reduce((s, p) => s + p.monthly_quota, 0),
      totalQuotaCapacity: provRes.rows.reduce((s, p) => s + p.monthly_quota_limit, 0),
      totalLeadsAssigned: assignRes.rowCount,
      cycleLeadsAssigned: provRes.rows.reduce((s, p) => s + p.leads_received, 0),
      activeProviders: provRes.rows.filter((p) => p.is_active).length,
      failedNotifications: failedNotifications.length,
      averageLeadsPerProvider: (
        provRes.rows.reduce((s, p) => s + p.leads_received, 0) / Math.max(1, provRes.rowCount)
      ).toFixed(1),
    },
  };
}

export async function pgGetLeadsList({ page = 1, limit = 20, status = '', serviceType = '', search = '' }) {
  const pool = await getPgPool();
  const conditions = [];
  const params = [];

  if (status && status !== 'All') {
    params.push(status);
    conditions.push(`status = $${params.length}`);
  }
  if (serviceType && serviceType !== 'All') {
    params.push(serviceType);
    conditions.push(`service_type = $${params.length}`);
  }
  if (search.trim()) {
    params.push(`%${search.trim()}%`);
    conditions.push(
      `(customer_name ILIKE $${params.length} OR phone ILIKE $${params.length} OR city ILIKE $${params.length} OR description ILIKE $${params.length})`
    );
  }
  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
  const offset = (page - 1) * limit;

  const [countRes, rowsRes] = await Promise.all([
    pool.query(`SELECT COUNT(*)::int AS total FROM leads ${where}`, params),
    pool.query(
      `SELECT * FROM leads ${where} ORDER BY created_at DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, limit, offset]
    ),
  ]);

  const total = countRes.rows[0].total;
  const totalPages = Math.max(1, Math.ceil(total / limit));
  return {
    leads: rowsRes.rows.map((l) => ({
      id: l.id,
      customerName: l.customer_name,
      phone: l.phone,
      city: l.city,
      serviceType: l.service_type,
      description: l.description,
      assignedProviders: l.assigned_providers,
      status: l.status,
      pendingReason: l.pending_reason,
      createdAt: new Date(l.created_at).toISOString(),
    })),
    pagination: {
      page,
      limit,
      total,
      pages: totalPages,
      hasNextPage: page < totalPages,
      hasPrevPage: page > 1,
    },
  };
}

export async function pgToggleProviderActive(providerId, isActive) {
  const pool = await getPgPool();
  const res = await pool.query(
    `UPDATE providers SET is_active = $2, updated_at = NOW() WHERE provider_id = $1 RETURNING *`,
    [providerId, Boolean(isActive)]
  );
  if (res.rowCount === 0) return null;
  const p = res.rows[0];
  return {
    providerId: p.provider_id,
    name: p.name,
    isActive: p.is_active,
    monthlyQuota: p.monthly_quota,
    leadsReceived: p.leads_received,
  };
}

export async function pgCreateSubscription({ providerId, planName, amount }) {
  const pool = await getPgPool();
  const provCheck = await pool.query(`SELECT provider_id FROM providers WHERE provider_id = $1`, [
    providerId,
  ]);
  if (provCheck.rowCount === 0) {
    const err = new Error(`Provider ${providerId} not found.`);
    err.code = 'NOT_FOUND';
    throw err;
  }

  const paymentId = `pay_${providerId}_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  const res = await pool.query(
    `INSERT INTO payments (payment_id, provider_id, plan_name, amount, currency, status)
     VALUES ($1, $2, $3, $4, 'INR', 'pending')
     RETURNING *`,
    [
      paymentId,
      providerId,
      planName || 'Monthly Lead Pack (10 Leads)',
      Number(amount) > 0 ? Number(amount) : 999,
    ]
  );

  await pool.query(
    `UPDATE providers SET subscription_status = 'pending', subscription_updated_at = NOW(), updated_at = NOW() WHERE provider_id = $1`,
    [providerId]
  );

  const p = res.rows[0];
  return {
    paymentId: p.payment_id,
    providerId: p.provider_id,
    planName: p.plan_name,
    amount: Number(p.amount),
    currency: p.currency,
    status: p.status,
    createdAt: new Date(p.created_at).toISOString(),
  };
}

export async function pgRecordRejectedWebhook({ eventType, paymentId, providerId, message, payload }) {
  const pool = await getPgPool();
  const auditEventId = `rejected_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
  await pool.query(
    `INSERT INTO webhook_events (event_id, event_type, payment_id, provider_id, status, message, payload)
     VALUES ($1, $2, $3, $4, 'rejected_signature', $5, $6)`,
    [
      auditEventId,
      eventType || 'unknown',
      paymentId || null,
      providerId ? Number(providerId) : null,
      message,
      payload ? JSON.stringify(payload) : null,
    ]
  );
}

export async function pgProcessPaymentWebhook({
  eventId,
  eventType,
  paymentId,
  providerId,
  failureReason,
  rawPayload,
}) {
  try {
    return await runInPgTransaction(async (client) => {
      await client.query(
        `INSERT INTO webhook_events (event_id, event_type, payment_id, provider_id, status, payload)
         VALUES ($1, $2, $3, $4, 'processing', $5)`,
        [eventId, eventType, paymentId, providerId, JSON.stringify(rawPayload)]
      );

      const payRes = await client.query(
        `SELECT * FROM payments WHERE payment_id = $1 FOR UPDATE`,
        [paymentId]
      );
      if (payRes.rowCount === 0) {
        await client.query(
          `UPDATE webhook_events SET status = 'error', message = $2 WHERE event_id = $1`,
          [eventId, `Payment record ${paymentId} not found.`]
        );
        return {
          httpStatus: 404,
          body: {
            success: false,
            error: 'PAYMENT_NOT_FOUND',
            message: `Payment ${paymentId} does not exist.`,
          },
        };
      }

      const payment = payRes.rows[0];
      if (providerId && Number(providerId) !== payment.provider_id) {
        await client.query(
          `UPDATE webhook_events SET status = 'error', message = $2 WHERE event_id = $1`,
          [eventId, `Provider ID mismatch for payment ${paymentId}.`]
        );
        return {
          httpStatus: 400,
          body: {
            success: false,
            error: 'PROVIDER_MISMATCH',
            message: `Payment ${paymentId} belongs to Provider ${payment.provider_id}, not ${providerId}.`,
          },
        };
      }

      if (eventType === 'payment.failed') {
        if (payment.status === 'succeeded') {
          await client.query(
            `UPDATE webhook_events SET status = 'duplicate_payment', message = $2 WHERE event_id = $1`,
            [eventId, 'Ignored payment.failed for already succeeded payment.']
          );
          return {
            httpStatus: 409,
            body: {
              success: false,
              duplicate: true,
              error: 'PAYMENT_ALREADY_SUCCEEDED',
              message: 'Payment already succeeded; failure event ignored.',
            },
          };
        }

        const reason = failureReason || 'Card declined by issuer (simulated)';
        await client.query(
          `UPDATE payments SET status = 'failed', failure_reason = $2, webhook_event_id = $3, updated_at = NOW() WHERE payment_id = $1`,
          [paymentId, reason, eventId]
        );
        await client.query(
          `UPDATE providers SET subscription_status = 'failed', subscription_updated_at = NOW(), updated_at = NOW() WHERE provider_id = $1`,
          [payment.provider_id]
        );
        await client.query(
          `UPDATE webhook_events SET status = 'failed_payment', message = $2 WHERE event_id = $1`,
          [eventId, reason]
        );

        return {
          httpStatus: 200,
          body: {
            success: true,
            status: 'payment_failed',
            eventId,
            paymentId,
            providerId: payment.provider_id,
            quotaReset: false,
            message: `Payment failed recorded for Provider ${payment.provider_id}. Quota was NOT reset.`,
          },
        };
      }

      if (payment.status === 'succeeded') {
        await client.query(
          `UPDATE webhook_events SET status = 'duplicate_payment', message = $2 WHERE event_id = $1`,
          [eventId, `Payment ${paymentId} was already settled; quota was NOT reset again.`]
        );
        return {
          httpStatus: 409,
          body: {
            success: false,
            duplicate: true,
            error: 'PAYMENT_ALREADY_PROCESSED',
            eventId,
            paymentId,
            quotaReset: false,
            message: `Payment ${paymentId} already activated subscription. Quota was NOT reset twice.`,
          },
        };
      }

      await client.query(
        `UPDATE payments SET status = 'succeeded', webhook_event_id = $2, paid_at = NOW(), failure_reason = NULL, updated_at = NOW() WHERE payment_id = $1`,
        [paymentId, eventId]
      );
      await client.query(
        `UPDATE providers
         SET monthly_quota = $2,
             leads_received = 0,
             is_active = TRUE,
             subscription_status = 'active',
             subscription_updated_at = NOW(),
             updated_at = NOW()
         WHERE provider_id = $1`,
        [payment.provider_id, MONTHLY_QUOTA_LIMIT]
      );
      await client.query(
        `UPDATE webhook_events SET status = 'processed', message = $2 WHERE event_id = $1`,
        [eventId, `Activated subscription & reset quota to ${MONTHLY_QUOTA_LIMIT} for Provider ${payment.provider_id}.`]
      );

      return {
        httpStatus: 200,
        body: {
          success: true,
          status: 'subscription_activated',
          eventId,
          paymentId,
          providerId: payment.provider_id,
          monthlyQuota: MONTHLY_QUOTA_LIMIT,
          quotaReset: true,
          message: `Subscription activated for Provider ${payment.provider_id} and monthly quota reset to ${MONTHLY_QUOTA_LIMIT}.`,
        },
      };
    });
  } catch (error) {
    if (error?.code === '23505') {
      return {
        httpStatus: 409,
        body: {
          success: false,
          duplicate: true,
          error: 'DUPLICATE_EVENT',
          eventId,
          quotaReset: false,
          message: `Duplicate webhook event '${eventId}' rejected. Quota was NOT reset again.`,
        },
      };
    }
    throw error;
  }
}

export async function pgGetPaymentHistory() {
  const pool = await getPgPool();
  const [payRes, evtRes] = await Promise.all([
    pool.query(`SELECT * FROM payments ORDER BY created_at DESC LIMIT 30`),
    pool.query(`SELECT * FROM webhook_events ORDER BY processed_at DESC LIMIT 40`),
  ]);

  return {
    payments: payRes.rows.map((p) => ({
      paymentId: p.payment_id,
      providerId: p.provider_id,
      planName: p.plan_name,
      amount: Number(p.amount),
      currency: p.currency,
      status: p.status,
      webhookEventId: p.webhook_event_id,
      failureReason: p.failure_reason,
      paidAt: p.paid_at ? new Date(p.paid_at).toISOString() : null,
      createdAt: new Date(p.created_at).toISOString(),
    })),
    webhookEvents: evtRes.rows.map((e) => ({
      eventId: e.event_id,
      eventType: e.event_type,
      paymentId: e.payment_id,
      providerId: e.provider_id,
      status: e.status,
      message: e.message,
      processedAt: new Date(e.processed_at).toISOString(),
    })),
  };
}

export async function pgResetAllQuotas() {
  const pool = await getPgPool();
  const res = await pool.query(
    `UPDATE providers
     SET monthly_quota = $1,
         leads_received = 0,
         is_active = TRUE,
         subscription_status = 'active',
         subscription_updated_at = NOW(),
         last_assigned_at = '1970-01-01T00:00:00.000Z',
         last_assigned_seq = 0,
         updated_at = NOW()`,
    [MONTHLY_QUOTA_LIMIT]
  );
  await pool.query(`ALTER SEQUENCE allocation_seq RESTART WITH 1`);
  return { providersUpdated: res.rowCount };
}

export async function pgHealthCheck() {
  const pool = await getPgPool();
  const [svc, prov] = await Promise.all([
    pool.query(`SELECT COUNT(*)::int AS count FROM services`),
    pool.query(`SELECT COUNT(*)::int AS count FROM providers`),
  ]);
  return {
    connected: true,
    services: svc.rows[0].count,
    providers: prov.rows[0].count,
  };
}
