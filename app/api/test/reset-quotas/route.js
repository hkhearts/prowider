import { isAdminAuthenticated, unauthorizedAdminResponse } from '@/lib/auth';
import { resetAllQuotas } from '@/lib/db/repository';

export const dynamic = 'force-dynamic';

export async function POST(request) {
  if (!(await isAdminAuthenticated(request))) {
    return unauthorizedAdminResponse();
  }

  try {
    const result = await resetAllQuotas();

    return Response.json(
      {
        success: true,
        message: 'All 8 provider quotas reset to 10 and marked active.',
        providersUpdated: result.providersUpdated,
        timestamp: new Date().toISOString(),
      },
      { status: 200 }
    );
  } catch (error) {
    console.error('[Reset Quotas Error]', error?.message);
    return Response.json(
      {
        success: false,
        error: 'RESET_ERROR',
        message: error?.message || 'Failed to reset quotas',
      },
      { status: 500 }
    );
  }
}
