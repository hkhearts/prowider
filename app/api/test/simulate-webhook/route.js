import crypto from 'crypto';
import { z } from 'zod';
import {
  isAdminAuthenticated,
  signWebhookPayload,
  unauthorizedAdminResponse,
} from '@/lib/auth';
import { createSubscription } from '@/lib/db/repository';
import { handlePaymentWebhook } from '@/lib/paymentService';

export const dynamic = 'force-dynamic';

const simSchema = z.object({
  scenario: z.enum(['success', 'failed', 'duplicate', 'invalid_signature']),
  providerId: z.number().int().min(1).max(8).optional(),
  paymentId: z.string().trim().optional(),
  eventId: z.string().trim().optional(),
});

/**
 * POST /api/test/simulate-webhook
 *
 * Protected admin utility that signs webhook payloads server-side with WEBHOOK_SECRET
 * (so the shared secret is NEVER exposed to the browser) and invokes the real
 * webhook handler.
 */
export async function POST(request) {
  if (!(await isAdminAuthenticated(request))) {
    return unauthorizedAdminResponse();
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return Response.json(
      { success: false, error: 'INVALID_JSON', message: 'Invalid JSON body.' },
      { status: 400 }
    );
  }

  const parsed = simSchema.safeParse({
    ...body,
    providerId: body?.providerId !== undefined ? Number(body.providerId) : 1,
  });

  if (!parsed.success) {
    return Response.json(
      {
        success: false,
        error: 'VALIDATION_ERROR',
        message: parsed.error.issues[0]?.message || 'Invalid simulation request.',
      },
      { status: 400 }
    );
  }

  const { scenario, providerId } = parsed.data;
  let paymentId = parsed.data.paymentId;
  let eventId = parsed.data.eventId;

  // Create a fresh pending payment automatically when needed
  if (!paymentId && scenario !== 'duplicate') {
    const payment = await createSubscription({
      providerId,
      planName: 'Monthly Lead Pack (10 Leads)',
      amount: 999,
    });
    paymentId = payment.paymentId;
  }

  if (!paymentId) {
    return Response.json(
      {
        success: false,
        error: 'MISSING_PAYMENT',
        message: 'Run a successful payment simulation first so there is an event to replay.',
      },
      { status: 400 }
    );
  }

  if (!eventId) {
    if (scenario === 'duplicate') {
      return Response.json(
        {
          success: false,
          error: 'MISSING_EVENT_ID',
          message: 'Run a successful payment simulation first to obtain a real eventId to replay.',
        },
        { status: 400 }
      );
    }
    eventId = `evt_${scenario}_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  }

  const payload = {
    eventId,
    eventType: scenario === 'failed' ? 'payment.failed' : 'payment.success',
    paymentId,
    providerId,
    amount: 999,
    ...(scenario === 'failed'
      ? { failureReason: 'Insufficient funds (simulated gateway decline)' }
      : {}),
  };

  const rawBody = JSON.stringify(payload);
  const signature =
    scenario === 'invalid_signature'
      ? `sha256=${'0'.repeat(64)}`
      : signWebhookPayload(rawBody);

  const result = await handlePaymentWebhook(rawBody, signature);

  return Response.json(
    {
      scenario,
      webhookHttpStatus: result.httpStatus,
      requestMeta: {
        eventId,
        paymentId,
        providerId,
        signatureUsed: scenario === 'invalid_signature' ? 'sha256=0000... (tampered)' : 'valid HMAC-SHA256',
      },
      webhookResponse: result.body,
    },
    { status: 200 }
  );
}
