import { submitLeadWorkflow } from '@/lib/leadService';

export const dynamic = 'force-dynamic';

export async function POST(request) {
  let body;
  try {
    body = await request.json();
  } catch {
    return Response.json(
      {
        success: false,
        error: 'INVALID_JSON',
        message: 'Request body must be valid JSON.',
      },
      { status: 400 }
    );
  }

  // Public customer endpoint must never accept failure-injection flags from untrusted callers
  const sanitized = {
    customerName: body?.customerName,
    phone: body?.phone,
    city: body?.city,
    serviceType: body?.serviceType,
    description: body?.description,
  };

  const result = await submitLeadWorkflow(sanitized);
  return Response.json(result.body, { status: result.httpStatus });
}
