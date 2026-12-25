import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';
import { AppLayout } from '../components/Layout';
import { ErrorBanner, KpiCard, LoadingRows, StatusLabel, Toast } from '../components/ui';
import { apiFetch, formatDateTime } from '../lib/api';
import type { TmsOperation } from '../types';

interface OperationsResponse {
  operations: TmsOperation[];
  reminders: Array<{ id: string; conversationId: string; awb: string; reminderNumber: number; status: string; sentAt: string; escalatedAt?: string | null }>;
  optOuts: Array<{ id: string; awb: string; reason: string; tmsSynced: boolean; createdAt: string }>;
  polling: {
    enabled: boolean;
    intervalMs: number;
    checkpointPage: number;
    checkpointStatus: string;
    lastSyncAt: string | null;
    lastSyncError: string | null;
    webhookUrl: string | null;
    tmsConnected: boolean;
  };
  workers: {
    lastPollRunAt: string | null;
    lastReminderRunAt: string | null;
    lastReconcileRunAt: string | null;
    lastPollError: string | null;
  };
  summary: {
    totalOps: number;
    verifiedOps: number;
    uncertainOps: number;
    failedOps: number;
    optOutsCount: number;
    remindersSent: number;
    ndrEventsCount: number;
    conversationsCount: number;
  };
}

export function MonitoringPage() {
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<{ msg: string; type: 'success' | 'error' } | null>(null);

  const { data, isLoading, error, refetch } = useQuery<OperationsResponse>({
    queryKey: ['operations'],
    queryFn: () => apiFetch<OperationsResponse>('/api/operations'),
    refetchInterval: 15_000,
  });

  const handleRetryOp = async (opId: string) => {
    setBusy(true);
    try {
      const res = await apiFetch<{ verified: boolean }>(`/api/operations/${opId}/retry`, { method: 'POST' });
      setToast({
        msg: res.verified ? 'Operation verified against live TMS.' : 'Retry completed, awaiting verification.',
        type: res.verified ? 'success' : 'error',
      });
      await queryClient.invalidateQueries({ queryKey: ['operations'] });
    } catch (err) {
      setToast({ msg: err instanceof Error ? err.message : 'Retry failed.', type: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const handleRunSweep = async () => {
    setBusy(true);
    try {
      const res = await apiFetch<{ reminders: { remindersSent: number; escalated: number }; reconciled: { checked: number; verified: number } }>(
        '/api/operations/run-sweep',
        { method: 'POST' }
      );
      setToast({
        msg: `Sweep complete: ${res.reminders.remindersSent} reminders, ${res.reminders.escalated} escalations, ${res.reconciled.verified}/${res.reconciled.checked} reconciled.`,
        type: 'success',
      });
      await queryClient.invalidateQueries({ queryKey: ['operations'] });
    } catch (err) {
      setToast({ msg: err instanceof Error ? err.message : 'Sweep failed.', type: 'error' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <AppLayout
      headerAction={
        <button
          type="button"
          onClick={handleRunSweep}
          disabled={busy}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-60 rounded-md whitespace-nowrap"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} aria-hidden="true" />
          <span>Run Worker Sweep</span>
        </button>
      }
    >
      <div className="space-y-5">
        {error ? <ErrorBanner message={error instanceof Error ? error.message : 'Failed to load monitoring data.'} onRetry={() => refetch()} /> : null}

        {isLoading || !data ? (
          <LoadingRows rows={6} />
        ) : (
          <>
            <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
              <KpiCard label="Total TMS Operations" value={data.summary.totalOps} />
              <KpiCard label="Verified Writes" value={data.summary.verifiedOps} accent="green" />
              <KpiCard label="Uncertain / Pending" value={data.summary.uncertainOps} accent={data.summary.uncertainOps > 0 ? 'amber' : 'default'} />
              <KpiCard label="Failed Writes" value={data.summary.failedOps} accent={data.summary.failedOps > 0 ? 'red' : 'default'} />
              <KpiCard label="Persistent Opt-Outs" value={data.summary.optOutsCount} />
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 text-xs">
              <div className="bg-white border border-slate-200 rounded-md p-4">
                <h2 className="font-semibold text-slate-900 mb-2">NDR Polling Checkpoint</h2>
                <dl className="space-y-1.5">
                  <div className="flex justify-between"><dt className="text-slate-500">Status</dt><dd className={data.polling.tmsConnected ? 'text-emerald-700 font-medium' : 'text-amber-700 font-medium'}>{data.polling.tmsConnected ? 'Connected' : 'Disconnected'}</dd></div>
                  <div className="flex justify-between"><dt className="text-slate-500">Polling Enabled</dt><dd>{data.polling.enabled ? 'Yes' : 'Paused'}</dd></div>
                  <div className="flex justify-between"><dt className="text-slate-500">Interval</dt><dd className="font-mono">{Math.round(data.polling.intervalMs / 1000)}s</dd></div>
                  <div className="flex justify-between"><dt className="text-slate-500">Next Page Checkpoint</dt><dd className="font-mono">Page {data.polling.checkpointPage}</dd></div>
                  <div className="flex justify-between"><dt className="text-slate-500">Last Sync</dt><dd className="font-mono">{formatDateTime(data.polling.lastSyncAt)}</dd></div>
                </dl>
              </div>
              <div className="bg-white border border-slate-200 rounded-md p-4">
                <h2 className="font-semibold text-slate-900 mb-2">Reminder Compliance (Max 1)</h2>
                <dl className="space-y-1.5">
                  <div className="flex justify-between"><dt className="text-slate-500">Reminders Dispatched</dt><dd className="font-mono">{data.summary.remindersSent}</dd></div>
                  <div className="flex justify-between"><dt className="text-slate-500">Escalated No-Reply</dt><dd className="font-mono">{data.reminders.filter((r) => r.status === 'escalated_no_reply').length}</dd></div>
                  <div className="flex justify-between"><dt className="text-slate-500">Last Worker Run</dt><dd className="font-mono">{formatDateTime(data.workers.lastReminderRunAt)}</dd></div>
                </dl>
              </div>
              <div className="bg-white border border-slate-200 rounded-md p-4">
                <h2 className="font-semibold text-slate-900 mb-2">Webhook & Deduplication</h2>
                <dl className="space-y-1.5">
                  <div className="flex justify-between"><dt className="text-slate-500">Unique NDR Events</dt><dd className="font-mono">{data.summary.ndrEventsCount}</dd></div>
                  <div className="flex justify-between"><dt className="text-slate-500">Conversations Tracked</dt><dd className="font-mono">{data.summary.conversationsCount}</dd></div>
                  <div className="flex justify-between"><dt className="text-slate-500">Webhook URL</dt><dd className="font-mono truncate max-w-[160px]">{data.polling.webhookUrl || 'Not registered'}</dd></div>
                </dl>
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-md overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
                <h2 className="text-sm font-semibold text-slate-900">TMS Write Operations & Idempotency Log</h2>
                <span className="text-xs text-slate-500 font-mono">{data.operations.length} records</span>
              </div>
              {data.operations.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-500">No TMS write operations executed yet. Confirm an action in a conversation to see verified write-backs here.</div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 text-left">
                      <tr>
                        <th className="px-3 py-2 font-medium">AWB</th>
                        <th className="px-3 py-2 font-medium">Action</th>
                        <th className="px-3 py-2 font-medium">Status</th>
                        <th className="px-3 py-2 font-medium">Idempotency Key</th>
                        <th className="px-3 py-2 font-medium text-right">Attempts</th>
                        <th className="px-3 py-2 font-medium text-right">Updated</th>
                        <th className="px-3 py-2 font-medium text-right">Reconcile</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {data.operations.map((op) => (
                        <tr key={op.id}>
                          <td className="px-3 py-2 font-mono text-slate-900">{op.awb}</td>
                          <td className="px-3 py-2 font-mono text-slate-700">{op.operationType}</td>
                          <td className="px-3 py-2"><StatusLabel status={op.status} /></td>
                          <td className="px-3 py-2 font-mono text-slate-500 truncate max-w-[200px]">{op.idempotencyKey}</td>
                          <td className="px-3 py-2 font-mono text-right">{op.attempts}</td>
                          <td className="px-3 py-2 font-mono text-right text-slate-500">{formatDateTime(op.updatedAt)}</td>
                          <td className="px-3 py-2 text-right">
                            {op.status !== 'verified' ? (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => handleRetryOp(op.id)}
                                className="font-medium text-blue-700 hover:underline disabled:opacity-50"
                              >
                                Retry & Verify
                              </button>
                            ) : (
                              <span className="text-slate-400">Verified</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </>
        )}
      </div>
      {toast ? <Toast message={toast.msg} type={toast.type} onClose={() => setToast(null)} /> : null}
    </AppLayout>
  );
}
