import { z } from 'zod';
import { isAdminAuthenticated, unauthorizedAdminResponse } from '@/lib/auth';
import { toggleProviderActive } from '@/lib/db/repository';

export const dynamic = 'force-dynamic';

const schema = z.object({
  providerId: z.number().int().min(1).max(8),
  isActive: z.boolean(),
});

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

  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      {
        success: false,
        error: 'VALIDATION_ERROR',
        message: parsed.error.issues[0]?.message || 'Invalid provider toggle payload.',
      },
      { status: 400 }
    );
  }

  try {
    const provider = await toggleProviderActive(parsed.data.providerId, parsed.data.isActive);
    if (!provider) {
      return Response.json(
        { success: false, error: 'NOT_FOUND', message: `Provider ${parsed.data.providerId} not found.` },
        { status: 404 }
      );
    }

    return Response.json(
      {
        success: true,
        provider,
        message: `${provider.name} is now ${provider.isActive ? 'Active' : 'Inactive'}.`,
      },
      { status: 200 }
    );
  } catch (error) {
    return Response.json(
      {
        success: false,
        error: 'PROVIDER_UPDATE_ERROR',
        message: error?.message || 'Failed to update provider status.',
      },
      { status: 500 }
    );
  }
}
