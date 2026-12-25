import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, ExternalLink, MessageSquare, RefreshCw } from 'lucide-react';
import { AppLayout } from '../components/Layout';
import { ErrorBanner, LoadingRows, StatusLabel, Toast } from '../components/ui';
import { apiFetch, formatDateTime, formatInr, formatLanguage, formatReason } from '../lib/api';
import type { ConversationMessage, ConversationRecord, ShipmentRecord, TimelineEntry, TmsOperation } from '../types';

interface ShipmentDetailResponse {
  shipment: ShipmentRecord;
  conversation: ConversationRecord | null;
  messages: ConversationMessage[];
  operations: TmsOperation[];
  timeline: TimelineEntry[];
}

export function ShipmentDetailPage() {
  const { awb = '' } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<{ msg: string; type: 'success' | 'error' } | null>(null);

  const { data, isLoading, error, refetch } = useQuery<ShipmentDetailResponse>({
    queryKey: ['shipment', awb],
    queryFn: () => apiFetch<ShipmentDetailResponse>(`/api/shipments/${encodeURIComponent(awb)}`),
    enabled: Boolean(awb),
  });

  const handleStartConversation = async () => {
    setBusy(true);
    try {
      const res = await apiFetch<{ conversation: ConversationRecord }>(`/api/shipments/${encodeURIComponent(awb)}/start-conversation`, {
        method: 'POST',
      });
      await queryClient.invalidateQueries({ queryKey: ['shipment', awb] });
      navigate(`/conversations/${res.conversation.id}`);
    } catch (err) {
      setToast({ msg: err instanceof Error ? err.message : 'Failed to start conversation.', type: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const handleRefresh = async () => {
    setBusy(true);
    try {
      await apiFetch(`/api/shipments/${encodeURIComponent(awb)}/refresh`, { method: 'POST' });
      await queryClient.invalidateQueries({ queryKey: ['shipment', awb] });
      setToast({ msg: 'Shipment status refreshed from live TMS.', type: 'success' });
    } catch (err) {
      setToast({ msg: err instanceof Error ? err.message : 'Failed to refresh from TMS.', type: 'error' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <AppLayout
      headerAction={
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleRefresh}
            disabled={busy}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>Refresh TMS</span>
          </button>
          {data?.conversation ? (
            <Link
              to={`/conversations/${data.conversation.id}`}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md whitespace-nowrap"
            >
              <MessageSquare className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Open Conversation</span>
            </Link>
          ) : (
            <button
              type="button"
              onClick={handleStartConversation}
              disabled={busy || !data}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-60 rounded-md whitespace-nowrap"
            >
              <MessageSquare className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Start Rescue Chat</span>
            </button>
          )}
        </div>
      }
    >
      <div className="space-y-5">
        <Link to="/shipments" className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900">
          <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" /> Back to NDR Shipments
        </Link>

        {error ? <ErrorBanner message={error instanceof Error ? error.message : 'Unable to load shipment.'} onRetry={() => refetch()} /> : null}

        {isLoading ? (
          <LoadingRows rows={6} />
        ) : data ? (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            {/* Left info column */}
            <div className="space-y-4">
              <div className="bg-white border border-slate-200 rounded-md p-4">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="font-mono text-base font-semibold text-slate-900">{data.shipment.awb}</div>
                    <div className="text-xs text-slate-500 font-mono">{data.shipment.ndrId} · {data.shipment.brand}</div>
                  </div>
                  <StatusLabel status={data.shipment.recoveryStatus} />
                </div>

                <dl className="mt-4 pt-4 border-t border-slate-100 space-y-2.5 text-xs">
                  <div className="flex justify-between">
                    <dt className="text-slate-500">Failure Reason</dt>
                    <dd className="text-slate-900 font-medium text-right">{formatReason(data.shipment.reasonCode)}</dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-slate-500">Courier Remark</dt>
                    <dd className="text-slate-700 text-right max-w-[190px]">{data.shipment.courierRemark || '—'}</dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-slate-500">Attempt</dt>
                    <dd className="font-mono text-slate-900">#{data.shipment.attemptNo} · {formatDateTime(data.shipment.attemptedAt)}</dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-slate-500">Payment Mode</dt>
                    <dd className="font-mono text-slate-900">{data.shipment.paymentMode} ({formatInr(data.shipment.codAmount)})</dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-slate-500">TMS Status</dt>
                    <dd className="font-mono text-slate-900">{data.shipment.tmsStatus}</dd>
                  </div>
                  {data.shipment.nextAttempt ? (
                    <div className="flex justify-between">
                      <dt className="text-slate-500">Scheduled Re-attempt</dt>
                      <dd className="font-mono text-emerald-700 font-medium">{data.shipment.nextAttempt.date} ({data.shipment.nextAttempt.slot})</dd>
                    </div>
                  ) : null}
                </dl>
              </div>

              <div className="bg-white border border-slate-200 rounded-md p-4">
                <h2 className="text-xs font-semibold text-slate-900 mb-3">Customer Details (Masked)</h2>
                <dl className="space-y-2 text-xs">
                  <div className="flex justify-between">
                    <dt className="text-slate-500">Identity</dt>
                    <dd className="text-slate-900">{data.shipment.customerNameMasked}</dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-slate-500">Phone</dt>
                    <dd className="font-mono text-slate-900">{data.shipment.customerPhoneMasked}</dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-slate-500">Preferred Language</dt>
                    <dd className="text-slate-900">{formatLanguage(data.shipment.preferredLanguage)}</dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-slate-500">Address (Redacted)</dt>
                    <dd className="text-slate-700 text-right max-w-[190px]">{data.shipment.addressMasked}</dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-slate-500">Opt-Out Status</dt>
                    <dd className={data.shipment.optedOut ? 'text-red-700 font-medium' : 'text-slate-700'}>
                      {data.shipment.optedOut ? 'Opted Out' : 'Active'}
                    </dd>
                  </div>
                </dl>

                {data.conversation ? (
                  <div className="mt-4 pt-3 border-t border-slate-100">
                    <a
                      href={`/chat/${data.conversation.id}`}
                      className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-700 hover:underline"
                    >
                      Open Customer WhatsApp-Style Chat <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                    </a>
                  </div>
                ) : null}
              </div>
            </div>

            {/* Middle: Conversation history + TMS operations */}
            <div className="lg:col-span-2 space-y-4">
              <div className="bg-white border border-slate-200 rounded-md p-4">
                <div className="flex items-center justify-between mb-3">
                  <h2 className="text-sm font-semibold text-slate-900">TMS Write-Back History</h2>
                  <span className="text-xs font-mono text-slate-500">{data.operations.length} operations</span>
                </div>
                {data.operations.length === 0 ? (
                  <p className="text-xs text-slate-500">No TMS write-back operations recorded for this shipment yet.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead className="border-b border-slate-200 text-slate-500 text-left">
                        <tr>
                          <th className="py-1.5 font-medium">Action</th>
                          <th className="py-1.5 font-medium">Status</th>
                          <th className="py-1.5 font-medium">Idempotency Key</th>
                          <th className="py-1.5 font-medium text-right">Attempts</th>
                          <th className="py-1.5 font-medium text-right">Verified At</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {data.operations.map((op) => (
                          <tr key={op.id}>
                            <td className="py-2 font-mono text-slate-900">{op.operationType}</td>
                            <td className="py-2"><StatusLabel status={op.status} /></td>
                            <td className="py-2 font-mono text-slate-500 truncate max-w-[180px]">{op.idempotencyKey}</td>
                            <td className="py-2 font-mono text-right">{op.attempts}</td>
                            <td className="py-2 font-mono text-right text-slate-500">{formatDateTime(op.verifiedAt)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              <div className="bg-white border border-slate-200 rounded-md p-4">
                <h2 className="text-sm font-semibold text-slate-900 mb-3">Complete Shipment Timeline</h2>
                <div className="space-y-3">
                  {data.timeline.map((t) => (
                    <div key={t.id} className="flex gap-3 text-xs border-b border-slate-100 pb-2.5 last:border-0 last:pb-0">
                      <div className="font-mono text-slate-400 whitespace-nowrap w-28 shrink-0">{formatDateTime(t.at)}</div>
                      <div className="min-w-0">
                        <div className="font-medium text-slate-900">{t.event.replace(/_/g, ' ')} <span className="font-normal text-slate-400">· {t.source}</span></div>
                        <div className="text-slate-600 mt-0.5 break-words">{t.detail}</div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        ) : null}
      </div>

      {toast ? <Toast message={toast.msg} type={toast.type} onClose={() => setToast(null)} /> : null}
    </AppLayout>
  );
}
