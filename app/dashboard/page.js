'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';

const SERVICE_OPTIONS = ['All', 'Service 1', 'Service 2', 'Service 3'];

export default function DashboardPage() {
  const [data, setData] = useState(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState(null);
  const [lastUpdated, setLastUpdated] = useState(null);

  const [search, setSearch] = useState('');
  const [serviceFilter, setServiceFilter] = useState('All');
  const [page, setPage] = useState(1);
  const limit = 5;

  const fetchDashboard = useCallback(async () => {
    try {
      const params = new URLSearchParams({
        search,
        service: serviceFilter,
        page: String(page),
        limit: String(limit),
      });
      const res = await fetch(`/api/dashboard?${params.toString()}`, {
        cache: 'no-store',
      });
      const json = await res.json();

      if (json.success) {
        setData(json);
        setError(null);
      } else {
        setError(json.message || 'Failed to fetch dashboard data');
      }
    } catch {
      setError('Network error while refreshing dashboard. Retrying...');
    } finally {
      setIsLoading(false);
      setLastUpdated(new Date());
    }
  }, [search, serviceFilter, page]);

  useEffect(() => {
    const initial = setTimeout(() => {
      fetchDashboard();
    }, 0);
    const interval = setInterval(fetchDashboard, 2500);

    let channel;
    if (typeof BroadcastChannel !== 'undefined') {
      channel = new BroadcastChannel('prowider-updates');
      channel.onmessage = () => {
        fetchDashboard();
      };
    }

    return () => {
      clearTimeout(initial);
      clearInterval(interval);
      if (channel) channel.close();
    };
  }, [fetchDashboard]);

  const handleSearchChange = (e) => {
    setSearch(e.target.value);
    setPage(1);
  };

  const handleServiceChange = (svc) => {
    setServiceFilter(svc);
    setPage(1);
  };

  if (isLoading && !data) {
    return (
      <div className="min-h-[calc(100vh-3.5rem)] bg-zinc-50 flex flex-col items-center justify-center font-sans">
        <div className="w-5 h-5 border-2 border-zinc-300 border-t-zinc-900 rounded-full animate-spin"></div>
        <p className="mt-4 text-sm text-zinc-500">Loading provider dashboard...</p>
      </div>
    );
  }

  const providers = data?.providers || [];
  const stats = data?.stats;
  const pendingLeads = data?.pendingLeads || [];

  return (
    <div className="min-h-[calc(100vh-3.5rem)] bg-zinc-50 py-8 px-4 sm:px-6 lg:px-8 font-sans">
      <div className="max-w-7xl mx-auto">
        {/* HEADER */}
        <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center mb-6 gap-4">
          <div>
            <div className="flex items-center gap-3 flex-wrap">
              <h1 className="text-2xl font-semibold text-zinc-900 tracking-tight">
                Provider Dashboard
              </h1>
              {data?.dbProvider && (
                <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium bg-zinc-100 text-zinc-700 border border-zinc-200">
                  DB: {data.dbProvider === 'postgres' ? 'PostgreSQL' : 'MongoDB Atlas'}
                </span>
              )}
            </div>
            <div className="flex items-center mt-1.5 space-x-2">
              <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span>
              <p className="text-xs sm:text-sm text-zinc-500">
                Auto-updating live (instant tab sync + 2.5s DB poll)
                {lastUpdated && (
                  <span className="ml-1">· Updated {lastUpdated.toLocaleTimeString()}</span>
                )}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Link
              href="/request-service"
              className="inline-flex items-center justify-center bg-zinc-900 hover:bg-zinc-800 text-white font-medium py-2 px-4 rounded-md text-sm shadow-sm"
            >
              + New Enquiry
            </Link>
            <Link
              href="/test-tools"
              className="inline-flex items-center justify-center bg-white border border-zinc-200 hover:bg-zinc-50 text-zinc-900 font-medium py-2 px-4 rounded-md text-sm shadow-sm"
            >
              Test Tools
            </Link>
          </div>
        </div>

        {/* ERROR */}
        {error && (
          <div className="bg-red-50 border border-red-200 rounded-lg p-3.5 mb-6 text-sm text-red-700">
            {error}
          </div>
        )}

        {/* STATS */}
        {stats && (
          <div className="grid grid-cols-2 md:grid-cols-6 gap-3 mb-6">
            {[
              { label: 'Total Enquiries', value: stats.totalLeads },
              { label: 'Assigned Leads', value: stats.assignedLeads },
              {
                label: 'Pending Allocation',
                value: stats.pendingAllocations,
                highlight: stats.pendingAllocations > 0 ? 'amber' : null,
              },
              {
                label: 'Quota Remaining',
                value: `${stats.totalQuotaRemaining}/${stats.totalQuotaCapacity}`,
              },
              {
                label: 'Active Providers',
                value: `${stats.activeProviders}/8`,
              },
              {
                label: 'Failed Emails',
                value: stats.failedNotifications,
                highlight: stats.failedNotifications > 0 ? 'red' : null,
              },
            ].map((s, idx) => (
              <div
                key={idx}
                className={`rounded-xl border p-4 shadow-sm ${
                  s.highlight === 'amber'
                    ? 'bg-amber-50 border-amber-200'
                    : s.highlight === 'red'
                    ? 'bg-red-50 border-red-200'
                    : 'bg-white border-zinc-200'
                }`}
              >
                <p className="text-[11px] font-medium text-zinc-500 uppercase tracking-wide">
                  {s.label}
                </p>
                <p className="text-xl font-semibold text-zinc-900 mt-1">{s.value}</p>
              </div>
            ))}
          </div>
        )}

        {/* PENDING ALLOCATION ALERT */}
        {pendingLeads.length > 0 && (
          <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 mb-6 shadow-sm">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-3">
              <div>
                <h2 className="text-sm font-semibold text-amber-900">
                  {pendingLeads.length} Pending Allocation(s)
                </h2>
                <p className="text-xs text-amber-700">
                  Mandatory provider rules were preserved. These enquiries are safely stored and can
                  be retried from Test Tools once quota/status is restored.
                </p>
              </div>
              <Link
                href="/test-tools"
                className="text-xs font-medium text-amber-900 underline whitespace-nowrap"
              >
                Open Retry Console →
              </Link>
            </div>
            <div className="space-y-2">
              {pendingLeads.slice(0, 5).map((l) => (
                <div
                  key={l.id}
                  className="bg-white/90 border border-amber-200 rounded-lg px-3 py-2 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-1"
                >
                  <div>
                    <span className="font-semibold text-zinc-900">{l.customerName}</span>{' '}
                    <span className="text-zinc-500">({l.phone})</span> ·{' '}
                    <span className="font-medium text-zinc-700">{l.serviceType}</span> · {l.city}
                  </div>
                  <div className="text-amber-800">{l.pendingReason}</div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* SEARCH / SERVICE FILTER / PAGINATION BAR */}
        <div className="bg-white rounded-xl border border-zinc-200 p-4 mb-6 shadow-sm flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3">
          <div className="flex-1">
            <input
              type="text"
              value={search}
              onChange={handleSearchChange}
              placeholder="Search leads by customer name, mobile number, city, or description..."
              className="w-full px-3 py-2 bg-zinc-50 border border-zinc-200 rounded-md text-sm placeholder-zinc-400 focus:bg-white focus:outline-none focus:border-zinc-500 focus:ring-1 focus:ring-zinc-500"
            />
          </div>
          <div className="flex items-center gap-1.5 flex-wrap">
            {SERVICE_OPTIONS.map((svc) => (
              <button
                key={svc}
                onClick={() => handleServiceChange(svc)}
                className={`px-3 py-1.5 rounded-md text-xs font-medium border transition-colors ${
                  serviceFilter === svc
                    ? 'bg-zinc-900 text-white border-zinc-900'
                    : 'bg-white text-zinc-700 border-zinc-200 hover:bg-zinc-50'
                }`}
              >
                {svc}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-2 text-xs text-zinc-600">
            <button
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              disabled={page <= 1}
              className="px-2.5 py-1.5 rounded border border-zinc-200 bg-white hover:bg-zinc-50 disabled:opacity-40"
            >
              Prev
            </button>
            <span className="whitespace-nowrap">Page {page}</span>
            <button
              onClick={() => setPage((p) => p + 1)}
              disabled={!providers.some((p) => p.pagination && p.pagination.page < p.pagination.totalPages)}
              className="px-2.5 py-1.5 rounded border border-zinc-200 bg-white hover:bg-zinc-50 disabled:opacity-40"
            >
              Next
            </button>
          </div>
        </div>

        {/* ALL 8 PROVIDERS */}
        <div className="grid grid-cols-1 gap-6">
          {providers.map((provider) => {
            const quotaPercent = Math.min(
              100,
              Math.round((provider.monthlyQuota / (provider.monthlyQuotaLimit || 10)) * 100)
            );
            const isExhausted = provider.monthlyQuota === 0;
            const isLow = provider.monthlyQuota > 0 && provider.monthlyQuota <= 3;

            return (
              <section
                key={provider.providerId}
                className="bg-white rounded-xl border border-zinc-200 shadow-sm overflow-hidden"
              >
                <div className="px-5 py-4 border-b border-zinc-200 flex flex-col lg:flex-row lg:items-center justify-between gap-4 bg-zinc-50/50">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <h2 className="text-base font-semibold text-zinc-900">{provider.name}</h2>
                    <span
                      className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium ${
                        provider.isActive
                          ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                          : 'bg-zinc-200 text-zinc-700 border border-zinc-300'
                      }`}
                    >
                      {provider.isActive ? 'Active' : 'Inactive'}
                    </span>
                    <span
                      className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium ${
                        provider.subscriptionStatus === 'active'
                          ? 'bg-blue-50 text-blue-700 border border-blue-200'
                          : provider.subscriptionStatus === 'pending'
                          ? 'bg-amber-50 text-amber-700 border border-amber-200'
                          : 'bg-red-50 text-red-700 border border-red-200'
                      }`}
                    >
                      Sub: {provider.subscriptionStatus}
                    </span>
                    <div className="flex items-center gap-1">
                      {(provider.services || []).map((svc) => (
                        <span
                          key={svc}
                          className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-medium bg-white border border-zinc-200 text-zinc-700"
                        >
                          {svc}
                        </span>
                      ))}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-5 text-xs">
                    <div>
                      <span className="text-zinc-500">Monthly Quota:</span>{' '}
                      <span className="font-semibold text-zinc-900">
                        {provider.monthlyQuotaLimit || 10}
                      </span>
                    </div>
                    <div>
                      <span className="text-zinc-500">Leads Received:</span>{' '}
                      <span className="font-semibold text-zinc-900">{provider.totalAssigned}</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="text-zinc-500">Remaining:</span>
                      <span
                        className={`font-semibold ${
                          isExhausted
                            ? 'text-red-600'
                            : isLow
                            ? 'text-amber-600'
                            : 'text-emerald-700'
                        }`}
                      >
                        {provider.monthlyQuota}
                      </span>
                      <div className="w-20 h-1.5 bg-zinc-200 rounded-full overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all ${
                            isExhausted
                              ? 'bg-red-500'
                              : isLow
                              ? 'bg-amber-500'
                              : 'bg-emerald-500'
                          }`}
                          style={{ width: `${quotaPercent}%` }}
                        />
                      </div>
                    </div>
                    {provider.failedNotifications > 0 && (
                      <span className="px-2 py-0.5 rounded bg-red-50 text-red-700 border border-red-200 font-medium">
                        {provider.failedNotifications} failed email(s)
                      </span>
                    )}
                  </div>
                </div>

                {/* RECEIVED LEADS TABLE */}
                {provider.leads && provider.leads.length > 0 ? (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-zinc-50/40 text-zinc-500 border-b border-zinc-200">
                        <tr>
                          <th className="px-5 py-2.5 font-medium">Customer</th>
                          <th className="px-4 py-2.5 font-medium">Mobile</th>
                          <th className="px-4 py-2.5 font-medium">City</th>
                          <th className="px-4 py-2.5 font-medium">Service</th>
                          <th className="px-4 py-2.5 font-medium">Description</th>
                          <th className="px-4 py-2.5 font-medium">Received</th>
                          <th className="px-4 py-2.5 font-medium">Notification</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-zinc-100">
                        {provider.leads.map((lead) => (
                          <tr key={lead.assignmentId} className="hover:bg-zinc-50/70">
                            <td className="px-5 py-3 font-medium text-zinc-900 whitespace-nowrap">
                              {lead.customerName}
                              <span
                                className={`ml-1.5 px-1.5 py-0.5 rounded text-[10px] font-medium ${
                                  lead.isMandatory
                                    ? 'bg-zinc-900 text-white'
                                    : 'bg-zinc-100 text-zinc-600'
                                }`}
                              >
                                {lead.isMandatory ? 'Mandatory' : 'Pool'}
                              </span>
                            </td>
                            <td className="px-4 py-3 font-mono text-zinc-700 whitespace-nowrap">
                              {lead.phone}
                            </td>
                            <td className="px-4 py-3 text-zinc-700 whitespace-nowrap">
                              {lead.city}
                            </td>
                            <td className="px-4 py-3 whitespace-nowrap">
                              <span className="px-2 py-0.5 rounded bg-zinc-100 text-zinc-800 border border-zinc-200 font-medium">
                                {lead.serviceType}
                              </span>
                            </td>
                            <td className="px-4 py-3 text-zinc-600 max-w-xs truncate" title={lead.description}>
                              {lead.description}
                            </td>
                            <td className="px-4 py-3 text-zinc-500 whitespace-nowrap">
                              {new Date(lead.receivedAt).toLocaleString()}
                            </td>
                            <td className="px-4 py-3 whitespace-nowrap">
                              <span
                                title={lead.notificationError || ''}
                                className={`px-2 py-0.5 rounded-full text-[11px] font-medium ${
                                  lead.notificationStatus === 'sent'
                                    ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                    : lead.notificationStatus === 'failed'
                                    ? 'bg-red-50 text-red-700 border border-red-200'
                                    : 'bg-amber-50 text-amber-700 border border-amber-200'
                                }`}
                              >
                                {lead.notificationStatus}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    <div className="px-5 py-2 border-t border-zinc-100 bg-zinc-50/30 text-[11px] text-zinc-500 flex justify-between">
                      <span>
                        Showing {provider.leads.length} of {provider.pagination.total} matching
                        lead(s)
                      </span>
                      <span>
                        Page {provider.pagination.page} of {provider.pagination.totalPages}
                      </span>
                    </div>
                  </div>
                ) : (
                  <div className="px-5 py-6 text-xs text-zinc-400">
                    No matching leads received by {provider.name} yet.
                  </div>
                )}
              </section>
            );
          })}
        </div>
      </div>
    </div>
  );
}
