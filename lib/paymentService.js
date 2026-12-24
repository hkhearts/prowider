import { z } from 'zod';
import { verifyWebhookSignature } from '@/lib/auth';
import {
  processPaymentWebhookRecord,
  recordRejectedWebhook,
} from '@/lib/db/repository';

const webhookPayloadSchema = z.object({
  eventId: z.string().trim().min(3, 'eventId is required').max(150),
  eventType: z.enum(['payment.success', 'payment.confirmed', 'payment.failed']),
  paymentId: z.string().trim().min(3, 'paymentId is required').max(150),
  providerId: z.number().int().min(1).max(8).optional(),
  amount: z.number().positive().optional(),
  failureReason: z.string().max(300).optional(),
});

/**
 * Verifies HMAC signature, validates payload, and processes payment webhook
 * atomically with idempotency protection.
 */
export async function handlePaymentWebhook(rawBody, signatureHeader) {
  let parsedJson = null;
  try {
    parsedJson = JSON.parse(rawBody);
  } catch {
    return {
      httpStatus: 400,
      body: {
        success: false,
        error: 'INVALID_JSON',
        message: 'Webhook body must be valid JSON.',
      },
    };
  }

  // Verify shared-secret HMAC-SHA256 signature BEFORE trusting any payload fields
  let signatureValid = false;
  try {
    signatureValid = verifyWebhookSignature(rawBody, signatureHeader);
  } catch (err) {
    return {
      httpStatus: 500,
      body: {
        success: false,
        error: 'WEBHOOK_CONFIG_ERROR',
        message: err.message,
      },
    };
  }

  if (!signatureValid) {
    await recordRejectedWebhook({
      eventType: parsedJson?.eventType || 'unknown',
      paymentId: parsedJson?.paymentId || null,
      providerId: parsedJson?.providerId || null,
      message: 'Rejected: missing or invalid HMAC-SHA256 webhook signature.',
      payload: parsedJson,
    }).catch(() => {});

    return {
      httpStatus: 401,
      body: {
        success: false,
        error: 'INVALID_SIGNATURE',
        quotaReset: false,
        message: 'Webhook signature verification failed. Event rejected.',
      },
    };
  }

  const parsed = webhookPayloadSchema.safeParse(parsedJson);
  if (!parsed.success) {
    return {
      httpStatus: 400,
      body: {
        success: false,
        error: 'INVALID_PAYLOAD',
        message: parsed.error.issues[0]?.message || 'Malformed webhook payload.',
      },
    };
  }

  const { eventId, eventType, paymentId, providerId, failureReason } = parsed.data;
  const normalizedType = eventType === 'payment.confirmed' ? 'payment.success' : eventType;

  return processPaymentWebhookRecord({
    eventId,
    eventType: normalizedType,
    paymentId,
    providerId: providerId || null,
    failureReason: failureReason || null,
    rawPayload: parsedJson,
  });
}
