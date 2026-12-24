import crypto from 'crypto';
import { cookies } from 'next/headers';

export const ADMIN_COOKIE_NAME = 'prowider_admin_session';

export function getWebhookSecret() {
  const secret = process.env.WEBHOOK_SECRET;
  if (secret && secret.trim().length > 0) {
    return secret.trim();
  }
  if (process.env.NODE_ENV === 'production') {
    throw new Error('WEBHOOK_SECRET environment variable must be configured in production.');
  }
  return 'dev-local-webhook-secret-change-me';
}

export function getAdminSecret() {
  const secret = process.env.ADMIN_TEST_SECRET;
  if (secret && secret.trim().length > 0) {
    return secret.trim();
  }
  if (process.env.NODE_ENV === 'production') {
    throw new Error('ADMIN_TEST_SECRET environment variable must be configured in production.');
  }
  return 'prowider-admin-2026';
}

export function safeCompare(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) {
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

export function signWebhookPayload(rawBody) {
  const hmac = crypto
    .createHmac('sha256', getWebhookSecret())
    .update(rawBody, 'utf8')
    .digest('hex');
  return `sha256=${hmac}`;
}

export function verifyWebhookSignature(rawBody, signatureHeader) {
  if (!signatureHeader || typeof signatureHeader !== 'string') {
    return false;
  }
  const provided = signatureHeader.trim().replace(/^sha256=/i, '');
  if (!/^[a-f0-9]{64}$/i.test(provided)) {
    return false;
  }
  const expected = crypto
    .createHmac('sha256', getWebhookSecret())
    .update(rawBody, 'utf8')
    .digest('hex');
  return safeCompare(provided.toLowerCase(), expected.toLowerCase());
}

function getSessionSigningKey() {
  return crypto
    .createHash('sha256')
    .update(`prowider-session:${getAdminSecret()}`)
    .digest('hex');
}

export function createAdminSessionToken() {
  const payload = Buffer.from(
    JSON.stringify({
      role: 'admin',
      exp: Date.now() + 24 * 60 * 60 * 1000,
    })
  ).toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSessionSigningKey())
    .update(payload)
    .digest('base64url');
  return `${payload}.${sig}`;
}

export function verifyAdminSessionToken(token) {
  if (!token || typeof token !== 'string') return false;
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const [payload, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', getSessionSigningKey())
    .update(payload)
    .digest('base64url');
  if (!safeCompare(sig, expectedSig)) return false;

  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    return parsed?.role === 'admin' && typeof parsed.exp === 'number' && parsed.exp > Date.now();
  } catch {
    return false;
  }
}

export async function isAdminAuthenticated(request) {
  try {
    const headerKey = request?.headers?.get('x-admin-key');
    if (headerKey && safeCompare(headerKey.trim(), getAdminSecret())) {
      return true;
    }

    const cookieStore = await cookies();
    const token = cookieStore.get(ADMIN_COOKIE_NAME)?.value;
    if (token && verifyAdminSessionToken(token)) {
      return true;
    }
  } catch {
    return false;
  }
  return false;
}

export function unauthorizedAdminResponse() {
  return Response.json(
    {
      success: false,
      error: 'UNAUTHORIZED',
      message: 'Admin authentication required to access testing and subscription controls.',
    },
    { status: 401 }
  );
}
