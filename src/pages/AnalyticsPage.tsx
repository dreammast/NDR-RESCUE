import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { AppLayout } from '../components/Layout';
import { ErrorBanner, KpiCard, LoadingRows } from '../components/ui';
import { apiFetch, formatInr, formatReason } from '../lib/api';

interface AnalyticsResponse {
  kpis: {
    totalNdrs: number;
    contacted: number;
    contactRate: number;
    resolvedConversations: number;
    rescuedShipments: number;
    verifiedDelivered: number;
    reattemptScheduled: number;
    prepaidLinkSent: number;
    rtoConfirmed: number;
    optedOut: number;
    humanReview: number;
    rescueRate: number;
    medianResolutionMinutes: number | null;
  };
  charts: {
    resolutionTimeBuckets: Array<{ bucket: string; count: number }>;
    byBrand: Array<{ brand: string; total: number; contacted: number; rescued: number; rto: number; rescueRate: number }>;
    byLanguage: Array<{ language: string; total: number; resolved: number; rescued: number }>;
    tmsActions: { verified: number; uncertain: number; failed: number; pending: number; total: number };
  };
  cost: {
    totalOperatingCostInr: number;
    aiCostInr: number;
    messagingCostInr: number;
    infrastructureCostInr: number;
    verifiedRescuedCount: number;
    costPerRescuedInr: number | null;
    targetCostPerRescuedInr: number;
    estimatedRtoAvoidedLowInr: number;
    estimatedRtoAvoidedHighInr: number;
  };
  filters: { brands: string[]; reasons: string[] };
}

export function AnalyticsPage() {
  const [brand, setBrand] = useState('');
  const [language, setLanguage] = useState('');
  const [reason, setReason] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');

  const qs = new URLSearchParams();
  if (brand) qs.set('brand', brand);
  if (language) qs.set('language', language);
  if (reason) qs.set('reason', reason);
  if (fromDate) qs.set('fromDate', fromDate);
  if (toDate) qs.set('toDate', toDate);

  const { data, isLoading, error, refetch } = useQuery<AnalyticsResponse>({
    queryKey: ['analytics', qs.toString()],
    queryFn: () => apiFetch<AnalyticsResponse>(`/api/analytics?${qs.toString()}`),
  });

  return (
    <AppLayout>
      <div className="space-y-5">
        {/* Filter Bar */}
        <div className="bg-white border border-slate-200 rounded-md p-3 flex flex-wrap items-center gap-2.5 text-xs">
          <select aria-label="Filter analytics by brand" value={brand} onChange={(e) => setBrand(e.target.value)} className="px-2.5 py-1.5 border border-slate-300 rounded-md bg-white">
            <option value="">All Brands</option>
            {data?.filters.brands.map((b) => <option key={b} value={b}>{b}</option>)}
          </select>
          <select aria-label="Filter analytics by language" value={language} onChange={(e) => setLanguage(e.target.value)} className="px-2.5 py-1.5 border border-slate-300 rounded-md bg-white">
            <option value="">All Languages</option>
            <option value="en">English</option>
            <option value="hinglish">Hinglish</option>
            <option value="hi">Hindi</option>
            <option value="ta">Tamil</option>
          </select>
          <select aria-label="Filter analytics by reason" value={reason} onChange={(e) => setReason(e.target.value)} className="px-2.5 py-1.5 border border-slate-300 rounded-md bg-white">
            <option value="">All Failure Reasons</option>
            {data?.filters.reasons.map((r) => <option key={r} value={r}>{formatReason(r)}</option>)}
          </select>
          <input type="date" aria-label="From date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} className="px-2.5 py-1.5 border border-slate-300 rounded-md bg-white" />
          <input type="date" aria-label="To date" value={toDate} onChange={(e) => setToDate(e.target.value)} className="px-2.5 py-1.5 border border-slate-300 rounded-md bg-white" />
          {(brand || language || reason || fromDate || toDate) ? (
            <button type="button" onClick={() => { setBrand(''); setLanguage(''); setReason(''); setFromDate(''); setToDate(''); }} className="text-blue-700 font-medium hover:underline px-2">
              Reset
            </button>
          ) : null}
        </div>

        {error ? <ErrorBanner message={error instanceof Error ? error.message : 'Unable to load analytics.'} onRetry={() => refetch()} /> : null}

        {isLoading || !data ? (
          <LoadingRows rows={6} />
        ) : (
          <>
            <div className="grid grid-cols-2 lg:grid-cols-6 gap-4">
              <KpiCard label="Total NDRs" value={data.kpis.totalNdrs} />
              <KpiCard label="Contact Rate" value={`${data.kpis.contactRate}%`} subtext={`${data.kpis.contacted} contacted`} />
              <KpiCard label="Re-attempts Scheduled" value={data.kpis.reattemptScheduled} subtext="Not yet delivered" accent="amber" />
              <KpiCard label="Verified Delivered" value={data.kpis.verifiedDelivered} subtext="Confirmed by TMS" accent="green" />
              <KpiCard label="RTO Confirmed" value={data.kpis.rtoConfirmed} accent="red" />
              <KpiCard label="Median Resolution" value={data.kpis.medianResolutionMinutes !== null ? `${data.kpis.medianResolutionMinutes}m` : '—'} subtext="Target < 120m" />
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="bg-white border border-slate-200 rounded-md p-4">
                <h2 className="text-sm font-semibold text-slate-900">Outcome Distinction (Scheduled vs Verified vs Returned)</h2>
                <p className="text-xs text-slate-500 mb-3">Scheduled re-attempts are tracked separately from verified deliveries.</p>
                <table className="w-full text-xs">
                  <tbody className="divide-y divide-slate-100">
                    <tr><td className="py-2 text-slate-700">Re-attempt Scheduled (pending courier delivery)</td><td className="py-2 text-right font-mono font-medium">{data.kpis.reattemptScheduled}</td></tr>
                    <tr><td className="py-2 text-slate-700">Prepaid Payment Link Sent (awaiting payment)</td><td className="py-2 text-right font-mono font-medium">{data.kpis.prepaidLinkSent}</td></tr>
                    <tr><td className="py-2 text-slate-700">Verified Delivered (TMS confirmed)</td><td className="py-2 text-right font-mono font-medium text-emerald-700">{data.kpis.verifiedDelivered}</td></tr>
                    <tr><td className="py-2 text-slate-700">Returned to Origin (RTO Confirmed)</td><td className="py-2 text-right font-mono font-medium text-red-700">{data.kpis.rtoConfirmed}</td></tr>
                    <tr><td className="py-2 text-slate-700">Customer Opt-Outs</td><td className="py-2 text-right font-mono">{data.kpis.optedOut}</td></tr>
                    <tr><td className="py-2 text-slate-700">Human Escalations</td><td className="py-2 text-right font-mono">{data.kpis.humanReview}</td></tr>
                  </tbody>
                </table>
              </div>

              <div className="bg-white border border-slate-200 rounded-md p-4">
                <h2 className="text-sm font-semibold text-slate-900">Resolution Time Distribution</h2>
                <p className="text-xs text-slate-500 mb-3">Recorded outcomes grouped by elapsed time</p>
                <div className="h-52 w-full min-w-0">
                  <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                    <BarChart data={data.charts.resolutionTimeBuckets}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                      <XAxis dataKey="bucket" tick={{ fontSize: 11, fill: '#64748b' }} />
                      <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#64748b' }} />
                      <Tooltip />
                      <Bar dataKey="count" name="Conversations" fill="#1d4ed8" radius={[2, 2, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-md p-4">
              <h2 className="text-sm font-semibold text-slate-900 mb-3">Operating Cost Breakdown</h2>
              <div className="grid grid-cols-2 lg:grid-cols-5 gap-4 text-xs">
                <div><div className="text-slate-500">AI Inference Cost</div><div className="text-lg font-mono font-semibold mt-0.5">{formatInr(data.cost.aiCostInr)}</div></div>
                <div><div className="text-slate-500">Messaging Cost</div><div className="text-lg font-mono font-semibold mt-0.5">{formatInr(data.cost.messagingCostInr)}</div></div>
                <div><div className="text-slate-500">Attributable Infra</div><div className="text-lg font-mono font-semibold mt-0.5">{formatInr(data.cost.infrastructureCostInr)}</div></div>
                <div>
                  <div className="text-slate-500">Cost / Rescued (Target &lt;₹10)</div>
                  <div className="text-lg font-mono font-semibold mt-0.5">
                    {data.cost.costPerRescuedInr !== null ? formatInr(data.cost.costPerRescuedInr) : 'Pending'}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">Est. RTO Avoided (₹150–₹200/u)</div>
                  <div className="text-lg font-mono font-semibold text-emerald-700 mt-0.5">
                    {formatInr(data.cost.estimatedRtoAvoidedLowInr)}–{formatInr(data.cost.estimatedRtoAvoidedHighInr)}
                  </div>
                </div>
              </div>
            </div>
          </>
        )}
      </div>
    </AppLayout>
  );
}
