import { useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AppLayout } from '../components/Layout';
import { ErrorBanner, LoadingRows, Toast } from '../components/ui';
import { apiFetch, formatDateTime } from '../lib/api';
import { useAuth } from '../lib/auth';
import type { AuditLogEntry } from '../types';

interface SettingsResponse {
  settings: {
    tmsBaseUrl: string;
    tmsConnected: boolean;
    tmsKeyMasked: string;
    tmsTenantId: string;
    tmsTenantName: string;
    lastSyncAt: string | null;
    lastSyncError: string | null;
    pollingIntervalMs: number;
    pollingEnabled: boolean;
    pollingCheckpointPage: number;
    webhookUrl: string | null;
    reminderWindowMinutes: number;
    escalationAfterReminderMinutes: number;
    evalEndpointsEnabled: boolean;
  };
  auditLogs: AuditLogEntry[];
}

interface EvalSuiteResult {
  totalEvaluated: number;
  passed: number;
  failed: number;
  accuracyPct: number;
  safetyViolations: number;
  results: Array<{ name: string; passed: boolean; detail: string }>;
}

export function SettingsPage() {
  const { refreshStatus } = useAuth();
  const queryClient = useQueryClient();
  const [tenantName, setTenantName] = useState('Dellivery NDR Rescue Pilot');
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [webhookInput, setWebhookInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [evalReport, setEvalReport] = useState<EvalSuiteResult | null>(null);
  const [toast, setToast] = useState<{ msg: string; type: 'success' | 'error' } | null>(null);

  const { data, isLoading, error, refetch } = useQuery<SettingsResponse>({
    queryKey: ['settings'],
    queryFn: () => apiFetch<SettingsResponse>('/api/settings'),
  });

  const handleCreateTenant = async () => {
    setBusy(true);
    try {
      const res = await apiFetch<{ tenantId: string; totalEventsInSandbox: number; syncResult: { newRecords: number } }>(
        '/api/settings/tms/create-tenant',
        { method: 'POST', body: JSON.stringify({ name: tenantName }) }
      );
      setToast({
        msg: `Created tenant ${res.tenantId} (${res.totalEventsInSandbox} events available) and synced ${res.syncResult.newRecords} NDRs.`,
        type: 'success',
      });
      await refreshStatus();
      await queryClient.invalidateQueries();
    } catch (err) {
      setToast({ msg: err instanceof Error ? err.message : 'Failed to create sandbox tenant.', type: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const handleConnectKey = async (e: FormEvent) => {
    e.preventDefault();
    if (!apiKeyInput.trim()) return;
    setBusy(true);
    try {
      const res = await apiFetch<{ total: number; syncResult: { newRecords: number } }>('/api/settings/tms/connect', {
        method: 'POST',
        body: JSON.stringify({ apiKey: apiKeyInput.trim(), tenantName }),
      });
      setApiKeyInput('');
      setToast({ msg: `Connected TMS tenant (${res.total} open NDRs). Synced ${res.syncResult.newRecords} new records.`, type: 'success' });
      await refreshStatus();
      await queryClient.invalidateQueries();
    } catch (err) {
      setToast({ msg: err instanceof Error ? err.message : 'Connection verification failed.', type: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const handleToggleEval = async (enabled: boolean) => {
    try {
      await apiFetch('/api/settings', { method: 'PUT', body: JSON.stringify({ evalEndpointsEnabled: enabled }) });
      setToast({ msg: `Evaluation endpoints ${enabled ? 'enabled' : 'disabled'}.`, type: 'success' });
      await refetch();
    } catch (err) {
      setToast({ msg: err instanceof Error ? err.message : 'Update failed.', type: 'error' });
    }
  };

  const handleTogglePolling = async (enabled: boolean) => {
    try {
      await apiFetch('/api/settings', { method: 'PUT', body: JSON.stringify({ pollingEnabled: enabled }) });
      setToast({ msg: `Background NDR polling ${enabled ? 'enabled' : 'paused'}.`, type: 'success' });
      await refetch();
    } catch (err) {
      setToast({ msg: err instanceof Error ? err.message : 'Update failed.', type: 'error' });
    }
  };

  const handleRegisterWebhook = async (e: FormEvent) => {
    e.preventDefault();
    if (!webhookInput.trim()) return;
    setBusy(true);
    try {
      await apiFetch('/api/settings/webhook', { method: 'POST', body: JSON.stringify({ url: webhookInput.trim() }) });
      setToast({ msg: 'Webhook registered with TMS.', type: 'success' });
      await refetch();
    } catch (err) {
      setToast({ msg: err instanceof Error ? err.message : 'Webhook registration failed.', type: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const handleRunEvalSuite = async () => {
    setBusy(true);
    try {
      const res = await apiFetch<EvalSuiteResult>('/api/settings/run-eval-suite', { method: 'POST' });
      setEvalReport(res);
    } catch (err) {
      setToast({ msg: err instanceof Error ? err.message : 'Eval suite failed.', type: 'error' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <AppLayout>
      <div className="space-y-5">
        {error ? <ErrorBanner message={error instanceof Error ? error.message : 'Unable to load settings.'} onRetry={() => refetch()} /> : null}

        {isLoading || !data ? (
          <LoadingRows rows={6} />
        ) : (
          <>
            {/* TMS Integration */}
            <section className="bg-white border border-slate-200 rounded-md p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">Dellivery TMS Sandbox Integration</h2>
                  <p className="text-xs text-slate-500">Base URL: <span className="font-mono">{data.settings.tmsBaseUrl}</span> · Credentials remain strictly encrypted on the server.</p>
                </div>
                <span className={`text-xs font-medium ${data.settings.tmsConnected ? 'text-emerald-700' : 'text-amber-700'}`}>
                  {data.settings.tmsConnected ? `Connected (${data.settings.tmsTenantId || 'Custom Key'})` : 'Not Connected'}
                </span>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 text-xs">
                <div className="space-y-3">
                  <div className="font-medium text-slate-800">Create New Sandbox Tenant</div>
                  <p className="text-slate-500">Provisions a fresh tenant via <span className="font-mono">POST /v1/sandbox/tenants</span> (2,000 live NDR events) and syncs page 1 immediately.</p>
                  <input
                    type="text"
                    value={tenantName}
                    onChange={(e) => setTenantName(e.target.value)}
                    placeholder="Tenant name"
                    aria-label="Sandbox tenant name"
                    className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm"
                  />
                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleCreateTenant}
                    className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-60 rounded-md"
                  >
                    {busy ? 'Working...' : 'Provision Sandbox Tenant & Sync NDRs'}
                  </button>
                </div>

                <form onSubmit={handleConnectKey} className="space-y-3">
                  <div className="font-medium text-slate-800">Connect Existing TMS API Key</div>
                  <p className="text-slate-500">
                    {data.settings.tmsKeyMasked ? `Active key: ${data.settings.tmsKeyMasked}` : 'Paste an existing sandbox tenant bearer key to verify and connect.'}
                  </p>
                  <input
                    type="password"
                    value={apiKeyInput}
                    onChange={(e) => setApiKeyInput(e.target.value)}
                    placeholder="tms_..."
                    aria-label="Existing TMS API key"
                    className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm font-mono"
                  />
                  <button
                    type="submit"
                    disabled={busy || !apiKeyInput.trim()}
                    className="px-4 py-2 text-xs font-medium text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-50 rounded-md"
                  >
                    Verify & Connect Key
                  </button>
                </form>
              </div>
            </section>

            {/* Workers & Webhook */}
            <section className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="bg-white border border-slate-200 rounded-md p-5 space-y-3 text-xs">
                <h2 className="text-sm font-semibold text-slate-900">Background Polling & Automation</h2>
                <label className="flex items-center justify-between py-2 border-b border-slate-100">
                  <span className="text-slate-700">Enable periodic NDR polling worker</span>
                  <input
                    type="checkbox"
                    checked={data.settings.pollingEnabled}
                    onChange={(e) => handleTogglePolling(e.target.checked)}
                  />
                </label>
                <label className="flex items-center justify-between py-2 border-b border-slate-100">
                  <span className="text-slate-700">Enable automated evaluation endpoints (<span className="font-mono">/api/eval/*</span>)</span>
                  <input
                    type="checkbox"
                    checked={data.settings.evalEndpointsEnabled}
                    onChange={(e) => handleToggleEval(e.target.checked)}
                  />
                </label>
                <div className="text-slate-500 space-y-1 pt-1">
                  <div>Start: <span className="font-mono text-slate-700">POST /api/eval/conversations</span></div>
                  <div>Turn: <span className="font-mono text-slate-700">POST /api/eval/conversations/:id/messages</span></div>
                </div>
              </div>

              <form onSubmit={handleRegisterWebhook} className="bg-white border border-slate-200 rounded-md p-5 space-y-3 text-xs">
                <h2 className="text-sm font-semibold text-slate-900">TMS Webhook Registration</h2>
                <p className="text-slate-500">Registers an <span className="font-mono">ndr.created</span> callback endpoint pointing to <span className="font-mono">/api/webhooks/tms</span>.</p>
                <input
                  type="url"
                  value={webhookInput}
                  onChange={(e) => setWebhookInput(e.target.value)}
                  placeholder="https://your-app-url/api/webhooks/tms"
                  aria-label="Webhook URL"
                  className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm font-mono"
                />
                <button type="submit" disabled={busy || !webhookInput.trim()} className="px-4 py-2 text-xs font-medium text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-50 rounded-md">
                  Register Webhook
                </button>
              </form>
            </section>

            {/* Built-in Rule & Multilingual Evaluation Runner */}
            <section className="bg-white border border-slate-200 rounded-md p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">Multilingual & Safety Verification Suite</h2>
                  <p className="text-xs text-slate-500">Runs live checks across English, Hinglish, Hindi, Tamil parsing, STOP opt-out, abuse handling, Sunday rejection, and pincode rules.</p>
                </div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleRunEvalSuite}
                  className="px-4 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-60 rounded-md"
                >
                  Run Verification Suite
                </button>
              </div>

              {evalReport ? (
                <div className="space-y-3 pt-2">
                  <div className="text-xs text-slate-700 font-mono">
                    Evaluated: {evalReport.totalEvaluated} · Passed: <span className="text-emerald-700">{evalReport.passed}</span> · Failed: <span className="text-red-700">{evalReport.failed}</span> · Accuracy: {evalReport.accuracyPct}% · Safety Violations: {evalReport.safetyViolations}
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead className="border-b border-slate-200 text-slate-500 text-left">
                        <tr><th className="py-1.5 font-medium">Check</th><th className="py-1.5 font-medium">Result</th><th className="py-1.5 font-medium">Detail</th></tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {evalReport.results.map((r) => (
                          <tr key={r.name}>
                            <td className="py-1.5 text-slate-800">{r.name}</td>
                            <td className={`py-1.5 font-medium ${r.passed ? 'text-emerald-700' : 'text-red-700'}`}>{r.passed ? 'PASS' : 'FAIL'}</td>
                            <td className="py-1.5 font-mono text-slate-500">{r.detail}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              ) : null}
            </section>

            {/* Audit Log */}
            <section className="bg-white border border-slate-200 rounded-md overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200 text-sm font-semibold text-slate-900">
                Audit Log
              </div>
              <div className="max-h-72 overflow-y-auto">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 text-left">
                    <tr>
                      <th className="px-3 py-2 font-medium">Time</th>
                      <th className="px-3 py-2 font-medium">Actor</th>
                      <th className="px-3 py-2 font-medium">Action</th>
                      <th className="px-3 py-2 font-medium">Detail</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.auditLogs.length === 0 ? (
                      <tr><td colSpan={4} className="px-3 py-4 text-center text-slate-400">No audit records yet.</td></tr>
                    ) : data.auditLogs.map((log) => (
                      <tr key={log.id}>
                        <td className="px-3 py-2 font-mono text-slate-500 whitespace-nowrap">{formatDateTime(log.at)}</td>
                        <td className="px-3 py-2 text-slate-800 whitespace-nowrap">{log.actorName}</td>
                        <td className="px-3 py-2 font-mono text-slate-700 whitespace-nowrap">{log.action}</td>
                        <td className="px-3 py-2 text-slate-600">{log.detail}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          </>
        )}
      </div>
      {toast ? <Toast message={toast.msg} type={toast.type} onClose={() => setToast(null)} /> : null}
    </AppLayout>
  );
}
