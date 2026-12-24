import { getDashboardData } from '@/lib/db/repository';

export const dynamic = 'force-dynamic';

export async function GET(request) {
  try {
    const { searchParams } = new URL(request.url);
    const search = searchParams.get('search') || '';
    const serviceFilter = searchParams.get('service') || 'All';
    const page = Math.max(1, parseInt(searchParams.get('page') || '1', 10) || 1);
    const limit = Math.min(50, Math.max(1, parseInt(searchParams.get('limit') || '5', 10) || 5));

    const data = await getDashboardData({ search, serviceFilter, page, limit });

    return Response.json(
      {
        success: true,
        ...data,
      },
      { status: 200 }
    );
  } catch (error) {
    console.error('[Dashboard API Error]', error?.message);
    return Response.json(
      {
        success: false,
        error: 'DASHBOARD_ERROR',
        message: error?.message || 'Failed to fetch dashboard data',
      },
      { status: 500 }
    );
  }
}
