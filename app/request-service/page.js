'use client';

import { useState } from 'react';
import Link from 'next/link';

const INITIAL_FORM = {
  customerName: '',
  phone: '',
  city: '',
  serviceType: '',
  description: '',
};

export default function RequestServicePage() {
  const [formData, setFormData] = useState(INITIAL_FORM);
  const [state, setState] = useState('idle');
  const [error, setError] = useState(null);
  const [resultData, setResultData] = useState(null);

  const handleChange = (e) => {
    const { name, value } = e.target;
    setFormData((prev) => ({ ...prev, [name]: value }));
    if (state === 'error') {
      setState('idle');
      setError(null);
    }
  };

  const notifyDashboardTabs = () => {
    try {
      if (typeof BroadcastChannel !== 'undefined') {
        const channel = new BroadcastChannel('prowider-updates');
        channel.postMessage({ type: 'LEAD_CREATED', at: Date.now() });
        channel.close();
      }
    } catch {
      // BroadcastChannel is optional; polling handles cross-browser sync
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();

    if (!formData.customerName.trim()) {
      setError({ message: 'Customer name is required.' });
      setState('error');
      return;
    }
    if (!formData.phone.trim()) {
      setError({ message: 'Mobile number is required.' });
      setState('error');
      return;
    }
    if (!formData.city.trim()) {
      setError({ message: 'City is required.' });
      setState('error');
      return;
    }
    if (!formData.serviceType) {
      setError({ message: 'Please select a service type before submitting.' });
      setState('error');
      return;
    }
    if (!formData.description.trim()) {
      setError({ message: 'Description of your requirement is required.' });
      setState('error');
      return;
    }

    setState('loading');
    setError(null);

    try {
      const response = await fetch('/api/leads/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(formData),
      });

      const data = await response.json();

      if (data.success) {
        setResultData(data);
        setState('success');
        setFormData(INITIAL_FORM);
        notifyDashboardTabs();
      } else {
        setError({
          message: data.message || 'Unable to submit enquiry.',
          code: data.error,
        });
        setState('error');
      }
    } catch {
      setError({ message: 'Network error. Please try again.' });
      setState('error');
    }
  };

  const handleReset = () => {
    setState('idle');
    setResultData(null);
    setError(null);
  };

  const isPending = resultData?.status === 'pending_allocation';

  return (
    <div className="min-h-[calc(100vh-3.5rem)] bg-zinc-50 py-12 px-4 sm:px-6 lg:px-8 font-sans">
      <div className="max-w-xl mx-auto w-full">
        <div className="mb-8">
          <h1 className="text-2xl font-semibold text-zinc-900 tracking-tight">Request a Service</h1>
          <p className="text-sm text-zinc-500 mt-2">
            Submit your enquiry without logging in. Eligible providers are assigned automatically
            and notified instantly.
          </p>
        </div>

        {/* SUCCESS / PENDING STATE */}
        {state === 'success' && resultData && (
          <div
            className={`bg-white border rounded-xl p-6 mb-8 shadow-sm ${
              isPending ? 'border-amber-200' : 'border-emerald-200'
            }`}
          >
            <div className="flex gap-4">
              <div
                className={`w-9 h-9 rounded-full flex items-center justify-center flex-shrink-0 ${
                  isPending ? 'bg-amber-50 text-amber-600' : 'bg-emerald-50 text-emerald-600'
                }`}
              >
                {isPending ? (
                  <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" strokeWidth="2" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M12 8v4l2 2m6-2a8 8 0 11-16 0 8 8 0 0116 0z" />
                  </svg>
                ) : (
                  <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" strokeWidth="2" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                  </svg>
                )}
              </div>
              <div className="flex-1">
                <h3 className="text-sm font-semibold text-zinc-900">
                  {isPending
                    ? 'Enquiry Saved — Pending Allocation'
                    : 'Enquiry Submitted & Distributed'}
                </h3>
                <p className="mt-1 text-sm text-zinc-600">{resultData.message}</p>

                <div className="mt-4 space-y-2 text-xs">
                  <div>
                    <span className="text-zinc-500">Lead ID:</span>{' '}
                    <code className="bg-zinc-100 text-zinc-900 px-1.5 py-0.5 rounded font-mono">
                      {resultData.leadId}
                    </code>
                  </div>
                  {!isPending && resultData.providers?.length > 0 && (
                    <div>
                      <span className="text-zinc-500">Assigned Providers:</span>{' '}
                      <code className="bg-zinc-100 text-zinc-900 px-1.5 py-0.5 rounded font-mono">
                        {resultData.providers.map((id) => `Provider ${id}`).join(', ')}
                      </code>
                    </div>
                  )}
                  {isPending && resultData.pendingReason && (
                    <div className="rounded-md bg-amber-50 border border-amber-200 px-3 py-2 text-amber-800">
                      <strong>Reason:</strong> {resultData.pendingReason}
                    </div>
                  )}
                </div>

                <div className="mt-6 flex flex-col sm:flex-row gap-2">
                  <button
                    onClick={handleReset}
                    className="flex-1 bg-zinc-900 hover:bg-zinc-800 text-white font-medium py-2 px-4 rounded-md text-sm"
                  >
                    Submit Another Enquiry
                  </button>
                  <Link
                    href="/dashboard"
                    className="flex-1 inline-flex justify-center items-center bg-white border border-zinc-200 hover:bg-zinc-50 text-zinc-900 font-medium py-2 px-4 rounded-md text-sm"
                  >
                    View Dashboard
                  </Link>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ERROR STATE */}
        {state === 'error' && error && (
          <div className="bg-red-50 border border-red-200 rounded-xl p-4 mb-6 shadow-sm">
            <div className="flex gap-3">
              <svg
                className="w-5 h-5 text-red-600 flex-shrink-0 mt-0.5"
                fill="none"
                viewBox="0 0 24 24"
                strokeWidth="2"
                stroke="currentColor"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"
                />
              </svg>
              <div>
                <h3 className="text-sm font-medium text-red-800">
                  {error.code === 'DUPLICATE_LEAD' ? 'Duplicate Enquiry Blocked' : 'Submission Failed'}
                </h3>
                <p className="mt-1 text-sm text-red-700">{error.message}</p>
                {error.code === 'DUPLICATE_LEAD' && (
                  <p className="mt-1.5 text-xs text-red-600">
                    Tip: The same mobile number can submit enquiries for a different service type.
                  </p>
                )}
              </div>
            </div>
          </div>
        )}

        {/* FORM */}
        {state !== 'success' && (
          <div className="bg-white border border-zinc-200 rounded-xl p-6 shadow-sm">
            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-zinc-700 mb-1.5">
                  Customer Name
                </label>
                <input
                  type="text"
                  name="customerName"
                  value={formData.customerName}
                  onChange={handleChange}
                  placeholder="e.g. Hari Krishnan"
                  className="w-full px-3 py-2 bg-white border border-zinc-300 rounded-md text-sm shadow-sm placeholder-zinc-400 focus:outline-none focus:border-zinc-500 focus:ring-1 focus:ring-zinc-500 disabled:bg-zinc-50"
                  disabled={state === 'loading'}
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-zinc-700 mb-1.5">
                  Mobile Number
                </label>
                <input
                  type="tel"
                  name="phone"
                  value={formData.phone}
                  onChange={handleChange}
                  placeholder="9999999999"
                  className="w-full px-3 py-2 bg-white border border-zinc-300 rounded-md text-sm shadow-sm placeholder-zinc-400 focus:outline-none focus:border-zinc-500 focus:ring-1 focus:ring-zinc-500 disabled:bg-zinc-50"
                  disabled={state === 'loading'}
                />
                <p className="mt-1 text-xs text-zinc-500">
                  Duplicate mobile + same service is blocked at the database level.
                </p>
              </div>

              <div>
                <label className="block text-sm font-medium text-zinc-700 mb-1.5">City</label>
                <input
                  type="text"
                  name="city"
                  value={formData.city}
                  onChange={handleChange}
                  placeholder="Mumbai"
                  className="w-full px-3 py-2 bg-white border border-zinc-300 rounded-md text-sm shadow-sm placeholder-zinc-400 focus:outline-none focus:border-zinc-500 focus:ring-1 focus:ring-zinc-500 disabled:bg-zinc-50"
                  disabled={state === 'loading'}
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-zinc-700 mb-1.5">
                  Service Type
                </label>
                <select
                  name="serviceType"
                  value={formData.serviceType}
                  onChange={handleChange}
                  className="w-full px-3 py-2 bg-white border border-zinc-300 rounded-md text-sm shadow-sm focus:outline-none focus:border-zinc-500 focus:ring-1 focus:ring-zinc-500 disabled:bg-zinc-50"
                  disabled={state === 'loading'}
                >
                  <option value="">Select a service...</option>
                  <option value="Service 1">Service 1 (Mandatory: P1 | Pool: P2, P3, P4)</option>
                  <option value="Service 2">Service 2 (Mandatory: P5 | Pool: P6, P7, P8)</option>
                  <option value="Service 3">
                    Service 3 (Mandatory: P1, P4 | Pool: P2, P3, P5–P8)
                  </option>
                </select>
              </div>

              <div>
                <label className="block text-sm font-medium text-zinc-700 mb-1.5">
                  Description of the Requirement
                </label>
                <textarea
                  name="description"
                  value={formData.description}
                  onChange={handleChange}
                  placeholder="Describe what you need help with..."
                  rows="3"
                  className="w-full px-3 py-2 bg-white border border-zinc-300 rounded-md text-sm shadow-sm placeholder-zinc-400 focus:outline-none focus:border-zinc-500 focus:ring-1 focus:ring-zinc-500 disabled:bg-zinc-50 resize-none"
                  disabled={state === 'loading'}
                />
              </div>

              <button
                type="submit"
                disabled={state === 'loading'}
                className="w-full inline-flex justify-center items-center bg-zinc-900 hover:bg-zinc-800 disabled:bg-zinc-400 text-white font-medium py-2.5 px-4 rounded-md transition-colors text-sm shadow-sm"
              >
                {state === 'loading' ? 'Submitting & Distributing...' : 'Submit Enquiry'}
              </button>
            </form>
          </div>
        )}
      </div>
    </div>
  );
}
