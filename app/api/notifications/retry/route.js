import { isAdminAuthenticated, unauthorizedAdminResponse } from '@/lib/auth';
import { retryNotificationsWorkflow } from '@/lib/leadService';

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
    const assignmentId = body?.assignmentId || null;
    const leadId = body?.leadId || null;
    const retryAll = Boolean(body?.retryAll) || (!assignmentId && !leadId);

    const summary = await retryNotificationsWorkflow({ assignmentId, leadId, retryAll });

    return Response.json(
      {
        success: true,
        ...summary,
        message:
          summary.attempted === 0
            ? 'No failed or pending notifications to retry.'
            : `Retried ${summary.attempted} notification(s): ${summary.sent} sent, ${summary.failed} failed. Zero duplicate assignments created.`,
      },
      { status: 200 }
    );
  } catch (error) {
    console.error('[Retry Notification Error]', error?.message);
    return Response.json(
      {
        success: false,
        error: 'RETRY_NOTIFICATION_ERROR',
        message: error?.message || 'Failed to retry notifications.',
      },
      { status: 500 }
    );
  }
}
