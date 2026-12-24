import { getDatabaseHealth } from '@/lib/db/repository';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const health = await getDatabaseHealth();
    const activeStatus = health[health.activeProvider];
    const ok = Boolean(activeStatus?.connected);

    return Response.json(
      {
        success: ok,
        timestamp: new Date().toISOString(),
        ...health,
      },
      { status: ok ? 200 : 503 }
    );
  } catch (error) {
    return Response.json(
      {
        success: false,
        error: 'HEALTH_CHECK_ERROR',
        message: error?.message || 'Health check failed',
      },
      { status: 500 }
    );
  }
}
