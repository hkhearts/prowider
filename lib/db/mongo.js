import mongoose from 'mongoose';
import crypto from 'crypto';
import dbConnect from '@/lib/dbConnect';
import {
  Counter,
  Lead,
  LeadAssignment,
  Payment,
  Provider,
  Service,
  WebhookEvent,
} from '@/models/Schema';
import { MONTHLY_QUOTA_LIMIT } from '@/lib/constants';

function isTransientMongoError(error) {
  const msg = error?.message || '';
  return (
    error?.code === 112 ||
    error?.code === 251 ||
    msg.includes('WriteConflict') ||
    msg.includes('TransientTransactionError') ||
    msg.includes('catalog changes') ||
    msg.includes('ConflictingOperationInTransaction') ||
    msg.includes('Unable to acquire')
  );
}

async function runInTransaction(fn, maxRetries = 12) {
  await dbConnect();
  let attempt = 0;

  while (true) {
    const session = await mongoose.startSession();
    try {
      session.startTransaction();
      const result = await fn(session);
      await session.commitTransaction();
      return result;
    } catch (error) {
      if (session.inTransaction()) {
        await session.abortTransaction();
      }
      if (isTransientMongoError(error) && attempt < maxRetries) {
        attempt++;
        const delay = Math.min(250, Math.pow(1.6, attempt) * 18) + Math.random() * 25;
        await new Promise((r) => setTimeout(r, delay));
        continue;
      }
      throw error;
    } finally {
      await session.endSession();
    }
  }
}

async function nextSequence(session, count = 1) {
  const doc = await Counter.findOneAndUpdate(
    { key: 'allocation_seq' },
    { $inc: { seq: count } },
    { returnDocument: 'after', upsert: true, session }
  );
  return doc.seq - count + 1;
}

/**
 * Evaluates and reserves 3 providers for a service inside an active MongoDB session.
 * Never violates mandatory provider rules: returns { ok: false, reason } without
 * modifying any provider quota if a mandatory or pool provider is unavailable.
 */
async function reserveProvidersForService(serviceType, session) {
  const service = await Service.findOne({ name: serviceType }).session(session);
  if (!service) {
    throw new Error(`Service rule not found in database: ${serviceType}`);
  }

  const allCandidateIds = Array.from(
    new Set([...service.mandatoryProviderIds, ...service.poolProviderIds])
  );
  const candidates = await Provider.find({
    providerId: { $in: allCandidateIds },
  })
    .session(session)
    .lean();

  const byId = new Map(candidates.map((p) => [p.providerId, p]));

  // Check mandatory providers strictly before mutating any quota
  for (const mandatoryId of service.mandatoryProviderIds) {
    const prov = byId.get(mandatoryId);
    if (!prov) {
      return {
        ok: false,
        reason: `Mandatory Provider ${mandatoryId} is missing from database for ${serviceType}.`,
      };
    }
    if (!prov.isActive) {
      return {
        ok: false,
        reason: `Mandatory Provider ${mandatoryId} is inactive and cannot receive new ${serviceType} leads.`,
      };
    }
    if (prov.monthlyQuota <= 0) {
      return {
        ok: false,
        reason: `Mandatory Provider ${mandatoryId} has exhausted monthly quota (0/${prov.monthlyQuotaLimit || MONTHLY_QUOTA_LIMIT}).`,
      };
    }
  }

  const slotsNeeded = (service.slotsRequired || 3) - service.mandatoryProviderIds.length;
  const eligiblePool = service.poolProviderIds
    .filter((id) => !service.mandatoryProviderIds.includes(id))
    .map((id) => byId.get(id))
    .filter((p) => p && p.isActive && p.monthlyQuota > 0)
    .sort((a, b) => {
      const seqDiff = (a.lastAssignedSeq || 0) - (b.lastAssignedSeq || 0);
      if (seqDiff !== 0) return seqDiff;
      const timeDiff =
        new Date(a.lastAssignedAt || 0).getTime() - new Date(b.lastAssignedAt || 0).getTime();
      if (timeDiff !== 0) return timeDiff;
      return a.providerId - b.providerId;
    });

  if (eligiblePool.length < slotsNeeded) {
    return {
      ok: false,
      reason: `Insufficient active providers with remaining quota in ${serviceType} pool. Needed ${slotsNeeded}, found ${eligiblePool.length}.`,
    };
  }

  const selectedPool = eligiblePool.slice(0, slotsNeeded).map((p) => p.providerId);
  const selectedIds = [...service.mandatoryProviderIds, ...selectedPool];

  // Guarantee uniqueness & exact count of 3
  if (selectedIds.length !== 3 || new Set(selectedIds).size !== 3) {
    return {
      ok: false,
      reason: `Allocation invariant failed for ${serviceType}: expected 3 unique providers.`,
    };
  }

  const now = new Date();
  const baseSeq = await nextSequence(session, selectedIds.length);

  for (let i = 0; i < selectedIds.length; i++) {
    const pid = selectedIds[i];
    const updated = await Provider.findOneAndUpdate(
      {
        providerId: pid,
        isActive: true,
        monthlyQuota: { $gt: 0 },
      },
      {
        $inc: { monthlyQuota: -1, leadsReceived: 1 },
        $set: {
          lastAssignedAt: now,
          lastAssignedSeq: baseSeq + i,
        },
      },
      { returnDocument: 'after', session }
    );
    if (!updated) {
      throw new Error(`WriteConflict: provider ${pid} changed during allocation`);
    }
  }

  return {
    ok: true,
    assignedProviders: selectedIds,
    mandatorySet: new Set(service.mandatoryProviderIds),
  };
}

export async function mongoCreateLeadWithDistribution({
  customerName,
  phone,
  city,
  serviceType,
  description,
}) {
  try {
    return await runInTransaction(async (session) => {
      const reservation = await reserveProvidersForService(serviceType, session);
      const now = new Date();

      const leadDoc = {
        customerName,
        phone,
        city,
        serviceType,
        description,
        assignedProviders: reservation.ok ? reservation.assignedProviders : [],
        status: reservation.ok ? 'assigned' : 'pending_allocation',
        pendingReason: reservation.ok ? null : reservation.reason,
        allocationAttempts: 1,
        createdAt: now,
      };

      const [createdLead] = await Lead.create([leadDoc], { session });

      let assignments = [];
      if (reservation.ok) {
        const assignmentDocs = reservation.assignedProviders.map((providerId) => ({
          leadId: createdLead._id,
          providerId,
          serviceType,
          isMandatory: reservation.mandatorySet.has(providerId),
          notificationStatus: 'pending',
          notificationAttempts: 0,
        }));
        const inserted = await LeadAssignment.insertMany(assignmentDocs, { session });
        assignments = inserted.map((a) => ({
          id: a._id.toString(),
          leadId: createdLead._id.toString(),
          providerId: a.providerId,
          isMandatory: a.isMandatory,
          notificationStatus: a.notificationStatus,
        }));
      }

      return {
        status: reservation.ok ? 'assigned' : 'pending_allocation',
        lead: {
          id: createdLead._id.toString(),
          customerName: createdLead.customerName,
          phone: createdLead.phone,
          city: createdLead.city,
          serviceType: createdLead.serviceType,
          description: createdLead.description,
          assignedProviders: createdLead.assignedProviders,
          status: createdLead.status,
          pendingReason: createdLead.pendingReason,
          createdAt: createdLead.createdAt.toISOString(),
        },
        providers: createdLead.assignedProviders,
        pendingReason: createdLead.pendingReason,
        assignments,
      };
    });
  } catch (error) {
    if (error?.code === 11000) {
      const dupErr = new Error(
        `An enquiry with mobile number ${phone} for ${serviceType} already exists.`
      );
      dupErr.code = 'DUPLICATE_LEAD';
      throw dupErr;
    }
    throw error;
  }
}

export async function mongoUpdateAssignmentNotification(assignmentId, result) {
  await dbConnect();
  const update = result.ok
    ? {
        $set: {
          notificationStatus: 'sent',
          notificationError: null,
          lastNotificationAt: new Date(),
        },
        $inc: { notificationAttempts: 1 },
      }
    : {
        $set: {
          notificationStatus: 'failed',
          notificationError: result.error || 'Notification delivery failed',
          lastNotificationAt: new Date(),
        },
        $inc: { notificationAttempts: 1 },
      };

  const doc = await LeadAssignment.findByIdAndUpdate(assignmentId, update, {
    returnDocument: 'after',
  }).lean();

  if (!doc) return null;
  return {
    id: doc._id.toString(),
    leadId: doc.leadId.toString(),
    providerId: doc.providerId,
    notificationStatus: doc.notificationStatus,
    notificationError: doc.notificationError,
    notificationAttempts: doc.notificationAttempts,
  };
}

export async function mongoRetryPendingAllocations({ leadId = null, retryAll = false }) {
  await dbConnect();
  const filter = { status: 'pending_allocation' };
  if (leadId) {
    if (!mongoose.Types.ObjectId.isValid(leadId)) {
      throw new Error('Invalid lead ID format');
    }
    filter._id = leadId;
  } else if (!retryAll) {
    throw new Error('Provide either leadId or retryAll: true');
  }

  const pendingLeads = await Lead.find(filter).sort({ createdAt: 1 }).lean();
  const outcomes = [];

  for (const target of pendingLeads) {
    const outcome = await runInTransaction(async (session) => {
      const lead = await Lead.findOne({
        _id: target._id,
        status: 'pending_allocation',
      }).session(session);
      if (!lead) {
        return {
          leadId: target._id.toString(),
          status: 'skipped',
          message: 'Lead is no longer pending allocation.',
          assignments: [],
        };
      }

      const reservation = await reserveProvidersForService(lead.serviceType, session);
      lead.allocationAttempts = (lead.allocationAttempts || 0) + 1;

      if (!reservation.ok) {
        lead.pendingReason = reservation.reason;
        await lead.save({ session });
        return {
          leadId: lead._id.toString(),
          serviceType: lead.serviceType,
          status: 'still_pending',
          pendingReason: reservation.reason,
          assignments: [],
        };
      }

      lead.assignedProviders = reservation.assignedProviders;
      lead.status = 'assigned';
      lead.pendingReason = null;
      await lead.save({ session });

      const assignments = [];
      for (const pid of reservation.assignedProviders) {
        const upserted = await LeadAssignment.findOneAndUpdate(
          { leadId: lead._id, providerId: pid },
          {
            $setOnInsert: {
              leadId: lead._id,
              providerId: pid,
              serviceType: lead.serviceType,
              isMandatory: reservation.mandatorySet.has(pid),
              notificationStatus: 'pending',
              notificationAttempts: 0,
            },
          },
          { upsert: true, returnDocument: 'after', session }
        );
        assignments.push({
          id: upserted._id.toString(),
          leadId: lead._id.toString(),
          providerId: upserted.providerId,
          notificationStatus: upserted.notificationStatus,
        });
      }

      return {
        leadId: lead._id.toString(),
        serviceType: lead.serviceType,
        lead: {
          id: lead._id.toString(),
          customerName: lead.customerName,
          phone: lead.phone,
          city: lead.city,
          serviceType: lead.serviceType,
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

export async function mongoGetAssignmentsForNotificationRetry({
  assignmentId = null,
  leadId = null,
  retryAll = false,
}) {
  await dbConnect();
  const filter = { notificationStatus: { $in: ['failed', 'pending'] } };

  if (assignmentId) {
    if (!mongoose.Types.ObjectId.isValid(assignmentId)) {
      throw new Error('Invalid assignment ID format');
    }
    filter._id = assignmentId;
  } else if (leadId) {
    if (!mongoose.Types.ObjectId.isValid(leadId)) {
      throw new Error('Invalid lead ID format');
    }
    filter.leadId = leadId;
  } else if (!retryAll) {
    throw new Error('Provide assignmentId, leadId, or retryAll: true');
  }

  const rows = await LeadAssignment.find(filter).populate('leadId').sort({ createdAt: 1 }).lean();

  return rows
    .filter((r) => r.leadId)
    .map((r) => ({
      id: r._id.toString(),
      providerId: r.providerId,
      lead: {
        id: r.leadId._id.toString(),
        customerName: r.leadId.customerName,
        phone: r.leadId.phone,
        city: r.leadId.city,
        serviceType: r.leadId.serviceType,
        description: r.leadId.description,
      },
    }));
}

export async function mongoGetDashboardData({
  search = '',
  serviceFilter = '',
  page = 1,
  limit = 5,
}) {
  await dbConnect();

  const [services, providers, allLeads, allAssignments, pendingLeads] = await Promise.all([
    Service.find({}).sort({ name: 1 }).lean(),
    Provider.find({}).sort({ providerId: 1 }).lean(),
    Lead.find({}).sort({ createdAt: -1 }).lean(),
    LeadAssignment.find({}).sort({ createdAt: -1 }).lean(),
    Lead.find({ status: 'pending_allocation' }).sort({ createdAt: -1 }).lean(),
  ]);

  const leadMap = new Map(allLeads.map((l) => [l._id.toString(), l]));
  const query = search.trim().toLowerCase();

  const providersResponse = providers.map((p) => {
    const provAssignments = allAssignments.filter((a) => a.providerId === p.providerId);

    const enrichedLeads = provAssignments
      .map((a) => {
        const lead = leadMap.get(a.leadId.toString());
        if (!lead) return null;
        return {
          assignmentId: a._id.toString(),
          leadId: lead._id.toString(),
          customerName: lead.customerName,
          phone: lead.phone,
          city: lead.city,
          serviceType: lead.serviceType,
          description: lead.description,
          status: lead.status,
          isMandatory: a.isMandatory,
          notificationStatus: a.notificationStatus,
          notificationError: a.notificationError,
          notificationAttempts: a.notificationAttempts,
          receivedAt: (a.createdAt || lead.createdAt).toISOString(),
        };
      })
      .filter(Boolean);

    const filteredLeads = enrichedLeads.filter((l) => {
      if (serviceFilter && serviceFilter !== 'All' && l.serviceType !== serviceFilter) {
        return false;
      }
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

    const totalFiltered = filteredLeads.length;
    const totalPages = Math.max(1, Math.ceil(totalFiltered / limit));
    const safePage = Math.min(Math.max(1, page), totalPages);
    const start = (safePage - 1) * limit;
    const pagedLeads = filteredLeads.slice(start, start + limit);

    return {
      providerId: p.providerId,
      name: p.name,
      services: p.services || [],
      monthlyQuotaLimit: p.monthlyQuotaLimit || MONTHLY_QUOTA_LIMIT,
      monthlyQuota: p.monthlyQuota,
      leadsReceived: p.leadsReceived,
      totalAssigned: enrichedLeads.length,
      failedNotifications: enrichedLeads.filter((l) => l.notificationStatus === 'failed').length,
      isActive: p.isActive !== false,
      subscriptionStatus: p.subscriptionStatus || 'active',
      subscriptionUpdatedAt: p.subscriptionUpdatedAt
        ? new Date(p.subscriptionUpdatedAt).toISOString()
        : null,
      lastAssignedAt: p.lastAssignedAt ? new Date(p.lastAssignedAt).toISOString() : new Date(0).toISOString(),
      lastAssignedSeq: p.lastAssignedSeq || 0,
      leads: pagedLeads,
      pagination: {
        page: safePage,
        limit,
        total: totalFiltered,
        totalPages,
      },
    };
  });

  const failedNotificationList = allAssignments
    .filter((a) => a.notificationStatus === 'failed')
    .map((a) => {
      const lead = leadMap.get(a.leadId.toString());
      return {
        assignmentId: a._id.toString(),
        leadId: a.leadId.toString(),
        providerId: a.providerId,
        serviceType: a.serviceType,
        customerName: lead?.customerName || 'Unknown',
        phone: lead?.phone || '',
        notificationError: a.notificationError,
        notificationAttempts: a.notificationAttempts,
        lastNotificationAt: a.lastNotificationAt ? new Date(a.lastNotificationAt).toISOString() : null,
      };
    });

  const stats = {
    totalLeads: allLeads.length,
    assignedLeads: allLeads.filter((l) => l.status === 'assigned').length,
    pendingAllocations: pendingLeads.length,
    totalQuotaRemaining: providers.reduce((sum, p) => sum + p.monthlyQuota, 0),
    totalQuotaCapacity: providers.reduce((sum, p) => sum + (p.monthlyQuotaLimit || MONTHLY_QUOTA_LIMIT), 0),
    totalLeadsAssigned: allAssignments.length,
    cycleLeadsAssigned: providers.reduce((sum, p) => sum + p.leadsReceived, 0),
    activeProviders: providers.filter((p) => p.isActive !== false).length,
    failedNotifications: failedNotificationList.length,
    averageLeadsPerProvider: (
      providers.reduce((sum, p) => sum + p.leadsReceived, 0) / Math.max(1, providers.length)
    ).toFixed(1),
  };

  return {
    dbProvider: 'mongodb',
    timestamp: new Date().toISOString(),
    services: services.map((s) => ({
      name: s.name,
      description: s.description,
      mandatoryProviderIds: s.mandatoryProviderIds,
      poolProviderIds: s.poolProviderIds,
      slotsRequired: s.slotsRequired,
    })),
    providers: providersResponse,
    pendingLeads: pendingLeads.map((l) => ({
      id: l._id.toString(),
      customerName: l.customerName,
      phone: l.phone,
      city: l.city,
      serviceType: l.serviceType,
      description: l.description,
      pendingReason: l.pendingReason,
      allocationAttempts: l.allocationAttempts || 0,
      createdAt: l.createdAt.toISOString(),
    })),
    failedNotifications: failedNotificationList,
    stats,
  };
}

export async function mongoGetLeadsList({ page = 1, limit = 20, status = '', serviceType = '', search = '' }) {
  await dbConnect();
  const filter = {};
  if (status && status !== 'All') filter.status = status;
  if (serviceType && serviceType !== 'All') filter.serviceType = serviceType;
  if (search.trim()) {
    const regex = new RegExp(search.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    filter.$or = [
      { customerName: regex },
      { phone: regex },
      { city: regex },
      { description: regex },
    ];
  }

  const skip = (page - 1) * limit;
  const [leads, total] = await Promise.all([
    Lead.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
    Lead.countDocuments(filter),
  ]);

  const totalPages = Math.max(1, Math.ceil(total / limit));
  return {
    leads: leads.map((l) => ({
      id: l._id.toString(),
      customerName: l.customerName,
      phone: l.phone,
      city: l.city,
      serviceType: l.serviceType,
      description: l.description,
      assignedProviders: l.assignedProviders,
      status: l.status,
      pendingReason: l.pendingReason,
      createdAt: l.createdAt.toISOString(),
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

export async function mongoToggleProviderActive(providerId, isActive) {
  await dbConnect();
  const updated = await Provider.findOneAndUpdate(
    { providerId },
    { $set: { isActive: Boolean(isActive) } },
    { returnDocument: 'after' }
  ).lean();
  if (!updated) return null;
  return {
    providerId: updated.providerId,
    name: updated.name,
    isActive: updated.isActive,
    monthlyQuota: updated.monthlyQuota,
    leadsReceived: updated.leadsReceived,
  };
}

export async function mongoCreateSubscription({ providerId, planName, amount }) {
  await dbConnect();
  const provider = await Provider.findOne({ providerId }).lean();
  if (!provider) {
    const err = new Error(`Provider ${providerId} not found.`);
    err.code = 'NOT_FOUND';
    throw err;
  }

  const paymentId = `pay_${providerId}_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  const payment = await Payment.create({
    paymentId,
    providerId,
    planName: planName || 'Monthly Lead Pack (10 Leads)',
    amount: Number(amount) > 0 ? Number(amount) : 999,
    currency: 'INR',
    status: 'pending',
  });

  // Mark subscription pending WITHOUT activating or resetting quota
  await Provider.updateOne(
    { providerId },
    { $set: { subscriptionStatus: 'pending', subscriptionUpdatedAt: new Date() } }
  );

  return {
    paymentId: payment.paymentId,
    providerId: payment.providerId,
    planName: payment.planName,
    amount: payment.amount,
    currency: payment.currency,
    status: payment.status,
    createdAt: payment.createdAt.toISOString(),
  };
}

export async function mongoRecordRejectedWebhook({ eventType, paymentId, providerId, message, payload }) {
  await dbConnect();
  const auditEventId = `rejected_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
  await WebhookEvent.create({
    eventId: auditEventId,
    eventType: eventType || 'unknown',
    paymentId: paymentId || null,
    providerId: providerId ? Number(providerId) : null,
    status: 'rejected_signature',
    message,
    payload: payload || null,
    processedAt: new Date(),
  });
}

export async function mongoProcessPaymentWebhook({
  eventId,
  eventType,
  paymentId,
  providerId,
  failureReason,
  rawPayload,
}) {
  try {
    return await runInTransaction(async (session) => {
      // Unique index on eventId atomically blocks duplicate webhook deliveries
      const [eventDoc] = await WebhookEvent.create(
        [
          {
            eventId,
            eventType,
            paymentId,
            providerId,
            status: 'processing',
            payload: rawPayload,
            processedAt: new Date(),
          },
        ],
        { session }
      );

      const payment = await Payment.findOne({ paymentId }).session(session);
      if (!payment) {
        eventDoc.status = 'error';
        eventDoc.message = `Payment record ${paymentId} not found.`;
        await eventDoc.save({ session });
        return {
          httpStatus: 404,
          body: {
            success: false,
            error: 'PAYMENT_NOT_FOUND',
            message: `Payment ${paymentId} does not exist.`,
          },
        };
      }

      if (providerId && Number(providerId) !== payment.providerId) {
        eventDoc.status = 'error';
        eventDoc.message = `Provider ID mismatch for payment ${paymentId}.`;
        await eventDoc.save({ session });
        return {
          httpStatus: 400,
          body: {
            success: false,
            error: 'PROVIDER_MISMATCH',
            message: `Payment ${paymentId} belongs to Provider ${payment.providerId}, not ${providerId}.`,
          },
        };
      }

      if (eventType === 'payment.failed') {
        if (payment.status === 'succeeded') {
          eventDoc.status = 'duplicate_payment';
          eventDoc.message = 'Ignored payment.failed for an already succeeded payment.';
          await eventDoc.save({ session });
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

        payment.status = 'failed';
        payment.failureReason = failureReason || 'Card declined by issuer (simulated)';
        payment.webhookEventId = eventId;
        await payment.save({ session });

        await Provider.updateOne(
          { providerId: payment.providerId },
          { $set: { subscriptionStatus: 'failed', subscriptionUpdatedAt: new Date() } },
          { session }
        );

        eventDoc.status = 'failed_payment';
        eventDoc.message = payment.failureReason;
        await eventDoc.save({ session });

        return {
          httpStatus: 200,
          body: {
            success: true,
            status: 'payment_failed',
            eventId,
            paymentId: payment.paymentId,
            providerId: payment.providerId,
            quotaReset: false,
            message: `Payment failed recorded for Provider ${payment.providerId}. Quota was NOT reset.`,
          },
        };
      }

      // Payment success: guard against second distinct eventId for same payment
      if (payment.status === 'succeeded') {
        eventDoc.status = 'duplicate_payment';
        eventDoc.message = `Payment ${paymentId} was already settled; quota was NOT reset again.`;
        await eventDoc.save({ session });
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

      const now = new Date();
      payment.status = 'succeeded';
      payment.webhookEventId = eventId;
      payment.paidAt = now;
      payment.failureReason = null;
      await payment.save({ session });

      const provider = await Provider.findOneAndUpdate(
        { providerId: payment.providerId },
        {
          $set: {
            monthlyQuota: MONTHLY_QUOTA_LIMIT,
            leadsReceived: 0,
            isActive: true,
            subscriptionStatus: 'active',
            subscriptionUpdatedAt: now,
          },
        },
        { returnDocument: 'after', session }
      );

      if (!provider) {
        throw new Error(`Provider ${payment.providerId} not found during webhook processing.`);
      }

      eventDoc.status = 'processed';
      eventDoc.message = `Activated subscription & reset quota to ${MONTHLY_QUOTA_LIMIT} for Provider ${provider.providerId}.`;
      await eventDoc.save({ session });

      return {
        httpStatus: 200,
        body: {
          success: true,
          status: 'subscription_activated',
          eventId,
          paymentId: payment.paymentId,
          providerId: provider.providerId,
          monthlyQuota: provider.monthlyQuota,
          quotaReset: true,
          message: `Subscription activated for Provider ${provider.providerId} and monthly quota reset to ${provider.monthlyQuota}.`,
        },
      };
    });
  } catch (error) {
    if (error?.code === 11000) {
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

export async function mongoGetPaymentHistory() {
  await dbConnect();
  const [payments, events] = await Promise.all([
    Payment.find({}).sort({ createdAt: -1 }).limit(30).lean(),
    WebhookEvent.find({}).sort({ processedAt: -1 }).limit(40).lean(),
  ]);

  return {
    payments: payments.map((p) => ({
      paymentId: p.paymentId,
      providerId: p.providerId,
      planName: p.planName,
      amount: p.amount,
      currency: p.currency,
      status: p.status,
      webhookEventId: p.webhookEventId,
      failureReason: p.failureReason,
      paidAt: p.paidAt ? new Date(p.paidAt).toISOString() : null,
      createdAt: p.createdAt.toISOString(),
    })),
    webhookEvents: events.map((e) => ({
      eventId: e.eventId,
      eventType: e.eventType,
      paymentId: e.paymentId,
      providerId: e.providerId,
      status: e.status,
      message: e.message,
      processedAt: e.processedAt ? new Date(e.processedAt).toISOString() : e.createdAt.toISOString(),
    })),
  };
}

export async function mongoResetAllQuotas() {
  await dbConnect();
  const result = await Provider.updateMany(
    {},
    {
      $set: {
        monthlyQuota: MONTHLY_QUOTA_LIMIT,
        leadsReceived: 0,
        isActive: true,
        subscriptionStatus: 'active',
        subscriptionUpdatedAt: new Date(),
        lastAssignedAt: new Date(0),
        lastAssignedSeq: 0,
      },
    }
  );
  await Counter.updateOne({ key: 'allocation_seq' }, { $set: { seq: 0 } }, { upsert: true });
  return { providersUpdated: result.modifiedCount };
}

export async function mongoHealthCheck() {
  await dbConnect();
  const [services, providers] = await Promise.all([
    Service.countDocuments(),
    Provider.countDocuments(),
  ]);
  return { connected: true, services, providers };
}
