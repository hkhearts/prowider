import { isAdminAuthenticated, unauthorizedAdminResponse } from '@/lib/auth';
import { retryAllocationWorkflow } from '@/lib/leadService';

export const dynamic = 'force-dynamic';

export async function POST(request) {
  if (!(await isAdminAuthenticated(request))) {
    return unauthorizedAdminResponse();
  }

  let body = {};
  try {
    body = await request.json();
  } catch {
    body = {};
  }

  try {
    const leadId = body?.leadId || null;
    const retryAll = Boolean(body?.retryAll) || !leadId;
    const results = await retryAllocationWorkflow({ leadId, retryAll });

    const assigned = results.filter((r) => r.status === 'assigned').length;
    const stillPending = results.filter((r) => r.status === 'still_pending').length;

    return Response.json(
      {
        success: true,
        summary: { attempted: results.length, assigned, stillPending },
        results,
        message:
          results.length === 0
            ? 'No pending leads to allocate.'
            : `Processed ${results.length} pending lead(s): ${assigned} assigned, ${stillPending} still pending.`,
      },
      { status: 200 }
    );
  } catch (error) {
    console.error('[Retry Allocation Error]', error?.message);
    return Response.json(
      {
        success: false,
        error: 'RETRY_ALLOCATION_ERROR',
        message: error?.message || 'Failed to retry lead allocation.',
      },
      { status: 500 }
    );
  }
}
