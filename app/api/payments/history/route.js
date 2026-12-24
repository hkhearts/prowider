import { isAdminAuthenticated, unauthorizedAdminResponse } from '@/lib/auth';
import { getPaymentHistory } from '@/lib/db/repository';

export const dynamic = 'force-dynamic';

export async function GET(request) {
  if (!(await isAdminAuthenticated(request))) {
    return unauthorizedAdminResponse();
  }

  try {
    const history = await getPaymentHistory();
    return Response.json({ success: true, ...history }, { status: 200 });
  } catch (error) {
    console.error('[Payment History API Error]', error?.message);
    return Response.json(
      {
        success: false,
        error: 'HISTORY_ERROR',
        message: error?.message || 'Failed to load payment history.',
      },
      { status: 500 }
    );
  }
}
