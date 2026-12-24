/**
 * Simulated email notification dispatcher for provider lead deliveries.
 *
 * In production, replace `deliverEmail` with Resend, SendGrid, SES, or SMTP.
 * Crucially, notifications run AFTER the lead + assignments are committed in a DB
 * transaction so a mail outage can never roll back or lose a customer lead.
 */
export async function sendProviderLeadNotification({
  providerId,
  lead,
  simulateFailure = false,
  failForProviders = [],
}) {
  const shouldFail =
    Boolean(simulateFailure) ||
    (Array.isArray(failForProviders) && failForProviders.includes(providerId));

  // Small realistic async latency (5–15ms)
  await new Promise((resolve) => setTimeout(resolve, 5 + Math.floor(Math.random() * 10)));

  if (shouldFail) {
    return {
      ok: false,
      error: `SMTP delivery failed for Provider ${providerId} (simulated mail server timeout)`,
    };
  }

  // Successful delivery record (no PII logged noisily in production)
  return {
    ok: true,
    messageId: `msg_p${providerId}_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
    to: `provider-${providerId}@prowider.example`,
    subject: `New ${lead.serviceType} lead in ${lead.city}`,
  };
}
