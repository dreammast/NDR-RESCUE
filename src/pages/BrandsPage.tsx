import { useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AppLayout } from '../components/Layout';
import { EmptyState, ErrorBanner, LoadingRows, Toast } from '../components/ui';
import { apiFetch } from '../lib/api';
import type { BrandConfigRecord, SupportedLanguage } from '../types';

const ALL_LANGS: Array<{ id: SupportedLanguage; label: string }> = [
  { id: 'en', label: 'English' },
  { id: 'hinglish', label: 'Hinglish' },
  { id: 'hi', label: 'Hindi' },
  { id: 'ta', label: 'Tamil' },
];

const ALL_ACTIONS: Array<{ id: 'reattempt' | 'address' | 'payment_mode' | 'rto'; label: string }> = [
  { id: 'reattempt', label: 'Re-attempt Scheduling' },
  { id: 'address', label: 'Address Update' },
  { id: 'payment_mode', label: 'COD to Prepaid Switch' },
  { id: 'rto', label: 'RTO Confirmation' },
];

export function BrandsPage() {
  const queryClient = useQueryClient();
  const [selectedId, setSelectedId] = useState<string>('');
  const [draft, setDraft] = useState<BrandConfigRecord | null>(null);
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState<{ msg: string; type: 'success' | 'error' } | null>(null);

  const { data, isLoading, error, refetch } = useQuery<{ brands: BrandConfigRecord[] }>({
    queryKey: ['brands'],
    queryFn: () => apiFetch<{ brands: BrandConfigRecord[] }>('/api/brands'),
  });

  const active = draft || data?.brands.find((b) => b.brandId === selectedId) || data?.brands[0] || null;

  const selectBrand = (b: BrandConfigRecord) => {
    setSelectedId(b.brandId);
    setDraft(structuredClone(b));
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    if (!active) return;
    setSaving(true);
    try {
      await apiFetch(`/api/brands/${active.brandId}`, {
        method: 'PUT',
        body: JSON.stringify({
          tone: active.tone,
          supportedLanguages: active.supportedLanguages,
          allowedActions: active.allowedActions,
          reminderWindowMinutes: Number(active.reminderWindowMinutes),
          autoEscalateAfterReminderMinutes: Number(active.autoEscalateAfterReminderMinutes),
          escalationThresholdAttempts: Number(active.escalationThresholdAttempts),
          templates: active.templates,
        }),
      });
      setToast({ msg: `Saved configuration for ${active.brandName}.`, type: 'success' });
      setDraft(null);
      await queryClient.invalidateQueries({ queryKey: ['brands'] });
    } catch (err) {
      setToast({ msg: err instanceof Error ? err.message : 'Failed to save brand configuration.', type: 'error' });
    } finally {
      setSaving(false);
    }
  };

  const updateField = <K extends keyof BrandConfigRecord>(k: K, v: BrandConfigRecord[K]) => {
    if (!active) return;
    setDraft({ ...active, [k]: v });
  };

  return (
    <AppLayout>
      <div className="space-y-4">
        <p className="text-xs text-slate-600 bg-white border border-slate-200 rounded-md px-4 py-2.5">
          Brand policies customize outreach tone, languages, allowed recovery actions, and reminder windows. Global safety rules, STOP opt-out compliance, Sunday restrictions, and TMS verification checks cannot be overridden.
        </p>

        {error ? <ErrorBanner message={error instanceof Error ? error.message : 'Failed to load brand settings.'} onRetry={() => refetch()} /> : null}

        {isLoading ? (
          <LoadingRows rows={5} />
        ) : !data || data.brands.length === 0 ? (
          <EmptyState
            title="No brands synced yet"
            description="Brands are automatically registered once NDR events are synced from your TMS sandbox tenant."
          />
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-4 gap-4 items-start">
            <div className="bg-white border border-slate-200 rounded-md overflow-hidden">
              <div className="px-3 py-2 border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
                Brands ({data.brands.length})
              </div>
              <div className="divide-y divide-slate-100">
                {data.brands.map((b) => (
                  <button
                    key={b.brandId}
                    type="button"
                    onClick={() => selectBrand(b)}
                    className={`w-full text-left px-3 py-2.5 text-sm ${active?.brandId === b.brandId ? 'bg-blue-50 text-blue-800 font-medium' : 'text-slate-700 hover:bg-slate-50'}`}
                  >
                    {b.brandName}
                  </button>
                ))}
              </div>
            </div>

            {active ? (
              <form onSubmit={handleSave} className="lg:col-span-3 bg-white border border-slate-200 rounded-md p-5 space-y-5">
                <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                  <div>
                    <h2 className="text-base font-semibold text-slate-900">{active.brandName}</h2>
                    <div className="text-xs text-slate-500">Recovery & messaging policy</div>
                  </div>
                  <button
                    type="submit"
                    disabled={saving}
                    className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-60 rounded-md"
                  >
                    {saving ? 'Saving...' : 'Save Configuration'}
                  </button>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                  <div>
                    <label htmlFor="brand-tone" className="block font-medium text-slate-700 mb-1">Conversation Tone</label>
                    <select id="brand-tone" value={active.tone} onChange={(e) => updateField('tone', e.target.value as BrandConfigRecord['tone'])} className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm">
                      <option value="empathetic">Empathetic</option>
                      <option value="concise">Concise</option>
                      <option value="formal">Formal</option>
                      <option value="friendly">Friendly</option>
                    </select>
                  </div>

                  <div>
                    <label htmlFor="brand-threshold" className="block font-medium text-slate-700 mb-1">Escalation Threshold (Attempts)</label>
                    <input
                      id="brand-threshold"
                      type="number"
                      min={1}
                      max={5}
                      value={active.escalationThresholdAttempts}
                      onChange={(e) => updateField('escalationThresholdAttempts', Number(e.target.value))}
                      className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm font-mono"
                    />
                  </div>

                  <div>
                    <label htmlFor="brand-rem-win" className="block font-medium text-slate-700 mb-1">Reminder Response Window (Minutes)</label>
                    <input
                      id="brand-rem-win"
                      type="number"
                      min={15}
                      max={1440}
                      value={active.reminderWindowMinutes}
                      onChange={(e) => updateField('reminderWindowMinutes', Number(e.target.value))}
                      className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm font-mono"
                    />
                  </div>

                  <div>
                    <label htmlFor="brand-esc-win" className="block font-medium text-slate-700 mb-1">Escalate After Reminder (Minutes)</label>
                    <input
                      id="brand-esc-win"
                      type="number"
                      min={15}
                      max={1440}
                      value={active.autoEscalateAfterReminderMinutes}
                      onChange={(e) => updateField('autoEscalateAfterReminderMinutes', Number(e.target.value))}
                      className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm font-mono"
                    />
                  </div>
                </div>

                <div className="space-y-2 text-xs">
                  <div className="font-medium text-slate-700">Supported Languages</div>
                  <div className="flex flex-wrap gap-3">
                    {ALL_LANGS.map((l) => {
                      const checked = active.supportedLanguages.includes(l.id);
                      return (
                        <label key={l.id} className="inline-flex items-center gap-2 text-slate-700">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) => {
                              const next = e.target.checked
                                ? [...active.supportedLanguages, l.id]
                                : active.supportedLanguages.filter((x) => x !== l.id);
                              if (next.length > 0) updateField('supportedLanguages', next);
                            }}
                          />
                          <span>{l.label}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>

                <div className="space-y-2 text-xs">
                  <div className="font-medium text-slate-700">Allowed Automated Recovery Actions</div>
                  <div className="flex flex-wrap gap-3">
                    {ALL_ACTIONS.map((a) => {
                      const checked = active.allowedActions.includes(a.id);
                      return (
                        <label key={a.id} className="inline-flex items-center gap-2 text-slate-700">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) => {
                              const next = e.target.checked
                                ? [...active.allowedActions, a.id]
                                : active.allowedActions.filter((x) => x !== a.id);
                              if (next.length > 0) updateField('allowedActions', next);
                            }}
                          />
                          <span>{a.label}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>

                <div className="space-y-3 text-xs pt-2 border-t border-slate-100">
                  <div className="font-medium text-slate-700">Optional Intro Message Templates (supports {'{{name}}, {{brand}}, {{awb}}, {{amount}}'})</div>
                  <textarea
                    rows={2}
                    placeholder="Customer unreachable intro template (leave empty for default multilingual template)"
                    value={active.templates.unreachable || ''}
                    onChange={(e) => updateField('templates', { ...active.templates, unreachable: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-300 rounded-md text-xs"
                  />
                  <textarea
                    rows={2}
                    placeholder="Address issue intro template"
                    value={active.templates.address || ''}
                    onChange={(e) => updateField('templates', { ...active.templates, address: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-300 rounded-md text-xs"
                  />
                </div>
              </form>
            ) : null}
          </div>
        )}
      </div>
      {toast ? <Toast message={toast.msg} type={toast.type} onClose={() => setToast(null)} /> : null}
    </AppLayout>
  );
}
