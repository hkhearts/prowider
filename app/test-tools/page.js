'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';

export default function TestToolsPage() {
  const [authChecked, setAuthChecked] = useState(false);
  const [authenticated, setAuthenticated] = useState(false);
  const [passcode, setPasscode] = useState('');
  const [authError, setAuthError] = useState(null);
  const [authLoading, setAuthLoading] = useState(false);

  const [dashboard, setDashboard] = useState(null);
  const [history, setHistory] = useState({ payments: [], webhookEvents: [] });
  const [health, setHealth] = useState(null);

  const [busyAction, setBusyAction] = useState(null);
  const [banner, setBanner] = useState(null);

  // Single lead generator controls
  const [singleService, setSingleService] = useState('Service 1');
  const [singlePhone, setSinglePhone] = useState('');
  const [simNotifFail, setSimNotifFail] = useState(false);

  // Load test results & validation
  const [generateResults, setGenerateResults] = useState(null);
  const [validationResults, setValidationResults] = useState(null);

  // Payment webhook simulation controls
  const [selectedProviderId, setSelectedProviderId] = useState(1);
  const [lastPayment, setLastPayment] = useState(null);
  const [lastEvent, setLastEvent] = useState(null);
  const [webhookLog, setWebhookLog] = useState(null);

  const broadcastUpdate = () => {
    try {
      if (typeof BroadcastChannel !== 'undefined') {
        const ch = new BroadcastChannel('prowider-updates');
        ch.postMessage({ type: 'ADMIN_UPDATE', at: Date.now() });
        ch.close();
      }
    } catch {
      // Optional
    }
  };

  const loadAll = useCallback(async () => {
    try {
      const [dashRes, histRes, healthRes] = await Promise.all([
        fetch('/api/dashboard?limit=50', { cache: 'no-store' }),
        fetch('/api/payments/history', { cache: 'no-store' }),
        fetch('/api/health', { cache: 'no-store' }),
      ]);
      const [dashJson, histJson, healthJson] = await Promise.all([
        dashRes.json(),
        histRes.json(),
        healthRes.json(),
      ]);
      if (dashJson.success) setDashboard(dashJson);
      if (histJson.success) setHistory({ payments: histJson.payments, webhookEvents: histJson.webhookEvents });
      setHealth(healthJson);
      return dashJson;
    } catch {
      return null;
    }
  }, []);

  useEffect(() => {
    fetch('/api/admin/auth', { cache: 'no-store' })
      .then((r) => r.json())
      .then((j) => {
        setAuthenticated(Boolean(j.authenticated));
        setAuthChecked(true);
      })
      .catch(() => setAuthChecked(true));
  }, []);

  useEffect(() => {
    if (!authenticated) return;
    const timer = setTimeout(() => {
      loadAll();
    }, 0);
    return () => clearTimeout(timer);
  }, [authenticated, loadAll]);

  const handleLogin = async (e) => {
    e.preventDefault();
    setAuthLoading(true);
    setAuthError(null);
    try {
      const res = await fetch('/api/admin/auth', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ passcode }),
      });
      const data = await res.json();
      if (data.success) {
        setAuthenticated(true);
        setPasscode('');
      } else {
        setAuthError(data.message || 'Invalid passcode.');
      }
    } catch {
      setAuthError('Network error while authenticating.');
    } finally {
      setAuthLoading(false);
    }
  };

  const handleLogout = async () => {
    await fetch('/api/admin/auth', { method: 'DELETE' });
    setAuthenticated(false);
  };

  const runValidation = (genData, dashData) => {
    const successfulLeads = genData.results.filter((r) => r.status === 'success');
    const has3Providers = successfulLeads.every((l) => l.providers && l.providers.length === 3);
    const service1Valid = successfulLeads
      .filter((l) => l.serviceType === 'Service 1')
      .every((l) => l.providers.includes(1));
    const service2Valid = successfulLeads
      .filter((l) => l.serviceType === 'Service 2')
      .every((l) => l.providers.includes(5));
    const service3Valid = successfulLeads
      .filter((l) => l.serviceType === 'Service 3')
      .every((l) => l.providers.includes(1) && l.providers.includes(4));
    const noDuplicates = successfulLeads.every(
      (l) => new Set(l.providers).size === l.providers.length
    );
    const noNegativeQuotas = dashData.providers.every((p) => p.monthlyQuota >= 0);
    const noExceededQuotas = dashData.providers.every(
      (p) => p.monthlyQuota <= (p.monthlyQuotaLimit || 10)
    );

    setValidationResults([
      { name: 'Every assigned lead has exactly 3 providers', passed: has3Providers },
      {
        name: 'Mandatory provider rules satisfied (S1→P1, S2→P5, S3→P1&P4)',
        passed: service1Valid && service2Valid && service3Valid,
      },
      { name: 'Zero duplicate providers on the same lead', passed: noDuplicates },
      { name: 'Zero negative provider quotas', passed: noNegativeQuotas },
      { name: 'No provider exceeded monthly quota cap (10)', passed: noExceededQuotas },
    ]);
  };

  const handleGenerate = async (count) => {
    setBusyAction(`gen-${count}`);
    setBanner(null);
    setGenerateResults(null);
    setValidationResults(null);
    try {
      const res = await fetch(`/api/test/generate-leads?count=${count}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          count,
          simulateNotificationFailure: simNotifFail,
          ...(count === 1
            ? {
                serviceType: singleService,
                phone: singlePhone.trim() || undefined,
              }
            : {}),
        }),
      });
      const data = await res.json();
      if (data.success) {
        setGenerateResults(data);
        const dashData = await loadAll();
        if (dashData?.success) runValidation(data, dashData);
        broadcastUpdate();
        setBanner({
          type: 'success',
          message: `Completed ${count} lead request(s) in ${data.summary.durationMs}ms — ${data.summary.successful} assigned, ${data.summary.pendingAllocation} pending, ${data.summary.duplicates} duplicates, ${data.summary.errors} errors.`,
        });
      } else {
        setBanner({ type: 'error', message: data.message || 'Lead generation failed.' });
      }
    } catch {
      setBanner({ type: 'error', message: 'Network error during load test.' });
    } finally {
      setBusyAction(null);
    }
  };

  const handleCreatePendingSub = async () => {
    setBusyAction('sub-pending');
    setBanner(null);
    setWebhookLog(null);
    try {
      const res = await fetch('/api/subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ providerId: selectedProviderId, amount: 999 }),
      });
      const data = await res.json();
      setWebhookLog({ action: 'POST /api/subscribe', httpStatus: res.status, data });
      if (data.success) {
        setLastPayment(data.payment);
        setBanner({
          type: 'info',
          message: `Pending payment ${data.payment.paymentId} created for Provider ${selectedProviderId}. Quota was NOT reset (awaiting webhook).`,
        });
        await loadAll();
        broadcastUpdate();
      } else {
        setBanner({ type: 'error', message: data.message });
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleWebhookSim = async (scenario) => {
    setBusyAction(`wh-${scenario}`);
    setBanner(null);
    setWebhookLog(null);
    try {
      const body = {
        scenario,
        providerId: selectedProviderId,
        ...(scenario === 'duplicate' && lastEvent
          ? { paymentId: lastEvent.paymentId, eventId: lastEvent.eventId, providerId: lastEvent.providerId }
          : scenario === 'success' && lastPayment?.status === 'pending' && lastPayment.providerId === selectedProviderId
          ? { paymentId: lastPayment.paymentId }
          : {}),
      };

      const res = await fetch('/api/test/simulate-webhook', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      setWebhookLog(data);

      if (scenario === 'success' && data.webhookResponse?.success) {
        setLastEvent({
          eventId: data.requestMeta.eventId,
          paymentId: data.requestMeta.paymentId,
          providerId: data.requestMeta.providerId,
        });
        setLastPayment(null);
        setBanner({ type: 'success', message: data.webhookResponse.message });
      } else if (scenario === 'failed') {
        setBanner({
          type: 'info',
          message: data.webhookResponse?.message || 'Failed payment recorded; quota NOT reset.',
        });
      } else if (scenario === 'duplicate') {
        setBanner({
          type: data.webhookHttpStatus === 409 ? 'success' : 'error',
          message:
            data.webhookResponse?.message ||
            data.message ||
            `Duplicate webhook HTTP ${data.webhookHttpStatus}`,
        });
      } else if (scenario === 'invalid_signature') {
        setBanner({
          type: data.webhookHttpStatus === 401 ? 'success' : 'error',
          message:
            data.webhookResponse?.message ||
            `Invalid signature test returned HTTP ${data.webhookHttpStatus}`,
        });
      } else {
        setBanner({
          type: 'error',
          message: data.webhookResponse?.message || data.message || 'Webhook test failed.',
        });
      }

      await loadAll();
      broadcastUpdate();
    } catch {
      setBanner({ type: 'error', message: 'Network error during webhook simulation.' });
    } finally {
      setBusyAction(null);
    }
  };

  const handleToggleProvider = async (providerId, nextActive) => {
    setBusyAction(`toggle-${providerId}`);
    try {
      const res = await fetch('/api/providers/toggle', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ providerId, isActive: nextActive }),
      });
      const data = await res.json();
      if (data.success) {
        setBanner({ type: 'info', message: data.message });
        await loadAll();
        broadcastUpdate();
      } else {
        setBanner({ type: 'error', message: data.message });
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleRetryAllocation = async (leadId = null) => {
    setBusyAction(leadId ? `alloc-${leadId}` : 'alloc-all');
    try {
      const res = await fetch('/api/leads/retry-allocation', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(leadId ? { leadId } : { retryAll: true }),
      });
      const data = await res.json();
      setBanner({ type: data.success ? 'success' : 'error', message: data.message });
      await loadAll();
      broadcastUpdate();
    } finally {
      setBusyAction(null);
    }
  };

  const handleRetryNotifications = async (assignmentId = null) => {
    setBusyAction(assignmentId ? `notif-${assignmentId}` : 'notif-all');
    try {
      const res = await fetch('/api/notifications/retry', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(assignmentId ? { assignmentId } : { retryAll: true }),
      });
      const data = await res.json();
      setBanner({ type: data.success ? 'success' : 'error', message: data.message });
      await loadAll();
      broadcastUpdate();
    } finally {
      setBusyAction(null);
    }
  };

  const handleResetQuotas = async () => {
    setBusyAction('reset');
    try {
      const res = await fetch('/api/test/reset-quotas', { method: 'POST' });
      const data = await res.json();
      setBanner({ type: data.success ? 'success' : 'error', message: data.message });
      await loadAll();
      broadcastUpdate();
    } finally {
      setBusyAction(null);
    }
  };

  if (!authChecked) {
    return (
      <div className="min-h-[calc(100vh-3.5rem)] bg-zinc-50 flex items-center justify-center">
        <p className="text-sm text-zinc-500">Checking session...</p>
      </div>
    );
  }

  if (!authenticated) {
    return (
      <div className="min-h-[calc(100vh-3.5rem)] bg-zinc-50 flex items-center justify-center px-4">
        <div className="max-w-md w-full bg-white border border-zinc-200 rounded-xl p-6 shadow-sm">
          <h1 className="text-xl font-semibold text-zinc-900">Protected Test Tools</h1>
          <p className="text-sm text-zinc-500 mt-1.5">
            Enter the admin passcode to access load testing, webhook simulation, quota controls, and
            retry utilities. Ordinary visitors cannot activate subscriptions.
          </p>

          {authError && (
            <div className="mt-4 bg-red-50 border border-red-200 rounded-md p-3 text-xs text-red-700">
              {authError}
            </div>
          )}

          <form onSubmit={handleLogin} className="mt-5 space-y-3">
            <input
              type="password"
              value={passcode}
              onChange={(e) => setPasscode(e.target.value)}
              placeholder="Admin passcode (ADMIN_TEST_SECRET)"
              className="w-full px-3 py-2 border border-zinc-300 rounded-md text-sm focus:outline-none focus:border-zinc-500 focus:ring-1 focus:ring-zinc-500"
            />
            <button
              type="submit"
              disabled={authLoading || !passcode.trim()}
              className="w-full bg-zinc-900 hover:bg-zinc-800 disabled:bg-zinc-400 text-white font-medium py-2 px-4 rounded-md text-sm"
            >
              {authLoading ? 'Verifying...' : 'Unlock Test Console'}
            </button>
          </form>
        </div>
      </div>
    );
  }

  const providers = dashboard?.providers || [];
  const pendingLeads = dashboard?.pendingLeads || [];
  const failedNotifications = dashboard?.failedNotifications || [];

  return (
    <div className="min-h-[calc(100vh-3.5rem)] bg-zinc-50 py-8 px-4 sm:px-6 lg:px-8 font-sans">
      <div className="max-w-6xl mx-auto space-y-6">
        {/* HEADER */}
        <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3">
          <div>
            <h1 className="text-2xl font-semibold text-zinc-900 tracking-tight">
              Test Tools Console
            </h1>
            <p className="text-sm text-zinc-500 mt-1">
              End-to-end verification for distribution, concurrency, HMAC webhooks, quotas, and
              recovery.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Link
              href="/dashboard"
              className="px-3 py-1.5 rounded-md border border-zinc-200 bg-white text-xs font-medium text-zinc-800 hover:bg-zinc-50"
            >
              View Dashboard
            </Link>
            <button
              onClick={handleLogout}
              className="px-3 py-1.5 rounded-md border border-zinc-200 bg-white text-xs font-medium text-zinc-600 hover:text-red-600 hover:bg-zinc-50"
            >
              Lock Console
            </button>
          </div>
        </div>

        {/* DB HEALTH STATUS */}
        {health && (
          <div className="bg-white border border-zinc-200 rounded-xl p-4 shadow-sm flex flex-wrap items-center gap-4 text-xs">
            <span className="font-semibold text-zinc-900">
              Active DB: {health.activeProvider === 'postgres' ? 'PostgreSQL' : 'MongoDB Atlas'}
            </span>
            <span className="px-2 py-0.5 rounded-full border border-zinc-200 bg-zinc-50">
              MongoDB Atlas:{' '}
              <strong className={health.mongodb?.connected ? 'text-emerald-700' : 'text-zinc-500'}>
                {health.mongodb?.connected
                  ? 'Connected'
                  : health.mongodb?.configured
                  ? 'Error'
                  : 'Not configured'}
              </strong>
            </span>
            <span className="px-2 py-0.5 rounded-full border border-zinc-200 bg-zinc-50">
              PostgreSQL:{' '}
              <strong className={health.postgres?.connected ? 'text-emerald-700' : 'text-zinc-500'}>
                {health.postgres?.connected
                  ? 'Connected'
                  : health.postgres?.configured
                  ? 'Error'
                  : 'Not configured'}
              </strong>
            </span>
          </div>
        )}

        {/* RESULT BANNER */}
        {banner && (
          <div
            className={`rounded-lg border p-4 text-sm ${
              banner.type === 'success'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : banner.type === 'error'
                ? 'bg-red-50 border-red-200 text-red-800'
                : 'bg-blue-50 border-blue-200 text-blue-800'
            }`}
          >
            {banner.message}
          </div>
        )}

        {/* 1. LEAD GENERATION & CONCURRENCY */}
        <section className="bg-white rounded-xl border border-zinc-200 shadow-sm p-6">
          <h2 className="text-base font-semibold text-zinc-900 mb-1">
            1. Lead Generation &amp; Concurrency Testing
          </h2>
          <p className="text-xs text-zinc-500 mb-4">
            Generate a single test lead or fire 10 / 20 truly concurrent database transactions.
          </p>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 mb-4">
            <select
              value={singleService}
              onChange={(e) => setSingleService(e.target.value)}
              className="px-3 py-2 border border-zinc-300 rounded-md text-sm"
            >
              <option value="Service 1">Service 1</option>
              <option value="Service 2">Service 2</option>
              <option value="Service 3">Service 3</option>
            </select>
            <input
              type="text"
              value={singlePhone}
              onChange={(e) => setSinglePhone(e.target.value)}
              placeholder="Optional phone (for duplicate test)"
              className="px-3 py-2 border border-zinc-300 rounded-md text-sm"
            />
            <label className="flex items-center gap-2 text-xs text-zinc-700 px-3 py-2 border border-zinc-200 rounded-md bg-zinc-50 cursor-pointer">
              <input
                type="checkbox"
                checked={simNotifFail}
                onChange={(e) => setSimNotifFail(e.target.checked)}
              />
              Simulate email notification failure
            </label>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              onClick={() => handleGenerate(1)}
              disabled={busyAction !== null}
              className="bg-zinc-900 hover:bg-zinc-800 disabled:bg-zinc-400 text-white text-xs font-medium px-4 py-2 rounded-md"
            >
              {busyAction === 'gen-1' ? 'Generating...' : 'Generate 1 Test Lead'}
            </button>
            <button
              onClick={() => handleGenerate(10)}
              disabled={busyAction !== null}
              className="bg-zinc-800 hover:bg-zinc-700 disabled:bg-zinc-400 text-white text-xs font-medium px-4 py-2 rounded-md"
            >
              {busyAction === 'gen-10' ? 'Running 10...' : 'Generate 10 Simultaneously'}
            </button>
            <button
              onClick={() => handleGenerate(20)}
              disabled={busyAction !== null}
              className="bg-indigo-700 hover:bg-indigo-600 disabled:bg-zinc-400 text-white text-xs font-medium px-4 py-2 rounded-md"
            >
              {busyAction === 'gen-20' ? 'Running 20...' : 'Generate 20 Simultaneously'}
            </button>
            <button
              onClick={handleResetQuotas}
              disabled={busyAction !== null}
              className="ml-auto bg-white border border-zinc-300 hover:border-red-400 hover:text-red-600 text-zinc-800 text-xs font-medium px-4 py-2 rounded-md"
            >
              {busyAction === 'reset' ? 'Resetting...' : 'Reset All Quotas to 10'}
            </button>
          </div>

          {validationResults && (
            <div className="mt-5 p-4 rounded-lg bg-zinc-50 border border-zinc-200">
              <h3 className="text-xs font-semibold text-zinc-700 uppercase tracking-wide mb-2">
                Automated Invariant Checks
              </h3>
              <ul className="grid grid-cols-1 md:grid-cols-2 gap-1.5 text-xs">
                {validationResults.map((c, idx) => (
                  <li key={idx} className={c.passed ? 'text-emerald-700' : 'text-red-700 font-medium'}>
                    {c.passed ? 'PASS' : 'FAIL'} — {c.name}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {generateResults && (
            <div className="mt-4 overflow-x-auto border border-zinc-200 rounded-lg">
              <table className="w-full text-left text-xs">
                <thead className="bg-zinc-50 text-zinc-500 border-b border-zinc-200">
                  <tr>
                    <th className="px-3 py-2">Phone</th>
                    <th className="px-3 py-2">Service</th>
                    <th className="px-3 py-2">Status</th>
                    <th className="px-3 py-2">Providers / Details</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100">
                  {generateResults.results.map((r, i) => (
                    <tr key={i}>
                      <td className="px-3 py-2 font-mono">{r.phone}</td>
                      <td className="px-3 py-2">{r.serviceType}</td>
                      <td className="px-3 py-2">
                        <span
                          className={`px-2 py-0.5 rounded-full font-medium ${
                            r.status === 'success'
                              ? 'bg-emerald-50 text-emerald-700'
                              : r.status === 'pending_allocation'
                              ? 'bg-amber-50 text-amber-700'
                              : r.status === 'duplicate'
                              ? 'bg-blue-50 text-blue-700'
                              : 'bg-red-50 text-red-700'
                          }`}
                        >
                          {r.status}
                        </span>
                      </td>
                      <td className="px-3 py-2 text-zinc-600">
                        {r.providers?.length > 0 ? `[${r.providers.join(', ')}]` : r.message}
                        {r.failedNotifications > 0 && (
                          <span className="ml-2 text-red-600">
                            ({r.failedNotifications} email failed)
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* 2. SUBSCRIPTION & PAYMENT WEBHOOK SIMULATOR */}
        <section className="bg-white rounded-xl border border-zinc-200 shadow-sm p-6">
          <h2 className="text-base font-semibold text-zinc-900 mb-1">
            2. Subscription &amp; Payment Webhook Simulator
          </h2>
          <p className="text-xs text-zinc-500 mb-4">
            Webhooks are signed server-side with HMAC-SHA256 (<code className="font-mono">WEBHOOK_SECRET</code>{' '}
            is never sent to the browser). Duplicate events and invalid signatures are rejected.
          </p>

          <div className="flex flex-wrap items-center gap-2 mb-4">
            <select
              value={selectedProviderId}
              onChange={(e) => setSelectedProviderId(Number(e.target.value))}
              className="px-3 py-2 border border-zinc-300 rounded-md text-xs"
            >
              {[1, 2, 3, 4, 5, 6, 7, 8].map((id) => (
                <option key={id} value={id}>
                  Provider {id}
                </option>
              ))}
            </select>
            <button
              onClick={handleCreatePendingSub}
              disabled={busyAction !== null}
              className="px-3 py-2 rounded-md border border-zinc-300 bg-white hover:bg-zinc-50 text-xs font-medium"
            >
              Create Pending Payment
            </button>
            <button
              onClick={() => handleWebhookSim('success')}
              disabled={busyAction !== null}
              className="px-3 py-2 rounded-md bg-emerald-700 hover:bg-emerald-600 text-white text-xs font-medium"
            >
              Simulate Successful Payment
            </button>
            <button
              onClick={() => handleWebhookSim('failed')}
              disabled={busyAction !== null}
              className="px-3 py-2 rounded-md bg-amber-600 hover:bg-amber-500 text-white text-xs font-medium"
            >
              Simulate Failed Payment
            </button>
            <button
              onClick={() => handleWebhookSim('duplicate')}
              disabled={busyAction !== null || !lastEvent}
              title={!lastEvent ? 'Run a successful payment first' : ''}
              className="px-3 py-2 rounded-md bg-blue-700 hover:bg-blue-600 disabled:bg-zinc-300 text-white text-xs font-medium"
            >
              Trigger Duplicate Webhook
            </button>
            <button
              onClick={() => handleWebhookSim('invalid_signature')}
              disabled={busyAction !== null}
              className="px-3 py-2 rounded-md bg-red-700 hover:bg-red-600 text-white text-xs font-medium"
            >
              Test Invalid Signature
            </button>
          </div>

          {webhookLog && (
            <pre className="p-3 rounded-lg bg-zinc-900 text-zinc-100 text-[11px] overflow-x-auto">
              {JSON.stringify(webhookLog, null, 2)}
            </pre>
          )}
        </section>

        {/* 3. PROVIDER QUOTAS & ACTIVE TOGGLES */}
        <section className="bg-white rounded-xl border border-zinc-200 shadow-sm p-6">
          <h2 className="text-base font-semibold text-zinc-900 mb-3">
            3. Provider Quotas &amp; Availability
          </h2>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-zinc-50 text-zinc-500 border-b border-zinc-200">
                <tr>
                  <th className="px-3 py-2">Provider</th>
                  <th className="px-3 py-2">Services</th>
                  <th className="px-3 py-2">Remaining Quota</th>
                  <th className="px-3 py-2">Cycle Received</th>
                  <th className="px-3 py-2">Total Assigned</th>
                  <th className="px-3 py-2">Subscription</th>
                  <th className="px-3 py-2">Status</th>
                  <th className="px-3 py-2">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100">
                {providers.map((p) => (
                  <tr key={p.providerId}>
                    <td className="px-3 py-2 font-medium text-zinc-900">{p.name}</td>
                    <td className="px-3 py-2 text-zinc-600">{(p.services || []).join(', ')}</td>
                    <td className="px-3 py-2 font-semibold">{p.monthlyQuota} / {p.monthlyQuotaLimit || 10}</td>
                    <td className="px-3 py-2">{p.leadsReceived}</td>
                    <td className="px-3 py-2">{p.totalAssigned}</td>
                    <td className="px-3 py-2 capitalize">{p.subscriptionStatus}</td>
                    <td className="px-3 py-2">
                      <span
                        className={`px-2 py-0.5 rounded-full font-medium ${
                          p.isActive ? 'bg-emerald-50 text-emerald-700' : 'bg-zinc-200 text-zinc-700'
                        }`}
                      >
                        {p.isActive ? 'Active' : 'Inactive'}
                      </span>
                    </td>
                    <td className="px-3 py-2">
                      <button
                        onClick={() => handleToggleProvider(p.providerId, !p.isActive)}
                        disabled={busyAction !== null}
                        className="text-xs px-2.5 py-1 rounded border border-zinc-300 hover:bg-zinc-50"
                      >
                        {p.isActive ? 'Deactivate' : 'Activate'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {/* 4. PENDING ALLOCATIONS & FAILED NOTIFICATIONS */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <section className="bg-white rounded-xl border border-zinc-200 shadow-sm p-6">
            <div className="flex items-center justify-between mb-3">
              <h2 className="text-sm font-semibold text-zinc-900">
                4. Pending Lead Allocations ({pendingLeads.length})
              </h2>
              {pendingLeads.length > 0 && (
                <button
                  onClick={() => handleRetryAllocation(null)}
                  disabled={busyAction !== null}
                  className="text-xs px-3 py-1.5 rounded bg-zinc-900 text-white hover:bg-zinc-800"
                >
                  Retry All
                </button>
              )}
            </div>
            {pendingLeads.length === 0 ? (
              <p className="text-xs text-zinc-400">No leads currently pending allocation.</p>
            ) : (
              <div className="space-y-2">
                {pendingLeads.map((l) => (
                  <div
                    key={l.id}
                    className="border border-amber-200 bg-amber-50/60 rounded-lg p-3 text-xs flex justify-between gap-2"
                  >
                    <div>
                      <p className="font-medium text-zinc-900">
                        {l.customerName} · {l.serviceType}
                      </p>
                      <p className="text-amber-800 mt-0.5">{l.pendingReason}</p>
                    </div>
                    <button
                      onClick={() => handleRetryAllocation(l.id)}
                      disabled={busyAction !== null}
                      className="self-start px-2.5 py-1 rounded bg-white border border-amber-300 text-amber-900 hover:bg-amber-100 whitespace-nowrap"
                    >
                      Retry
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="bg-white rounded-xl border border-zinc-200 shadow-sm p-6">
            <div className="flex items-center justify-between mb-3">
              <h2 className="text-sm font-semibold text-zinc-900">
                5. Failed Notifications ({failedNotifications.length})
              </h2>
              {failedNotifications.length > 0 && (
                <button
                  onClick={() => handleRetryNotifications(null)}
                  disabled={busyAction !== null}
                  className="text-xs px-3 py-1.5 rounded bg-zinc-900 text-white hover:bg-zinc-800"
                >
                  Retry All
                </button>
              )}
            </div>
            {failedNotifications.length === 0 ? (
              <p className="text-xs text-zinc-400">No failed provider notifications.</p>
            ) : (
              <div className="space-y-2">
                {failedNotifications.map((n) => (
                  <div
                    key={n.assignmentId}
                    className="border border-red-200 bg-red-50/60 rounded-lg p-3 text-xs flex justify-between gap-2"
                  >
                    <div>
                      <p className="font-medium text-zinc-900">
                        Provider {n.providerId} · {n.customerName} ({n.serviceType})
                      </p>
                      <p className="text-red-700 mt-0.5">{n.notificationError}</p>
                    </div>
                    <button
                      onClick={() => handleRetryNotifications(n.assignmentId)}
                      disabled={busyAction !== null}
                      className="self-start px-2.5 py-1 rounded bg-white border border-red-300 text-red-900 hover:bg-red-100 whitespace-nowrap"
                    >
                      Retry
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>

        {/* 6. PAYMENT & WEBHOOK EVENT HISTORY */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <section className="bg-white rounded-xl border border-zinc-200 shadow-sm p-6">
            <h2 className="text-sm font-semibold text-zinc-900 mb-3">Payment Records</h2>
            {history.payments.length === 0 ? (
              <p className="text-xs text-zinc-400">No payment records yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-[11px]">
                  <thead className="bg-zinc-50 border-b border-zinc-200 text-zinc-500">
                    <tr>
                      <th className="px-2 py-1.5">Payment ID</th>
                      <th className="px-2 py-1.5">Provider</th>
                      <th className="px-2 py-1.5">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-100">
                    {history.payments.map((p) => (
                      <tr key={p.paymentId}>
                        <td className="px-2 py-1.5 font-mono">{p.paymentId}</td>
                        <td className="px-2 py-1.5">P{p.providerId}</td>
                        <td className="px-2 py-1.5 capitalize font-medium">{p.status}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="bg-white rounded-xl border border-zinc-200 shadow-sm p-6">
            <h2 className="text-sm font-semibold text-zinc-900 mb-3">Webhook Event History</h2>
            {history.webhookEvents.length === 0 ? (
              <p className="text-xs text-zinc-400">No webhook events processed yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-[11px]">
                  <thead className="bg-zinc-50 border-b border-zinc-200 text-zinc-500">
                    <tr>
                      <th className="px-2 py-1.5">Event ID</th>
                      <th className="px-2 py-1.5">Type</th>
                      <th className="px-2 py-1.5">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-100">
                    {history.webhookEvents.map((e) => (
                      <tr key={e.eventId} title={e.message || ''}>
                        <td className="px-2 py-1.5 font-mono truncate max-w-[160px]">{e.eventId}</td>
                        <td className="px-2 py-1.5">{e.eventType}</td>
                        <td className="px-2 py-1.5 font-medium">{e.status}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
