import { handlePaymentWebhook } from '@/lib/paymentService';

export const dynamic = 'force-dynamic';

/**
 * POST /api/webhook/payment-success
 *
 * Payment gateway webhook callback endpoint.
 * - Verifies HMAC-SHA256 signature from header `x-webhook-signature` against raw request bytes
 * - Enforces idempotency via unique `eventId` index + payment status guard
 * - Handles `payment.failed` without resetting provider quota
 * - Resets monthly quota to 10 exactly once per succeeded payment inside a DB transaction
 */
export async function POST(request) {
  const rawBody = await request.text();
  const signatureHeader = request.headers.get('x-webhook-signature') || '';

  const result = await handlePaymentWebhook(rawBody, signatureHeader);
  return Response.json(result.body, { status: result.httpStatus });
}
