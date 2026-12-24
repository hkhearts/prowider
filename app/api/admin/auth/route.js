import { cookies } from 'next/headers';
import {
  ADMIN_COOKIE_NAME,
  createAdminSessionToken,
  getAdminSecret,
  isAdminAuthenticated,
  safeCompare,
} from '@/lib/auth';

export const dynamic = 'force-dynamic';

export async function GET(request) {
  const authenticated = await isAdminAuthenticated(request);
  return Response.json({ success: true, authenticated }, { status: 200 });
}

export async function POST(request) {
  let body = {};
  try {
    body = await request.json();
  } catch {
    return Response.json(
      { success: false, error: 'INVALID_JSON', message: 'Invalid JSON body.' },
      { status: 400 }
    );
  }

  const passcode = typeof body?.passcode === 'string' ? body.passcode.trim() : '';
  let expected = '';
  try {
    expected = getAdminSecret();
  } catch (err) {
    return Response.json(
      { success: false, error: 'AUTH_CONFIG_ERROR', message: err.message },
      { status: 500 }
    );
  }

  if (!passcode || !safeCompare(passcode, expected)) {
    return Response.json(
      {
        success: false,
        error: 'INVALID_PASSCODE',
        message: 'Invalid admin passcode.',
      },
      { status: 401 }
    );
  }

  const token = createAdminSessionToken();
  const cookieStore = await cookies();
  cookieStore.set(ADMIN_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: 60 * 60 * 24,
  });

  return Response.json({ success: true, authenticated: true }, { status: 200 });
}

export async function DELETE() {
  const cookieStore = await cookies();
  cookieStore.delete(ADMIN_COOKIE_NAME);
  return Response.json({ success: true, authenticated: false }, { status: 200 });
}
