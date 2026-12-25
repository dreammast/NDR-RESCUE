import type { ReactNode } from 'react';
import { AlertCircle, CheckCircle2, Clock, XCircle, X } from 'lucide-react';
import type { RecoveryStatus } from '../types';

export function StatusLabel({ status }: { status: RecoveryStatus | string }) {
  const s = status || 'Unknown';
  let tone = 'text-slate-700';
  let icon = <Clock className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true" />;

  if (['Re-attempt Scheduled', 'Resolved', 'verified', 'Prepaid Link Sent'].includes(s)) {
    tone = 'text-emerald-700';
    icon = <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" aria-hidden="true" />;
  } else if (['RTO Confirmed', 'Customer Opted Out', 'failed', 'Human Review Required'].includes(s)) {
    tone = 'text-red-700';
    icon = <XCircle className="w-3.5 h-3.5 text-red-600 shrink-0" aria-hidden="true" />;
  } else if (['Awaiting Customer', 'Reminder Sent', 'Address Correction Pending', 'Awaiting Confirmation', 'uncertain', 'pending', 'executing', 'Contact Initiated'].includes(s)) {
    tone = 'text-amber-700';
    icon = <AlertCircle className="w-3.5 h-3.5 text-amber-600 shrink-0" aria-hidden="true" />;
  }

  return (
    <span className={`inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap ${tone}`}>
      {icon}
      <span>{s}</span>
    </span>
  );
}

export function KpiCard({
  label,
  value,
  subtext,
  accent,
}: {
  label: string;
  value: string | number;
  subtext?: string;
  accent?: 'default' | 'green' | 'amber' | 'red' | 'blue';
}) {
  const colorClass =
    accent === 'green' ? 'text-emerald-700' :
    accent === 'amber' ? 'text-amber-700' :
    accent === 'red' ? 'text-red-700' :
    accent === 'blue' ? 'text-blue-700' :
    'text-slate-900';

  return (
    <div className="bg-white border border-slate-200 rounded-md p-4">
      <div className="text-xs font-medium text-slate-500">{label}</div>
      <div className={`mt-1.5 text-2xl font-semibold tracking-tight font-mono tabular-nums ${colorClass}`}>
        {value}
      </div>
      {subtext ? <div className="mt-1 text-xs text-slate-500">{subtext}</div> : null}
    </div>
  );
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="bg-white border border-slate-200 rounded-md p-10 text-center">
      <h3 className="text-sm font-semibold text-slate-900">{title}</h3>
      <p className="mt-1.5 text-sm text-slate-500 max-w-md mx-auto">{description}</p>
      {action ? <div className="mt-4 flex justify-center">{action}</div> : null}
    </div>
  );
}

export function ErrorBanner({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="bg-red-50 border border-red-200 rounded-md px-4 py-3 flex items-center justify-between gap-4 text-sm text-red-800" role="alert">
      <span>{message}</span>
      {onRetry ? (
        <button
          type="button"
          onClick={onRetry}
          className="text-xs font-medium text-red-800 underline hover:text-red-950 whitespace-nowrap shrink-0"
        >
          Retry
        </button>
      ) : null}
    </div>
  );
}

export function LoadingRows({ rows = 5 }: { rows?: number }) {
  return (
    <div className="bg-white border border-slate-200 rounded-md divide-y divide-slate-100">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="px-4 py-3.5 flex items-center gap-4 animate-pulse">
          <div className="h-3.5 w-28 bg-slate-200 rounded" />
          <div className="h-3.5 w-20 bg-slate-100 rounded" />
          <div className="h-3.5 flex-1 bg-slate-100 rounded" />
          <div className="h-3.5 w-24 bg-slate-200 rounded" />
        </div>
      ))}
    </div>
  );
}

export function Toast({ message, type = 'info', onClose }: { message: string; type?: 'success' | 'error' | 'info'; onClose: () => void }) {
  const styles =
    type === 'success' ? 'bg-slate-900 text-white border-slate-800' :
    type === 'error' ? 'bg-red-700 text-white border-red-800' :
    'bg-slate-800 text-white border-slate-700';

  return (
    <div className={`fixed bottom-5 right-5 z-50 border rounded-md px-4 py-2.5 shadow-sm flex items-center gap-3 text-sm ${styles}`} role="status">
      <span>{message}</span>
      <button type="button" onClick={onClose} aria-label="Dismiss notification" className="opacity-80 hover:opacity-100">
        <X className="w-4 h-4" />
      </button>
    </div>
  );
}

export function ConfirmModal({
  open,
  title,
  description,
  confirmLabel = 'Confirm',
  danger = false,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  danger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-labelledby="confirm-modal-title">
      <div className="bg-white border border-slate-200 rounded-md w-full max-w-md p-6">
        <h3 id="confirm-modal-title" className="text-base font-semibold text-slate-900">{title}</h3>
        <p className="mt-2 text-sm text-slate-600">{description}</p>
        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className={`px-4 py-2 text-sm font-medium text-white rounded-md ${danger ? 'bg-red-700 hover:bg-red-800' : 'bg-blue-700 hover:bg-blue-800'}`}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
