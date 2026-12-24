import { isAdminAuthenticated, unauthorizedAdminResponse } from '@/lib/auth';
import { submitLeadWorkflow } from '@/lib/leadService';
import { VALID_SERVICE_TYPES } from '@/lib/constants';

export const dynamic = 'force-dynamic';

function randomPhone() {
  const first = 6 + Math.floor(Math.random() * 4);
  const rest = Array.from({ length: 9 }, () => Math.floor(Math.random() * 10)).join('');
  return `${first}${rest}`;
}

export async function POST(request) {
  if (!(await isAdminAuthenticated(request))) {
    return unauthorizedAdminResponse();
  }

  const { searchParams } = new URL(request.url);
  let body = {};
  try {
    body = await request.json();
  } catch {
    body = {};
  }

  const requestedCount = parseInt(searchParams.get('count') || body?.count || '10', 10);
  const count = Math.min(30, Math.max(1, Number.isNaN(requestedCount) ? 10 : requestedCount));
  const simulateNotificationFailure = Boolean(body?.simulateNotificationFailure);
  const fixedService = VALID_SERVICE_TYPES.includes(body?.serviceType) ? body.serviceType : null;
  const fixedPhone = typeof body?.phone === 'string' && body.phone.trim() ? body.phone.trim() : null;
  const fixedName =
    typeof body?.customerName === 'string' && body.customerName.trim()
      ? body.customerName.trim()
      : null;
  const fixedCity =
    typeof body?.city === 'string' && body.city.trim() ? body.city.trim() : null;

  const names = [
    'Aarav Mehta',
    'Diya Sharma',
    'Rohan Verma',
    'Ananya Nair',
    'Kabir Patel',
    'Sneha Reddy',
    'Vikram Joshi',
    'Priya Iyer',
  ];
  const cities = ['Mumbai', 'Delhi', 'Bengaluru', 'Pune', 'Chennai', 'Hyderabad', 'Kochi'];

  // Run all requests concurrently directly against the transactional workflow
  const startedAt = Date.now();
  const requests = Array.from({ length: count }, (_, i) => {
    const phone = count === 1 && fixedPhone ? fixedPhone : randomPhone();
    const serviceType = fixedService || VALID_SERVICE_TYPES[i % VALID_SERVICE_TYPES.length];
    const customerName =
      count === 1 && fixedName ? fixedName : names[i % names.length];
    const city = count === 1 && fixedCity ? fixedCity : cities[i % cities.length];

    return submitLeadWorkflow({
      customerName,
      phone,
      city,
      serviceType,
      description:
        count === 1 && body?.description
          ? body.description
          : `Automated test enquiry #${i + 1} (${serviceType})`,
      simulateNotificationFailure,
    }).then((res) => {
      const b = res.body;
      if (b.success && b.status === 'assigned') {
        return {
          status: 'success',
          leadId: b.leadId,
          phone,
          serviceType,
          providers: b.providers,
          failedNotifications: b.failedNotifications || 0,
          message: b.message,
        };
      }
      if (b.success && b.status === 'pending_allocation') {
        return {
          status: 'pending_allocation',
          leadId: b.leadId,
          phone,
          serviceType,
          providers: [],
          message: b.pendingReason || b.message,
        };
      }
      if (b.error === 'DUPLICATE_LEAD') {
        return { status: 'duplicate', phone, serviceType, message: b.message };
      }
      return { status: 'error', phone, serviceType, message: b.message };
    });
  });

  const results = await Promise.all(requests);
  const durationMs = Date.now() - startedAt;

  const successful = results.filter((r) => r.status === 'success').length;
  const pendingAllocation = results.filter((r) => r.status === 'pending_allocation').length;
  const duplicates = results.filter((r) => r.status === 'duplicate').length;
  const errors = results.filter((r) => r.status === 'error').length;
  const notificationFailures = results.reduce((s, r) => s + (r.failedNotifications || 0), 0);

  return Response.json(
    {
      success: true,
      summary: {
        total: count,
        successful,
        pendingAllocation,
        duplicates,
        errors,
        notificationFailures,
        durationMs,
        successRate: `${Math.round(((successful + pendingAllocation) / count) * 100)}%`,
      },
      results,
    },
    { status: 200 }
  );
}
