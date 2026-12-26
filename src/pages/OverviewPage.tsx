import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ArrowRight, RefreshCw } from 'lucide-react';
import { AppLayout } from '../components/Layout';
import { EmptyState, ErrorBanner, KpiCard, LoadingRows, Toast } from '../components/ui';
import { apiFetch, formatDateTime, formatInr } from '../lib/api';
import { useAuth } from '../lib/auth';

interface DashboardResponse {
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
    awaitingResponse: number;
    rescueRate: number;
    medianResolutionMinutes: number | null;
  };
  charts: {
    volumeByDay: Array<{ date: string; total: number; rescued: number; unresolved: number }>;
    rescuedVsUnresolved: Array<{ name: string; value: number }>;
    failureReasons: Array<{ reason: string; count: number }>;
    byBrand: Array<{ brand: string; total: number; contacted: number; rescued: number; rto: number; rescueRate: number }>;
    byLanguage: Array<{ language: string; total: number; resolved: number; rescued: number }>;
    resolutionTimeBuckets: Array<{ bucket: string; count: number }>;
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
  targets: {
    rtoReductionTargetPct: number;
    rtoBaselinePct: number;
    reattemptSuccessTargetPct: number;
    medianResolutionTargetMinutes: number;
    costPerRescuedTargetInr: number;
    disclaimer: string;
  };
  connection: {
    tmsConnected: boolean;
    tenantId: string;
    tenantName: string;
    lastSyncAt: string | null;
    lastSyncError: string | null;
  };
}

const CHART_COLORS = ['#1d4ed8', '#15803d', '#d97706', '#dc2626', '#64748b'];

export function OverviewPage() {
  const { refreshStatus } = useAuth();
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<{ msg: string; type: 'success' | 'error' } | null>(null);

  const { data, isLoading, error, refetch } = useQuery<DashboardResponse>({
    queryKey: ['dashboard'],
    queryFn: () => apiFetch<DashboardResponse>('/api/dashboard'),
  });

  const handleQuickCreateTenant = async () => {
    setBusy(true);
    try {
      const res = await apiFetch<{ tenantId: string; syncResult: { newRecords: number; conversationsCreated: number } }>(
        '/api/settings/tms/create-tenant',
        { method: 'POST', body: JSON.stringify({ name: 'Dellivery NDR Rescue Pilot' }) }
      );
      setToast({
        msg: `Connected sandbox tenant ${res.tenantId} and synced ${res.syncResult.newRecords} real NDR events.`,
        type: 'success',
      });
      await refreshStatus();
      await queryClient.invalidateQueries();
    } catch (err) {
      setToast({ msg: err instanceof Error ? err.message : 'Failed to connect TMS sandbox.', type: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const handleSyncNow = async () => {
    setBusy(true);
    try {
      const res = await apiFetch<{ fetched: number; newRecords: number; conversationsCreated: number }>('/api/shipments/sync', {
        method: 'POST',
        body: JSON.stringify({ pages: 1 }),
      });
      setToast({ msg: `Synced ${res.fetched} events (${res.newRecords} new, ${res.conversationsCreated} chats started).`, type: 'success' });
      await queryClient.invalidateQueries();
    } catch (err) {
      setToast({ msg: err instanceof Error ? err.message : 'Sync failed.', type: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const headerAction = data?.connection.tmsConnected ? (
    <button
      type="button"
      onClick={handleSyncNow}
      disabled={busy}
      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-60 rounded-md whitespace-nowrap shrink-0"
    >
      <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} aria-hidden="true" />
      <span>{busy ? 'Syncing...' : 'Sync TMS NDRs'}</span>
    </button>
  ) : undefined;

  return (
    <AppLayout headerAction={headerAction}>
      <div className="space-y-6">
        {error ? <ErrorBanner message={error instanceof Error ? error.message : 'Failed to load dashboard metrics.'} onRetry={() => refetch()} /> : null}

        {isLoading ? (
          <LoadingRows rows={6} />
        ) : data && data.kpis.totalNdrs === 0 ? (
          <div className="space-y-6">
            <EmptyState
              title="No NDR shipments ingested yet"
              description={
                data.connection.tmsConnected
                  ? 'Your TMS sandbox is connected. Pull the latest open NDR events to populate the operations dashboard.'
                  : 'Create a live Dellivery TMS sandbox tenant to retrieve real NDR events, initiate multilingual rescue conversations, and track recovery metrics.'
              }
              action={
                data.connection.tmsConnected ? (
                  <button
                    type="button"
                    onClick={handleSyncNow}
                    disabled={busy}
                    className="px-4 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-60 rounded-md"
                  >
                    {busy ? 'Syncing NDR Events...' : 'Sync Open NDR Events'}
                  </button>
                ) : (
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    <button
                      type="button"
                      onClick={handleQuickCreateTenant}
                      disabled={busy}
                      className="px-4 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-60 rounded-md"
                    >
                      {busy ? 'Connecting Sandbox...' : 'Provision TMS Sandbox & Sync 50 NDRs'}
                    </button>
                    <Link
                      to="/settings"
                      className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50"
                    >
                      Configure Existing Key
                    </Link>
                  </div>
                )
              }
            />
          </div>
        ) : data ? (
          <>
            {data.connection.lastSyncError ? (
              <ErrorBanner message={`Last TMS sync issue: ${data.connection.lastSyncError}`} onRetry={handleSyncNow} />
            ) : null}

            {/* Metadata strip */}
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
              <div className="flex flex-wrap items-center gap-2">
                <span>Tenant: <span className="font-mono text-slate-700">{data.connection.tenantId || 'Custom'}</span></span>
                <span aria-hidden="true">·</span>
                <span>Last synced: <span className="font-mono text-slate-700">{formatDateTime(data.connection.lastSyncAt)}</span></span>
                <span aria-hidden="true">·</span>
                <span>Awaiting response: <span className="font-mono text-slate-700">{data.kpis.awaitingResponse}</span></span>
              </div>
              <Link to="/shipments" className="inline-flex items-center gap-1 font-medium text-blue-700 hover:underline">
                View all shipments <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              </Link>
            </div>

            {/* 6 Executive KPI Cards */}
            <div className="grid grid-cols-2 lg:grid-cols-6 gap-4">
              <KpiCard label="Total NDRs" value={data.kpis.totalNdrs} subtext="Fetched from TMS" />
              <KpiCard label="Customers Contacted" value={data.kpis.contacted} subtext={`${data.kpis.contactRate}% contact rate`} accent="blue" />
              <KpiCard label="Conversations Resolved" value={data.kpis.resolvedConversations} subtext={`${data.kpis.rtoConfirmed} RTO · ${data.kpis.optedOut} opt-out`} />
              <KpiCard label="Shipments Rescued" value={data.kpis.rescuedShipments} subtext={`${data.kpis.verifiedDelivered} verified delivered`} accent="green" />
              <KpiCard label="Rescue Rate" value={`${data.kpis.rescueRate}%`} subtext="Of contacted NDRs" accent={data.kpis.rescueRate >= 70 ? 'green' : 'default'} />
              <KpiCard label="Pending Human Review" value={data.kpis.humanReview} subtext="Escalated / paused" accent={data.kpis.humanReview > 0 ? 'red' : 'default'} />
            </div>

            {/* Primary Charts Row */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
              <div className="lg:col-span-2 bg-white border border-slate-200 rounded-md p-4">
                <div className="flex items-center justify-between mb-3">
                  <div>
                    <h2 className="text-sm font-semibold text-slate-900">NDR Volume by Day</h2>
                    <p className="text-xs text-slate-500">Rescued/scheduled actions vs unresolved shipments</p>
                  </div>
                </div>
                <div className="h-64 w-full min-w-0">
                  <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                    <BarChart data={data.charts.volumeByDay}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                      <XAxis dataKey="date" tick={{ fontSize: 11, fill: '#64748b' }} />
                      <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#64748b' }} />
                      <Tooltip />
                      <Legend wrapperStyle={{ fontSize: 12 }} />
                      <Bar dataKey="rescued" name="Rescued / Scheduled" stackId="a" fill="#15803d" radius={[0, 0, 0, 0]} />
                      <Bar dataKey="unresolved" name="Unresolved" stackId="a" fill="#cbd5e1" radius={[3, 3, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>

              <div className="bg-white border border-slate-200 rounded-md p-4">
                <h2 className="text-sm font-semibold text-slate-900">Failure Reasons Distribution</h2>
                <p className="text-xs text-slate-500 mb-3">Real counts from ingested NDR records</p>
                <div className="space-y-2.5">
                  {data.charts.failureReasons.map((item, idx) => {
                    const max = data.charts.failureReasons[0]?.count || 1;
                    const pct = Math.round((item.count / Math.max(1, data.kpis.totalNdrs)) * 100);
                    return (
                      <div key={item.reason}>
                        <div className="flex justify-between text-xs mb-1">
                          <span className="text-slate-700 truncate pr-2">{item.reason}</span>
                          <span className="font-mono tabular-nums text-slate-900 shrink-0">{item.count} ({pct}%)</span>
                        </div>
                        <div className="h-2 bg-slate-100 rounded overflow-hidden">
                          <div
                            className="h-full rounded"
                            style={{
                              width: `${Math.max(3, (item.count / max) * 100)}%`,
                              backgroundColor: CHART_COLORS[idx % CHART_COLORS.length],
                            }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Secondary Analytics Row */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
              <div className="bg-white border border-slate-200 rounded-md p-4">
                <h2 className="text-sm font-semibold text-slate-900">Rescue Rate by Brand</h2>
                <p className="text-xs text-slate-500 mb-3">Top brands by NDR volume</p>
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 text-slate-500 text-left">
                        <th className="py-1.5 font-medium">Brand</th>
                        <th className="py-1.5 font-medium text-right">NDRs</th>
                        <th className="py-1.5 font-medium text-right">Rescued</th>
                        <th className="py-1.5 font-medium text-right">Rate</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {data.charts.byBrand.slice(0, 8).map((b) => (
                        <tr key={b.brand}>
                          <td className="py-2 text-slate-800 truncate max-w-[130px]">{b.brand}</td>
                          <td className="py-2 text-right font-mono tabular-nums">{b.total}</td>
                          <td className="py-2 text-right font-mono tabular-nums">{b.rescued}</td>
                          <td className="py-2 text-right font-mono tabular-nums text-slate-900">{b.rescueRate}%</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="bg-white border border-slate-200 rounded-md p-4">
                <h2 className="text-sm font-semibold text-slate-900">Language Performance</h2>
                <p className="text-xs text-slate-500 mb-3">Conversations initiated and resolved</p>
                <div className="h-52 w-full min-w-0">
                  <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                    <BarChart data={data.charts.byLanguage}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                      <XAxis dataKey="language" tick={{ fontSize: 11, fill: '#64748b' }} />
                      <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#64748b' }} />
                      <Tooltip />
                      <Bar dataKey="total" name="Total" fill="#1d4ed8" radius={[2, 2, 0, 0]} />
                      <Bar dataKey="rescued" name="Rescued" fill="#15803d" radius={[2, 2, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>

              <div className="bg-white border border-slate-200 rounded-md p-4 flex flex-col justify-between">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">Cost & Recovery Economics</h2>
                  <p className="text-xs text-slate-500 mb-3">Calculated from recorded usage & verified actions</p>
                  <dl className="space-y-2 text-xs">
                    <div className="flex justify-between">
                      <dt className="text-slate-600">Total operating cost (AI + msg + infra)</dt>
                      <dd className="font-mono tabular-nums font-medium">{formatInr(data.cost.totalOperatingCostInr)}</dd>
                    </div>
                    <div className="flex justify-between">
                      <dt className="text-slate-600">Cost per rescued shipment</dt>
                      <dd className="font-mono tabular-nums font-semibold text-slate-900">
                        {data.cost.costPerRescuedInr !== null ? formatInr(data.cost.costPerRescuedInr) : 'Pending rescued'}
                      </dd>
                    </div>
                    <div className="flex justify-between">
                      <dt className="text-slate-600">Target cost benchmark</dt>
                      <dd className="font-mono tabular-nums text-slate-500">&lt; ₹{data.cost.targetCostPerRescuedInr} / shipment</dd>
                    </div>
                    <div className="pt-2 border-t border-slate-100 flex justify-between">
                      <dt className="text-slate-600">Est. RTO cost avoided (₹150–₹200 range)</dt>
                      <dd className="font-mono tabular-nums font-medium text-emerald-700">
                        {formatInr(data.cost.estimatedRtoAvoidedLowInr)} – {formatInr(data.cost.estimatedRtoAvoidedHighInr)}
                      </dd>
                    </div>
                  </dl>
                </div>

                <div className="mt-4 pt-3 border-t border-slate-100 text-[11px] text-slate-500">
                  TMS Actions: <span className="font-mono text-emerald-700">{data.charts.tmsActions.verified} verified</span> ·{' '}
                  <span className="font-mono text-amber-700">{data.charts.tmsActions.uncertain} uncertain</span> ·{' '}
                  <span className="font-mono text-red-700">{data.charts.tmsActions.failed} failed</span>
                </div>
              </div>
            </div>

            <div className="text-xs text-slate-500 bg-white border border-slate-200 rounded-md px-4 py-2.5">
              Evaluation note: {data.targets.disclaimer} Business targets: reduce RTO rate from {data.targets.rtoBaselinePct}% to below {data.targets.rtoReductionTargetPct}%, &gt;{data.targets.reattemptSuccessTargetPct}% re-attempt success, median resolution &lt;2h, AI cost &lt;₹{data.targets.costPerRescuedTargetInr}/rescued shipment.
            </div>
          </>
        ) : null}
      </div>

      {toast ? <Toast message={toast.msg} type={toast.type} onClose={() => setToast(null)} /> : null}
    </AppLayout>
  );
}
