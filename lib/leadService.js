import { z } from 'zod';
import {
  createLeadWithDistribution,
  getAssignmentsForNotificationRetry,
  retryPendingAllocations,
  updateAssignmentNotification,
} from '@/lib/db/repository';
import { isValidPhone, normalizePhone, VALID_SERVICE_TYPES } from '@/lib/constants';
import { sendProviderLeadNotification } from '@/lib/notifications';

export const createLeadSchema = z.object({
  customerName: z.string().trim().min(2, 'Customer name must be at least 2 characters').max(120),
  phone: z.string().trim().min(1, 'Mobile number is required'),
  city: z.string().trim().min(2, 'City is required').max(100),
  serviceType: z.enum(VALID_SERVICE_TYPES, {
    errorMap: () => ({
      message: `Please select a valid service type (${VALID_SERVICE_TYPES.join(', ')}).`,
    }),
  }),
  description: z.string().trim().min(3, 'Please describe your requirement').max(1000),
  simulateNotificationFailure: z.boolean().optional(),
  failNotificationForProviders: z.array(z.number().int().min(1).max(8)).optional(),
});

export async function dispatchNotificationsForAssignments(
  assignments,
  lead,
  { simulateFailure = false, failForProviders = [] } = {}
) {
  if (!assignments || assignments.length === 0) return [];

  return Promise.all(
    assignments.map(async (assignment) => {
      const delivery = await sendProviderLeadNotification({
        providerId: assignment.providerId,
        lead,
        simulateFailure,
        failForProviders,
      });

      const updated = await updateAssignmentNotification(assignment.id, delivery);
      return {
        assignmentId: assignment.id,
        providerId: assignment.providerId,
        status: updated?.notificationStatus || (delivery.ok ? 'sent' : 'failed'),
        error: updated?.notificationError || (delivery.ok ? null : delivery.error),
        attempts: updated?.notificationAttempts || 1,
      };
    })
  );
}

/**
 * Validates, persists, distributes, and dispatches notifications for a lead.
 * Reused by POST /api/leads/create and concurrent load-testing endpoints
 * (avoiding brittle loopback HTTP fetches in serverless environments).
 */
export async function submitLeadWorkflow(rawInput) {
  const parsed = createLeadSchema.safeParse(rawInput);
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0];
    return {
      httpStatus: 400,
      body: {
        success: false,
        error: 'VALIDATION_ERROR',
        message: firstIssue?.message || 'Invalid lead input',
        issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      },
    };
  }

  const normalizedPhone = normalizePhone(parsed.data.phone);
  if (!isValidPhone(normalizedPhone)) {
    return {
      httpStatus: 400,
      body: {
        success: false,
        error: 'VALIDATION_ERROR',
        message: 'Mobile number must contain 10 to 15 digits.',
      },
    };
  }

  try {
    const result = await createLeadWithDistribution({
      customerName: parsed.data.customerName,
      phone: normalizedPhone,
      city: parsed.data.city,
      serviceType: parsed.data.serviceType,
      description: parsed.data.description,
    });

    let notificationResults = [];
    if (result.status === 'assigned' && result.assignments.length > 0) {
      notificationResults = await dispatchNotificationsForAssignments(
        result.assignments,
        result.lead,
        {
          simulateFailure: Boolean(parsed.data.simulateNotificationFailure),
          failForProviders: parsed.data.failNotificationForProviders || [],
        }
      );
    }

    const failedNotifications = notificationResults.filter((n) => n.status === 'failed').length;

    if (result.status === 'pending_allocation') {
      return {
        httpStatus: 201,
        body: {
          success: true,
          status: 'pending_allocation',
          leadId: result.lead.id,
          providers: [],
          pendingReason: result.pendingReason,
          notifications: [],
          failedNotifications: 0,
          message: `Enquiry saved as pending allocation: ${result.pendingReason}`,
        },
      };
    }

    return {
      httpStatus: 201,
      body: {
        success: true,
        status: 'assigned',
        leadId: result.lead.id,
        providers: result.providers,
        pendingReason: null,
        notifications: notificationResults,
        failedNotifications,
        message:
          failedNotifications > 0
            ? `Lead saved and assigned to ${result.providers.length} providers, but ${failedNotifications} notification(s) failed and can be retried.`
            : `Lead created and assigned to ${result.providers.length} providers.`,
      },
    };
  } catch (error) {
    if (error?.code === 'DUPLICATE_LEAD') {
      return {
        httpStatus: 409,
        body: {
          success: false,
          error: 'DUPLICATE_LEAD',
          message: error.message,
        },
      };
    }

    console.error('[Lead Workflow Error]', {
      message: error?.message,
      code: error?.code,
      serviceType: parsed.data.serviceType,
    });

    return {
      httpStatus: 500,
      body: {
        success: false,
        error: 'SERVER_ERROR',
        message: error?.message || 'Unexpected error while saving lead.',
      },
    };
  }
}

export async function retryAllocationWorkflow({ leadId = null, retryAll = false }) {
  const outcomes = await retryPendingAllocations({ leadId, retryAll });

  const enriched = [];
  for (const outcome of outcomes) {
    if (outcome.status === 'assigned' && outcome.assignments?.length > 0 && outcome.lead) {
      const notifications = await dispatchNotificationsForAssignments(
        outcome.assignments,
        outcome.lead
      );
      enriched.push({
        leadId: outcome.leadId,
        serviceType: outcome.serviceType,
        status: outcome.status,
        providers: outcome.providers,
        notifications,
      });
    } else {
      enriched.push({
        leadId: outcome.leadId,
        serviceType: outcome.serviceType,
        status: outcome.status,
        pendingReason: outcome.pendingReason || outcome.message,
      });
    }
  }

  return enriched;
}

export async function retryNotificationsWorkflow({
  assignmentId = null,
  leadId = null,
  retryAll = false,
}) {
  const items = await getAssignmentsForNotificationRetry({ assignmentId, leadId, retryAll });
  if (items.length === 0) {
    return { attempted: 0, sent: 0, failed: 0, results: [] };
  }

  const results = await Promise.all(
    items.map(async (item) => {
      const delivery = await sendProviderLeadNotification({
        providerId: item.providerId,
        lead: item.lead,
        simulateFailure: false,
      });
      const updated = await updateAssignmentNotification(item.id, delivery);
      return {
        assignmentId: item.id,
        leadId: item.lead.id,
        providerId: item.providerId,
        status: updated?.notificationStatus || (delivery.ok ? 'sent' : 'failed'),
        error: updated?.notificationError || null,
        attempts: updated?.notificationAttempts || 1,
      };
    })
  );

  return {
    attempted: results.length,
    sent: results.filter((r) => r.status === 'sent').length,
    failed: results.filter((r) => r.status === 'failed').length,
    results,
  };
}
