import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, RefreshCw, Search } from 'lucide-react';
import { AppLayout } from '../components/Layout';
import { EmptyState, ErrorBanner, LoadingRows, StatusLabel, Toast } from '../components/ui';
import { apiFetch, formatDateTime, formatLanguage, formatReason } from '../lib/api';
import type { ShipmentRecord } from '../types';

interface ShipmentsResponse {
  items: ShipmentRecord[];
  total: number;
  page: number;
  perPage: number;
  totalPages: number;
  facets: {
    brands: string[];
    reasons: string[];
    employees: Array<{ id: string; name: string }>;
  };
}

const STATUS_OPTIONS = [
  'New NDR',
  'Contact Initiated',
  'Awaiting Customer',
  'Reminder Sent',
  'Address Correction Pending',
  'Awaiting Confirmation',
  'Re-attempt Scheduled',
  'Prepaid Link Sent',
  'RTO Confirmed',
  'Human Review Required',
  'Customer Opted Out',
  'Resolved',
];

export function ShipmentsPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [q, setQ] = useState('');
  const [brand, setBrand] = useState('');
  const [reason, setReason] = useState('');
  const [language, setLanguage] = useState('');
  const [status, setStatus] = useState('');
  const [employee, setEmployee] = useState('');
  const [page, setPage] = useState(1);
  const [syncing, setSyncing] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [newReason, setNewReason] = useState('CUSTOMER_NOT_REACHABLE');
  const [newLang, setNewLang] = useState<'en' | 'hi' | 'ta'>('en');
  const [newName, setNewName] = useState('Rohan Kulkarni');
  const [creating, setCreating] = useState(false);
  const [toast, setToast] = useState<{ msg: string; type: 'success' | 'error' } | null>(null);

  const params = new URLSearchParams();
  if (q) params.set('q', q);
  if (brand) params.set('brand', brand);
  if (reason) params.set('reason', reason);
  if (language) params.set('language', language);
  if (status) params.set('status', status);
  if (employee) params.set('employee', employee);
  params.set('page', String(page));
  params.set('perPage', '20');

  const { data, isLoading, error, refetch } = useQuery<ShipmentsResponse>({
    queryKey: ['shipments', params.toString()],
    queryFn: () => apiFetch<ShipmentsResponse>(`/api/shipments?${params.toString()}`),
  });

  const handleSync = async () => {
    setSyncing(true);
    try {
      const res = await apiFetch<{ fetched: number; newRecords: number; nextPage: number | null }>('/api/shipments/sync', {
        method: 'POST',
        body: JSON.stringify({ pages: 1 }),
      });
      setToast({ msg: `Fetched ${res.fetched} NDR events (${res.newRecords} new records).`, type: 'success' });
      await queryClient.invalidateQueries({ queryKey: ['shipments'] });
      await queryClient.invalidateQueries({ queryKey: ['dashboard'] });
    } catch (err) {
      setToast({ msg: err instanceof Error ? err.message : 'Sync failed.', type: 'error' });
    } finally {
      setSyncing(false);
    }
  };

  const handleCreateSandboxNdr = async (e: FormEvent) => {
    e.preventDefault();
    setCreating(true);
    try {
      const res = await apiFetch<{ shipment: ShipmentRecord }>('/api/shipments/sandbox-ndr', {
        method: 'POST',
        body: JSON.stringify({
          reason_code: newReason,
          language: newLang,
          customer_name: newName,
        }),
      });
      setCreateOpen(false);
      setToast({ msg: `Created live sandbox NDR ${res.shipment.awb}.`, type: 'success' });
      await queryClient.invalidateQueries();
      navigate(`/shipments/${res.shipment.awb}`);
    } catch (err) {
      setToast({ msg: err instanceof Error ? err.message : 'Failed to create sandbox NDR.', type: 'error' });
    } finally {
      setCreating(false);
    }
  };

  const headerAction = (
    <div className="flex items-center gap-2">
      <button
        type="button"
        onClick={() => setCreateOpen(true)}
        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 whitespace-nowrap shrink-0"
      >
        <Plus className="w-3.5 h-3.5" aria-hidden="true" />
        <span>New Test NDR</span>
      </button>
      <button
        type="button"
        onClick={handleSync}
        disabled={syncing}
        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-60 rounded-md whitespace-nowrap shrink-0"
      >
        <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} aria-hidden="true" />
        <span>{syncing ? 'Syncing...' : 'Sync Next Page'}</span>
      </button>
    </div>
  );

  return (
    <AppLayout headerAction={headerAction}>
      <div className="space-y-4">
        {error ? <ErrorBanner message={error instanceof Error ? error.message : 'Failed to load shipments.'} onRetry={() => refetch()} /> : null}

        {/* Filters */}
        <div className="bg-white border border-slate-200 rounded-md p-3 flex flex-wrap items-center gap-2.5">
          <div className="relative flex-1 min-w-[240px]">
            <Search className="w-4 h-4 text-slate-400 absolute left-2.5 top-2.5" aria-hidden="true" />
            <input
              type="search"
              value={q}
              onChange={(e) => { setQ(e.target.value); setPage(1); }}
              placeholder="Search AWB, NDR ID, or brand..."
              aria-label="Search shipments"
              className="w-full pl-8 pr-3 py-1.5 text-sm border border-slate-300 rounded-md bg-white focus:outline-none focus:border-blue-700"
            />
          </div>

          <select aria-label="Filter by brand" value={brand} onChange={(e) => { setBrand(e.target.value); setPage(1); }} className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white">
            <option value="">All Brands</option>
            {data?.facets.brands.map((b) => <option key={b} value={b}>{b}</option>)}
          </select>

          <select aria-label="Filter by failure reason" value={reason} onChange={(e) => { setReason(e.target.value); setPage(1); }} className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white">
            <option value="">All Reasons</option>
            {data?.facets.reasons.map((r) => <option key={r} value={r}>{formatReason(r)}</option>)}
          </select>

          <select aria-label="Filter by language" value={language} onChange={(e) => { setLanguage(e.target.value); setPage(1); }} className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white">
            <option value="">All Languages</option>
            <option value="en">English</option>
            <option value="hinglish">Hinglish</option>
            <option value="hi">Hindi</option>
            <option value="ta">Tamil</option>
          </select>

          <select aria-label="Filter by status" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white">
            <option value="">All Statuses</option>
            {STATUS_OPTIONS.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>

          <select aria-label="Filter by assigned employee" value={employee} onChange={(e) => { setEmployee(e.target.value); setPage(1); }} className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white">
            <option value="">All Assignees</option>
            {data?.facets.employees.map((emp) => <option key={emp.id} value={emp.id}>{emp.name}</option>)}
          </select>
        </div>

        {isLoading ? (
          <LoadingRows rows={8} />
        ) : !data || data.items.length === 0 ? (
          <EmptyState
            title="No matching NDR shipments"
            description="Adjust your filters or sync more NDR events from the connected Dellivery TMS sandbox."
            action={
              <button
                type="button"
                onClick={() => { setQ(''); setBrand(''); setReason(''); setLanguage(''); setStatus(''); setEmployee(''); setPage(1); }}
                className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50"
              >
                Clear Filters
              </button>
            }
          />
        ) : (
          <div className="bg-white border border-slate-200 rounded-md overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 text-left">
                  <tr>
                    <th className="px-3 py-2.5 font-medium whitespace-nowrap">AWB Number</th>
                    <th className="px-3 py-2.5 font-medium whitespace-nowrap">NDR ID</th>
                    <th className="px-3 py-2.5 font-medium whitespace-nowrap">Brand</th>
                    <th className="px-3 py-2.5 font-medium whitespace-nowrap">Customer</th>
                    <th className="px-3 py-2.5 font-medium whitespace-nowrap">Failure Reason</th>
                    <th className="px-3 py-2.5 font-medium whitespace-nowrap">Language</th>
                    <th className="px-3 py-2.5 font-medium whitespace-nowrap">Attempt Time</th>
                    <th className="px-3 py-2.5 font-medium whitespace-nowrap">Recovery Status</th>
                    <th className="px-3 py-2.5 font-medium whitespace-nowrap">Assignee</th>
                    <th className="px-3 py-2.5 font-medium whitespace-nowrap text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.items.map((ship) => (
                    <tr key={ship.awb} className="hover:bg-slate-50/80 transition-colors">
                      <td className="px-3 py-2.5 font-mono tabular-nums font-medium text-blue-700 whitespace-nowrap">
                        <Link to={`/shipments/${ship.awb}`} className="hover:underline">{ship.awb}</Link>
                      </td>
                      <td className="px-3 py-2.5 font-mono tabular-nums text-slate-600 whitespace-nowrap">{ship.ndrId}</td>
                      <td className="px-3 py-2.5 text-slate-800 whitespace-nowrap">{ship.brand}</td>
                      <td className="px-3 py-2.5 text-slate-700 whitespace-nowrap">
                        {ship.customerNameMasked} · <span className="font-mono text-slate-500">{ship.customerPhoneMasked}</span>
                      </td>
                      <td className="px-3 py-2.5 text-slate-700 whitespace-nowrap">{formatReason(ship.reasonCode)}</td>
                      <td className="px-3 py-2.5 text-slate-600 whitespace-nowrap">{formatLanguage(ship.preferredLanguage)}</td>
                      <td className="px-3 py-2.5 font-mono tabular-nums text-slate-500 whitespace-nowrap">{formatDateTime(ship.attemptedAt)}</td>
                      <td className="px-3 py-2.5 whitespace-nowrap"><StatusLabel status={ship.recoveryStatus} /></td>
                      <td className="px-3 py-2.5 text-slate-600 whitespace-nowrap">{ship.assignedEmployeeName || 'Unassigned'}</td>
                      <td className="px-3 py-2.5 text-right whitespace-nowrap space-x-2">
                        <Link to={`/shipments/${ship.awb}`} className="font-medium text-blue-700 hover:underline">
                          Inspect
                        </Link>
                        {ship.conversationId ? (
                          <Link to={`/conversations/${ship.conversationId}`} className="font-medium text-slate-700 hover:underline">
                            Chat
                          </Link>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="px-4 py-3 border-t border-slate-200 flex items-center justify-between text-xs text-slate-600">
              <span className="tabular-nums">Showing {data.items.length} of {data.total} shipments (page {data.page} / {data.totalPages})</span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="px-3 py-1 border border-slate-300 rounded-md bg-white hover:bg-slate-50 disabled:opacity-50"
                >
                  Previous
                </button>
                <button
                  type="button"
                  disabled={page >= data.totalPages}
                  onClick={() => setPage((p) => p + 1)}
                  className="px-3 py-1 border border-slate-300 rounded-md bg-white hover:bg-slate-50 disabled:opacity-50"
                >
                  Next
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Create Live Sandbox NDR Modal */}
      {createOpen ? (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4" role="dialog" aria-modal="true">
          <form onSubmit={handleCreateSandboxNdr} className="bg-white border border-slate-200 rounded-md w-full max-w-md p-6 space-y-4">
            <h2 className="text-base font-semibold text-slate-900">Create Sandbox Test NDR</h2>
            <p className="text-xs text-slate-500">Creates a real NDR record inside your connected TMS sandbox tenant (POST /v1/sandbox/ndr) and starts a multilingual rescue conversation.</p>

            <div>
              <label htmlFor="ndr-reason" className="block text-xs font-medium text-slate-700 mb-1">Failure Reason</label>
              <select id="ndr-reason" value={newReason} onChange={(e) => setNewReason(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md">
                <option value="CUSTOMER_NOT_REACHABLE">Customer Unreachable</option>
                <option value="ADDRESS_ISSUE">Incorrect / Incomplete Address</option>
                <option value="COD_NOT_READY">Not Ready for COD</option>
                <option value="DID_NOT_ORDER">Claims Never Ordered</option>
                <option value="CUSTOMER_REFUSED">Customer Refused Delivery</option>
              </select>
            </div>

            <div>
              <label htmlFor="ndr-lang" className="block text-xs font-medium text-slate-700 mb-1">Preferred Language</label>
              <select id="ndr-lang" value={newLang} onChange={(e) => setNewLang(e.target.value as 'en' | 'hi' | 'ta')} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md">
                <option value="en">English</option>
                <option value="hi">Hindi</option>
                <option value="ta">Tamil</option>
              </select>
            </div>

            <div>
              <label htmlFor="ndr-cust" className="block text-xs font-medium text-slate-700 mb-1">Customer Name</label>
              <input id="ndr-cust" type="text" required value={newName} onChange={(e) => setNewName(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md" />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setCreateOpen(false)} className="px-4 py-2 text-sm font-medium text-slate-700 border border-slate-300 rounded-md hover:bg-slate-50">
                Cancel
              </button>
              <button type="submit" disabled={creating} className="px-4 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-60 rounded-md">
                {creating ? 'Creating...' : 'Create NDR'}
              </button>
            </div>
          </form>
        </div>
      ) : null}

      {toast ? <Toast message={toast.msg} type={toast.type} onClose={() => setToast(null)} /> : null}
    </AppLayout>
  );
}
