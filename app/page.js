import Link from 'next/link';

export default function Home() {
  return (
    <div className="min-h-[calc(100vh-3.5rem)] bg-zinc-50 text-zinc-900 font-sans selection:bg-zinc-200">
      <div className="max-w-5xl mx-auto px-6 py-16 sm:py-20">
        {/* HERO SECTION */}
        <div className="mb-14">
          <div className="inline-flex items-center gap-2 rounded-full border border-zinc-200 bg-white px-3 py-1 text-xs font-medium text-zinc-600 mb-5 shadow-sm">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-500"></span>
            Transactional Lead Distribution Engine
          </div>
          <h1 className="text-4xl md:text-5xl font-semibold tracking-tight text-zinc-900 mb-4">
            Prowider
          </h1>
          <p className="text-base sm:text-lg text-zinc-600 max-w-2xl leading-relaxed">
            Lead generation and automatic distribution platform supporting both{' '}
            <strong className="font-medium text-zinc-900">MongoDB Atlas (Mongoose)</strong> and{' '}
            <strong className="font-medium text-zinc-900">PostgreSQL</strong>. Built for strict
            concurrency safety, persistent round-robin fairness, verified payment webhooks, and
            real-time provider updates.
          </p>
        </div>

        {/* NAVIGATION BUTTONS */}
        <div className="flex flex-col sm:flex-row gap-3 mb-16">
          <Link
            href="/request-service"
            className="inline-flex items-center justify-center bg-zinc-900 hover:bg-zinc-800 text-white font-medium py-2.5 px-6 rounded-md transition-colors text-sm shadow-sm"
          >
            Submit Enquiry
          </Link>
          <Link
            href="/dashboard"
            className="inline-flex items-center justify-center bg-white border border-zinc-200 hover:border-zinc-300 hover:bg-zinc-50 text-zinc-900 font-medium py-2.5 px-6 rounded-md transition-colors text-sm shadow-sm"
          >
            Provider Dashboard
          </Link>
          <Link
            href="/test-tools"
            className="inline-flex items-center justify-center bg-white border border-zinc-200 hover:border-zinc-300 hover:bg-zinc-50 text-zinc-900 font-medium py-2.5 px-6 rounded-md transition-colors text-sm shadow-sm"
          >
            Protected Test Tools
          </Link>
        </div>

        {/* FEATURE CARDS */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-5 mb-14">
          <div className="bg-white rounded-xl p-6 border border-zinc-200 shadow-sm">
            <h3 className="text-sm font-semibold text-zinc-900 mb-2">Fair Round-Robin Allocation</h3>
            <p className="text-zinc-600 text-sm leading-relaxed">
              Persistent database rules assign mandatory providers plus rotated pool providers using
              a monotonic sequence counter — never random, never partial.
            </p>
          </div>
          <div className="bg-white rounded-xl p-6 border border-zinc-200 shadow-sm">
            <h3 className="text-sm font-semibold text-zinc-900 mb-2">DB-Level Concurrency Safety</h3>
            <p className="text-zinc-600 text-sm leading-relaxed">
              Unique compound indexes prevent duplicate phone + service enquiries and duplicate
              provider assignments even when 20 requests hit simultaneously.
            </p>
          </div>
          <div className="bg-white rounded-xl p-6 border border-zinc-200 shadow-sm">
            <h3 className="text-sm font-semibold text-zinc-900 mb-2">HMAC Webhook Idempotency</h3>
            <p className="text-zinc-600 text-sm leading-relaxed">
              Subscriptions activate only after verified HMAC-SHA256 webhooks. Duplicate events and
              invalid signatures are rejected without resetting quotas twice.
            </p>
          </div>
        </div>

        {/* BUSINESS RULES */}
        <div className="bg-zinc-900 rounded-xl p-7 shadow-sm text-white mb-12">
          <h2 className="text-xs font-semibold text-zinc-300 mb-5 uppercase tracking-wider">
            Persistent Allocation Rules (Stored in Database)
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6 text-sm">
            <div className="rounded-lg bg-zinc-800/70 p-4 border border-zinc-700/60">
              <p className="font-semibold text-white mb-2">Service 1</p>
              <p className="text-zinc-300">
                <span className="text-zinc-400">Mandatory:</span> Provider 1
              </p>
              <p className="text-zinc-300">
                <span className="text-zinc-400">Fair Pool (pick 2):</span> Providers 2, 3, 4
              </p>
            </div>
            <div className="rounded-lg bg-zinc-800/70 p-4 border border-zinc-700/60">
              <p className="font-semibold text-white mb-2">Service 2</p>
              <p className="text-zinc-300">
                <span className="text-zinc-400">Mandatory:</span> Provider 5
              </p>
              <p className="text-zinc-300">
                <span className="text-zinc-400">Fair Pool (pick 2):</span> Providers 6, 7, 8
              </p>
            </div>
            <div className="rounded-lg bg-zinc-800/70 p-4 border border-zinc-700/60">
              <p className="font-semibold text-white mb-2">Service 3</p>
              <p className="text-zinc-300">
                <span className="text-zinc-400">Mandatory:</span> Providers 1, 4
              </p>
              <p className="text-zinc-300">
                <span className="text-zinc-400">Fair Pool (pick 1):</span> Providers 2, 3, 5, 6, 7, 8
              </p>
            </div>
          </div>
          <p className="mt-5 text-xs text-zinc-400">
            Monthly cap: 10 leads per provider · Inactive or exhausted mandatory providers place
            enquiries into <code className="text-zinc-200">pending_allocation</code> with the exact
            reason recorded.
          </p>
        </div>

        {/* ROUTES */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6 text-sm text-zinc-600">
          <div className="bg-white rounded-xl border border-zinc-200 p-6 shadow-sm">
            <h2 className="text-xs font-semibold text-zinc-900 uppercase tracking-wider mb-3">
              Application Routes
            </h2>
            <ul className="space-y-2">
              <li>
                <Link href="/request-service" className="font-mono text-xs text-zinc-900 underline">
                  /request-service
                </Link>{' '}
                — Public customer enquiry form
              </li>
              <li>
                <Link href="/dashboard" className="font-mono text-xs text-zinc-900 underline">
                  /dashboard
                </Link>{' '}
                — All 8 providers with live updates, search, filter &amp; pagination
              </li>
              <li>
                <Link href="/test-tools" className="font-mono text-xs text-zinc-900 underline">
                  /test-tools
                </Link>{' '}
                — Protected admin testing &amp; recovery console
              </li>
            </ul>
          </div>
          <div className="bg-white rounded-xl border border-zinc-200 p-6 shadow-sm">
            <h2 className="text-xs font-semibold text-zinc-900 uppercase tracking-wider mb-3">
              Key API Endpoints
            </h2>
            <ul className="space-y-1.5 font-mono text-xs text-zinc-800">
              <li>POST /api/leads/create</li>
              <li>GET  /api/dashboard</li>
              <li>POST /api/subscribe</li>
              <li>POST /api/webhook/payment-success</li>
              <li>POST /api/leads/retry-allocation</li>
              <li>POST /api/notifications/retry</li>
              <li>GET  /api/health</li>
            </ul>
          </div>
        </div>
      </div>
    </div>
  );
}
