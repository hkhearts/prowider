import { z } from 'zod';
import { createSubscription } from '@/lib/db/repository';

export const dynamic = 'force-dynamic';

const subscribeSchema = z.object({
  providerId: z.number().int().min(1).max(8),
  planName: z.string().trim().min(2).max(120).optional(),
  amount: z.number().positive().max(100000).optional(),
});

/**
 * POST /api/subscribe
 *
 * Creates a PENDING payment record for a provider subscription request.
 * IMPORTANT: Does NOT activate the subscription or reset the monthly quota.
 * Activation only occurs when a verified, non-duplicate payment webhook is received
 * at POST /api/webhook/payment-success.
 */
export async function POST(request) {
  let body;
  try {
    body = await request.json();
  } catch {
    return Response.json(
      { success: false, error: 'INVALID_JSON', message: 'Request body must be valid JSON.' },
      { status: 400 }
    );
  }

  const parsed = subscribeSchema.safeParse({
    ...body,
    providerId: Number(body?.providerId),
    amount: body?.amount !== undefined ? Number(body.amount) : undefined,
  });

  if (!parsed.success) {
    return Response.json(
      {
        success: false,
        error: 'VALIDATION_ERROR',
        message: parsed.error.issues[0]?.message || 'Invalid subscription request.',
      },
      { status: 400 }
    );
  }

  try {
    const payment = await createSubscription(parsed.data);
    return Response.json(
      {
        success: true,
        payment,
        quotaReset: false,
        message: `Pending payment ${payment.paymentId} created for Provider ${payment.providerId}. Awaiting verified webhook confirmation before activating subscription.`,
      },
      { status: 201 }
    );
  } catch (error) {
    if (error?.code === 'NOT_FOUND') {
      return Response.json(
        { success: false, error: 'NOT_FOUND', message: error.message },
        { status: 404 }
      );
    }
    console.error('[Subscribe API Error]', error?.message);
    return Response.json(
      {
        success: false,
        error: 'SUBSCRIBE_ERROR',
        message: error?.message || 'Failed to create pending subscription payment.',
      },
      { status: 500 }
    );
  }
}
