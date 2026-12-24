import { getLeadsList } from '@/lib/db/repository';

export const dynamic = 'force-dynamic';

export async function GET(request) {
  try {
    const { searchParams } = new URL(request.url);
    const page = Math.max(1, parseInt(searchParams.get('page') || '1', 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(searchParams.get('limit') || '20', 10) || 20));
    const status = searchParams.get('status') || '';
    const serviceType = searchParams.get('serviceType') || '';
    const search = searchParams.get('search') || '';

    const data = await getLeadsList({ page, limit, status, serviceType, search });
    return Response.json({ success: true, ...data }, { status: 200 });
  } catch (error) {
    console.error('[Leads List API Error]', error?.message);
    return Response.json(
      {
        success: false,
        error: 'LIST_ERROR',
        message: error?.message || 'Failed to fetch leads',
      },
      { status: 500 }
    );
  }
}
