import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Bell,
  CheckCircle,
  ExternalLink,
  Hand,
  Pause,
  Play,
  Search,
  Send,
} from 'lucide-react';
import { AppLayout } from '../components/Layout';
import { EmptyState, ErrorBanner, LoadingRows, StatusLabel, Toast } from '../components/ui';
import { apiFetch, formatDateTime, formatInr, formatLanguage, formatReason } from '../lib/api';
import type {
  ConversationMessage,
  ConversationRecord,
  ConversationStateData,
  InternalNote,
  ShipmentRecord,
  TimelineEntry,
  TmsOperation,
} from '../types';

interface ListResponse {
  items: ConversationRecord[];
  total: number;
  employees: Array<{ id: string; name: string; role: string }>;
}

interface DetailResponse {
  conversation: ConversationRecord;
  shipment: ShipmentRecord | null;
  messages: ConversationMessage[];
  stateData: ConversationStateData;
  operations: TmsOperation[];
  timeline: TimelineEntry[];
  notes: InternalNote[];
}

const QUICK_TEST_PROMPTS = [
  { label: 'Why failed?', text: "Why wasn't it delivered and who is messaging me?" },
  { label: 'Addr + Mon slot', text: 'Change address to 42 Indiranagar 100ft Rd, near CMH Metro, Bengaluru 560038 and deliver Monday evening' },
  { label: 'Switch: prepaid', text: 'Actually forget rescheduling, just send me a prepaid payment link instead' },
  { label: 'Sunday check', text: 'Tomorrow evening please' },
  { label: 'Hinglish', text: 'Parso shaam ko bhej dena bhai' },
  { label: 'Hindi prepaid', text: 'ऑनलाइन पेमेंट लिंक भेज दीजिए' },
  { label: 'Tamil slot', text: 'நாளை மறுநாள் காலை அனுப்புங்கள்' },
  { label: 'Yes confirm', text: 'Yes confirm' },
  { label: 'STOP', text: 'STOP' },
];

export function ConversationsPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [q, setQ] = useState('');
  const [stateFilter, setStateFilter] = useState('');
  const [langFilter, setLangFilter] = useState('');
  const [replyMode, setReplyMode] = useState<'human' | 'customer'>('customer');
  const [composerText, setComposerText] = useState('');
  const [noteText, setNoteText] = useState('');
  const [sending, setSending] = useState(false);
  const [optimisticMsg, setOptimisticMsg] = useState<{ id: string; text: string; createdAt: string; mode: 'human' | 'customer' } | null>(null);
  const [toast, setToast] = useState<{ msg: string; type: 'success' | 'error' } | null>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);

  const listParams = new URLSearchParams();
  if (q) listParams.set('q', q);
  if (stateFilter) listParams.set('state', stateFilter);
  if (langFilter) listParams.set('language', langFilter);

  const listQuery = useQuery<ListResponse>({
    queryKey: ['conversations', listParams.toString()],
    queryFn: () => apiFetch<ListResponse>(`/api/conversations?${listParams.toString()}`),
  });

  const activeId = id || listQuery.data?.items[0]?.id || '';

  const detailQuery = useQuery<DetailResponse>({
    queryKey: ['conversation', activeId],
    queryFn: () => apiFetch<DetailResponse>(`/api/conversations/${activeId}`),
    enabled: Boolean(activeId),
  });

  const invalidate = async () => {
    await queryClient.invalidateQueries({ queryKey: ['conversations'] });
    if (activeId) await queryClient.invalidateQueries({ queryKey: ['conversation', activeId] });
    await queryClient.invalidateQueries({ queryKey: ['dashboard'] });
  };

  const handleControl = async (action: 'takeover' | 'pause_ai' | 'resume_ai' | 'resolve' | 'send_reminder') => {
    if (!activeId) return;
    setSending(true);
    try {
      const res = await apiFetch<{ reminderResult?: { sent: boolean; escalated: boolean; reason?: string } }>(
        `/api/conversations/${activeId}/control`,
        { method: 'POST', body: JSON.stringify({ action }) }
      );
      if (action === 'send_reminder' && res.reminderResult) {
        if (res.reminderResult.sent) setToast({ msg: 'Sent single automated reminder (1/1).', type: 'success' });
        else if (res.reminderResult.escalated) setToast({ msg: 'No reply after reminder — escalated to human review.', type: 'success' });
        else setToast({ msg: res.reminderResult.reason || 'Reminder skipped.', type: 'error' });
      } else {
        setToast({ msg: `Conversation updated (${action.replace('_', ' ')}).`, type: 'success' });
      }
      await invalidate();
    } catch (err) {
      setToast({ msg: err instanceof Error ? err.message : 'Action failed.', type: 'error' });
    } finally {
      setSending(false);
    }
  };

  const handleAssign = async (employeeId: string) => {
    if (!activeId || !employeeId) return;
    try {
      await apiFetch(`/api/conversations/${activeId}/assign`, {
        method: 'POST',
        body: JSON.stringify({ employeeId }),
      });
      setToast({ msg: 'Employee assigned.', type: 'success' });
      await invalidate();
    } catch (err) {
      setToast({ msg: err instanceof Error ? err.message : 'Failed to assign employee.', type: 'error' });
    }
  };

  const handleSendMessage = async (e: FormEvent) => {
    e.preventDefault();
    await sendDirectText(composerText, replyMode);
  };

  const handleAddNote = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeId || !noteText.trim()) return;
    try {
      await apiFetch(`/api/conversations/${activeId}/notes`, {
        method: 'POST',
        body: JSON.stringify({ text: noteText.trim() }),
      });
      setNoteText('');
      await invalidate();
    } catch (err) {
      setToast({ msg: err instanceof Error ? err.message : 'Failed to save note.', type: 'error' });
    }
  };

  const detail = detailQuery.data;

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [detail?.messages.length, activeId, optimisticMsg?.id, sending]);

  const sendDirectText = async (textToSend: string, mode: 'human' | 'customer') => {
    const trimmed = textToSend.trim();
    if (!activeId || !trimmed || sending) return;
    setSending(true);
    setComposerText('');
    setOptimisticMsg({
      id: `opt-${Date.now()}`,
      text: trimmed,
      createdAt: new Date().toISOString(),
      mode,
    });
    try {
      const endpoint = mode === 'human'
        ? `/api/conversations/${activeId}/reply`
        : `/api/conversations/${activeId}/customer-message`;
      await apiFetch(endpoint, { method: 'POST', body: JSON.stringify({ text: trimmed }) });
      await invalidate();
    } catch (err) {
      setComposerText(trimmed);
      setToast({ msg: err instanceof Error ? err.message : 'Failed to send message.', type: 'error' });
    } finally {
      setOptimisticMsg(null);
      setSending(false);
    }
  };

  return (
    <AppLayout>
      <div className="space-y-4">
        {listQuery.error ? (
          <ErrorBanner message={listQuery.error instanceof Error ? listQuery.error.message : 'Failed to load conversations.'} onRetry={() => listQuery.refetch()} />
        ) : null}

        {/* Filter bar */}
        <div className="bg-white border border-slate-200 rounded-md p-3 flex flex-wrap items-center gap-2.5">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="w-4 h-4 text-slate-400 absolute left-2.5 top-2.5" aria-hidden="true" />
            <input
              type="search"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search by AWB, brand, or masked customer..."
              aria-label="Search conversations"
              className="w-full pl-8 pr-3 py-1.5 text-sm border border-slate-300 rounded-md bg-white"
            />
          </div>
          <select aria-label="Filter by state" value={stateFilter} onChange={(e) => setStateFilter(e.target.value)} className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white">
            <option value="">All States</option>
            <option value="Awaiting Customer">Awaiting Customer</option>
            <option value="Reminder Sent">Reminder Sent</option>
            <option value="Awaiting Confirmation">Awaiting Confirmation</option>
            <option value="Re-attempt Scheduled">Re-attempt Scheduled</option>
            <option value="Prepaid Link Sent">Prepaid Link Sent</option>
            <option value="RTO Confirmed">RTO Confirmed</option>
            <option value="Human Review Required">Human Review Required</option>
            <option value="Customer Opted Out">Customer Opted Out</option>
            <option value="Resolved">Resolved</option>
          </select>
          <select aria-label="Filter by language" value={langFilter} onChange={(e) => setLangFilter(e.target.value)} className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white">
            <option value="">All Languages</option>
            <option value="en">English</option>
            <option value="hinglish">Hinglish</option>
            <option value="hi">Hindi</option>
            <option value="ta">Tamil</option>
          </select>
        </div>

        {listQuery.isLoading ? (
          <LoadingRows rows={6} />
        ) : !listQuery.data || listQuery.data.items.length === 0 ? (
          <EmptyState
            title="No conversations yet"
            description="Sync NDR events from the TMS sandbox or open a shipment to initiate a multilingual rescue chat."
            action={
              <Link to="/shipments" className="px-4 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md">
                Go to NDR Shipments
              </Link>
            }
          />
        ) : (
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
            {/* Column 1: Conversation queue + Selected Shipment Summary */}
            <div className="xl:col-span-3 space-y-4">
              <div className="bg-white border border-slate-200 rounded-md overflow-hidden">
                <div className="px-3 py-2 border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600 flex justify-between">
                  <span>Active Queue</span>
                  <span className="font-mono tabular-nums">{listQuery.data.total}</span>
                </div>
                <div className="max-h-[340px] overflow-y-auto divide-y divide-slate-100">
                  {listQuery.data.items.map((c) => {
                    const selected = c.id === activeId;
                    return (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => navigate(`/conversations/${c.id}`)}
                        className={`w-full text-left px-3 py-2.5 transition-colors ${selected ? 'bg-blue-50' : 'hover:bg-slate-50'}`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-xs font-medium text-slate-900 truncate">{c.awb}</span>
                          <span className="text-[11px] text-slate-500">{formatLanguage(c.language)}</span>
                        </div>
                        <div className="text-xs text-slate-600 truncate mt-0.5">{c.brand} · {c.customerNameMasked}</div>
                        <div className="mt-1 flex items-center justify-between gap-2">
                          <StatusLabel status={c.state} />
                          <span className="text-[10px] font-mono text-slate-400">{formatDateTime(c.lastMessageAt)}</span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {detail?.shipment ? (
                <div className="bg-white border border-slate-200 rounded-md p-4 space-y-2.5 text-xs">
                  <div className="flex items-center justify-between">
                    <h2 className="font-semibold text-slate-900">Shipment Details</h2>
                    <Link to={`/shipments/${detail.shipment.awb}`} className="text-blue-700 hover:underline">Full view</Link>
                  </div>
                  <dl className="space-y-1.5">
                    <div className="flex justify-between"><dt className="text-slate-500">AWB</dt><dd className="font-mono text-slate-900">{detail.shipment.awb}</dd></div>
                    <div className="flex justify-between"><dt className="text-slate-500">Brand</dt><dd className="text-slate-900">{detail.shipment.brand}</dd></div>
                    <div className="flex justify-between"><dt className="text-slate-500">Reason</dt><dd className="text-slate-900 text-right">{formatReason(detail.shipment.reasonCode)}</dd></div>
                    <div className="flex justify-between"><dt className="text-slate-500">Payment</dt><dd className="font-mono">{detail.shipment.paymentMode} · {formatInr(detail.shipment.codAmount)}</dd></div>
                    <div className="flex justify-between"><dt className="text-slate-500">Customer</dt><dd>{detail.shipment.customerNameMasked}</dd></div>
                    <div className="flex justify-between"><dt className="text-slate-500">Phone</dt><dd className="font-mono">{detail.shipment.customerPhoneMasked}</dd></div>
                  </dl>
                  <div className="pt-2 border-t border-slate-100">
                    <a
                      href={`/chat/${detail.conversation.id}`}
                      className="inline-flex items-center gap-1.5 font-medium text-blue-700 hover:underline"
                    >
                      Open WhatsApp-style customer link <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                    </a>
                  </div>
                </div>
              ) : null}
            </div>

            {/* Column 2: Full Conversation History + Human Takeover & Test Composer */}
            <div className="xl:col-span-5 bg-white border border-slate-200 rounded-md flex flex-col lg:h-[calc(100vh-148px)] min-h-[580px] overflow-hidden">
              {detail ? (
                <>
                  <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="text-sm font-semibold text-slate-900">
                        {detail.conversation.customerNameMasked} <span className="font-normal text-slate-500">· {detail.conversation.awb}</span>
                      </div>
                      <div className="text-xs text-slate-500 mt-0.5 flex items-center gap-2">
                        <StatusLabel status={detail.conversation.state} />
                        <span>·</span>
                        <span>{detail.conversation.aiPaused ? 'AI Paused' : 'AI Active'}</span>
                        {detail.conversation.assignedEmployeeName ? (
                          <>
                            <span>·</span>
                            <span>Assigned: {detail.conversation.assignedEmployeeName}</span>
                          </>
                        ) : null}
                      </div>
                    </div>
                  </div>

                  {/* Takeover Toolbar */}
                  <div className="px-3 py-2 border-b border-slate-100 bg-slate-50 flex flex-col gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button type="button" disabled={sending} onClick={() => handleControl('takeover')} className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium bg-white border border-slate-300 rounded hover:bg-slate-50 whitespace-nowrap">
                        <Hand className="w-3 h-3" aria-hidden="true" /> Take over
                      </button>
                      {detail.conversation.aiPaused ? (
                        <button type="button" disabled={sending || detail.conversation.state === 'Customer Opted Out'} onClick={() => handleControl('resume_ai')} className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium bg-white border border-slate-300 rounded hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap">
                          <Play className="w-3 h-3" aria-hidden="true" /> Resume AI
                        </button>
                      ) : (
                        <button type="button" disabled={sending} onClick={() => handleControl('pause_ai')} className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium bg-white border border-slate-300 rounded hover:bg-slate-50 whitespace-nowrap">
                          <Pause className="w-3 h-3" aria-hidden="true" /> Pause AI
                        </button>
                      )}
                      <button type="button" disabled={sending} onClick={() => handleControl('send_reminder')} className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium bg-white border border-slate-300 rounded hover:bg-slate-50 whitespace-nowrap">
                        <Bell className="w-3 h-3" aria-hidden="true" /> Remind ({detail.conversation.reminderSentCount}/1)
                      </button>
                      <button type="button" disabled={sending} onClick={() => handleControl('resolve')} className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded hover:bg-emerald-100 whitespace-nowrap">
                        <CheckCircle className="w-3 h-3" aria-hidden="true" /> Resolve
                      </button>
                    </div>
                    <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-slate-200/70">
                      <label htmlFor="assign-owner-select" className="text-[11px] font-medium text-slate-600">
                        Assigned owner
                      </label>
                      <select
                        id="assign-owner-select"
                        aria-label="Assign employee"
                        value={detail.conversation.assignedEmployeeId || ''}
                        onChange={(e) => handleAssign(e.target.value)}
                        className="px-2 py-1 text-[11px] border border-slate-300 rounded bg-white min-w-[160px]"
                      >
                        <option value="">Unassigned</option>
                        {listQuery.data.employees.map((emp) => (
                          <option key={emp.id} value={emp.id}>{emp.name}</option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {/* Message bubbles */}
                  <div className="flex-1 min-h-0 p-4 space-y-3 overflow-y-auto bg-slate-50/40">
                    {detail.messages.map((m) => {
                      const isCust = m.sender === 'customer';
                      const isSys = m.sender === 'system';
                      if (isSys) {
                        return (
                          <div key={m.id} className="text-center text-xs text-slate-500 py-1">
                            {m.text}
                          </div>
                        );
                      }
                      return (
                        <div key={m.id} className={`flex flex-col ${isCust ? 'items-start' : 'items-end'}`}>
                          <div className="text-[10px] text-slate-400 mb-0.5 px-1">
                            {m.senderName || m.sender} · {formatDateTime(m.createdAt)}
                            {m.intent ? ` · ${m.intent}` : ''}
                          </div>
                          <div
                            className={`max-w-[85%] px-3.5 py-2 rounded-md text-sm whitespace-pre-wrap border leading-relaxed ${
                              isCust
                                ? 'bg-white border-slate-200 text-slate-900'
                                : m.sender === 'human'
                                  ? 'bg-slate-900 border-slate-900 text-white'
                                  : 'bg-blue-50 border-blue-200 text-slate-900'
                            }`}
                          >
                            {m.text}
                          </div>
                        </div>
                      );
                    })}
                    {optimisticMsg && !detail.messages.some((m) => m.text === optimisticMsg.text && m.createdAt >= optimisticMsg.createdAt) ? (
                      <div className={`flex flex-col ${optimisticMsg.mode === 'customer' ? 'items-start' : 'items-end'}`}>
                        <div className="text-[10px] text-slate-400 mb-0.5 px-1">
                          {optimisticMsg.mode === 'customer' ? detail.conversation.customerNameMasked : 'Human Agent'} · Sending...
                        </div>
                        <div
                          className={`max-w-[85%] px-3.5 py-2 rounded-md text-sm whitespace-pre-wrap border leading-relaxed opacity-90 ${
                            optimisticMsg.mode === 'customer'
                              ? 'bg-white border-slate-200 text-slate-900'
                              : 'bg-slate-900 border-slate-900 text-white'
                          }`}
                        >
                          {optimisticMsg.text}
                        </div>
                      </div>
                    ) : null}
                    {sending && (!optimisticMsg || optimisticMsg.mode === 'customer') ? (
                      <div className="flex flex-col items-end" aria-live="polite" aria-label="Assistant is typing">
                        <div className="text-[10px] text-slate-400 mb-0.5 px-1">Dellivery Rescue Assistant</div>
                        <div className="inline-flex items-center gap-2 px-3.5 py-2.5 rounded-md bg-blue-50 border border-blue-200 text-xs text-blue-800">
                          <span className="inline-flex items-center gap-1" aria-hidden="true">
                            <span className="w-1.5 h-1.5 rounded-full bg-blue-600 animate-bounce [animation-delay:-0.25s]" />
                            <span className="w-1.5 h-1.5 rounded-full bg-blue-600 animate-bounce [animation-delay:-0.12s]" />
                            <span className="w-1.5 h-1.5 rounded-full bg-blue-600 animate-bounce" />
                          </span>
                          <span>{optimisticMsg ? 'Assistant is typing...' : 'Updating...'}</span>
                        </div>
                      </div>
                    ) : null}
                    <div ref={messagesEndRef} />
                  </div>

                  {/* Composer */}
                  <form onSubmit={handleSendMessage} className="p-3 border-t border-slate-200 bg-white space-y-2 shrink-0">
                    {replyMode === 'customer' && detail.conversation.aiPaused ? (
                      <div className="flex items-center justify-between gap-2 bg-amber-50 border border-amber-200 text-amber-900 text-[11px] px-2.5 py-1.5 rounded">
                        <span>
                          {detail.conversation.state === 'Customer Opted Out'
                            ? 'Customer opted out — automated replies are disabled for compliance.'
                            : 'AI is paused on this chat. Resume AI to receive automated replies.'}
                        </span>
                        {detail.conversation.state !== 'Customer Opted Out' ? (
                          <button
                            type="button"
                            disabled={sending}
                            onClick={() => handleControl('resume_ai')}
                            className="shrink-0 font-medium underline hover:text-amber-950"
                          >
                            Resume AI
                          </button>
                        ) : null}
                      </div>
                    ) : null}

                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className="flex items-center gap-1 bg-slate-100 p-0.5 rounded-md w-fit text-xs">
                        <button
                          type="button"
                          onClick={() => setReplyMode('customer')}
                          className={`px-2.5 py-1 rounded font-medium ${replyMode === 'customer' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'}`}
                        >
                          Test Customer (AI)
                        </button>
                        <button
                          type="button"
                          onClick={() => setReplyMode('human')}
                          className={`px-2.5 py-1 rounded font-medium ${replyMode === 'human' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'}`}
                        >
                          Human Reply
                        </button>
                      </div>
                      <span className="text-[10px] text-slate-400">
                        {replyMode === 'human' ? 'Pauses AI on send' : 'Triggers multilingual AI'}
                      </span>
                    </div>

                    {replyMode === 'customer' && !detail.conversation.aiPaused ? (
                      <div className="flex flex-wrap gap-1">
                        {QUICK_TEST_PROMPTS.map((p) => (
                          <button
                            key={p.label}
                            type="button"
                            disabled={sending}
                            onClick={() => sendDirectText(p.text, 'customer')}
                            className="px-2 py-0.5 text-[10px] font-medium text-slate-600 bg-slate-50 border border-slate-200 rounded hover:bg-blue-50 hover:text-blue-800 hover:border-blue-200 disabled:opacity-50"
                          >
                            {p.label}
                          </button>
                        ))}
                      </div>
                    ) : null}

                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={composerText}
                        onChange={(e) => setComposerText(e.target.value)}
                        placeholder={
                          replyMode === 'human'
                            ? 'Write manual agent reply (pauses AI)...'
                            : 'Type customer reply (EN / Hinglish / HI / TA)...'
                        }
                        aria-label="Message input"
                        className="flex-1 px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:border-blue-700"
                      />
                      <button
                        type="submit"
                        disabled={sending || !composerText.trim()}
                        className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-md shrink-0"
                      >
                        <Send className="w-4 h-4" aria-hidden="true" />
                        <span>Send</span>
                      </button>
                    </div>
                  </form>
                </>
              ) : (
                <div className="p-8 text-center text-sm text-slate-500">Select a conversation to view details.</div>
              )}
            </div>

            {/* Column 3: Structured Recovery State, TMS Status, Timeline, Internal Notes */}
            <div className="xl:col-span-4 space-y-4">
              {detail ? (
                <>
                  <div className="bg-white border border-slate-200 rounded-md p-4 space-y-2.5 text-xs">
                    <h2 className="font-semibold text-slate-900">Structured Recovery State</h2>
                    <dl className="space-y-1.5">
                      <div className="flex justify-between"><dt className="text-slate-500">Current Node</dt><dd className="font-mono text-slate-900">{detail.stateData.currentNode}</dd></div>
                      <div className="flex justify-between"><dt className="text-slate-500">Flow Journey</dt><dd className="font-mono text-slate-900">{detail.stateData.flowType}</dd></div>
                      <div className="flex justify-between"><dt className="text-slate-500">Detected Intent</dt><dd className="font-mono text-slate-900">{detail.stateData.intent}</dd></div>
                      <div className="flex justify-between"><dt className="text-slate-500">Language</dt><dd className="text-slate-900">{formatLanguage(detail.stateData.language)}</dd></div>
                    </dl>

                    {Object.values(detail.stateData.extracted).some(Boolean) ? (
                      <div className="pt-2 border-t border-slate-100">
                        <div className="text-[11px] font-medium text-slate-500 mb-1">Extracted Fields</div>
                        <pre className="text-[11px] font-mono bg-slate-50 p-2 rounded border border-slate-100 overflow-x-auto">
                          {JSON.stringify(detail.stateData.extracted, null, 2)}
                        </pre>
                      </div>
                    ) : null}

                    {detail.stateData.pendingConfirmation ? (
                      <div className="pt-2 border-t border-slate-100 text-amber-800">
                        Awaiting confirmation: {detail.stateData.pendingConfirmation.summary}
                      </div>
                    ) : null}
                  </div>

                  <div className="bg-white border border-slate-200 rounded-md p-4 space-y-2 text-xs">
                    <h2 className="font-semibold text-slate-900">TMS Operations ({detail.operations.length})</h2>
                    {detail.operations.length === 0 ? (
                      <p className="text-slate-500">No TMS write-back executed yet.</p>
                    ) : (
                      <div className="space-y-2">
                        {detail.operations.map((op) => (
                          <div key={op.id} className="border-b border-slate-100 pb-2 last:border-0 last:pb-0">
                            <div className="flex justify-between">
                              <span className="font-mono font-medium text-slate-900">{op.operationType}</span>
                              <StatusLabel status={op.status} />
                            </div>
                            <div className="text-[11px] font-mono text-slate-400 truncate">Key: {op.idempotencyKey}</div>
                            {op.lastError ? (
                              <div className="text-[11px] text-amber-700 mt-0.5">{op.lastError}</div>
                            ) : null}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="bg-white border border-slate-200 rounded-md p-4 space-y-3 text-xs">
                    <h2 className="font-semibold text-slate-900">Internal Notes</h2>
                    <form onSubmit={handleAddNote} className="flex gap-2">
                      <input
                        type="text"
                        value={noteText}
                        onChange={(e) => setNoteText(e.target.value)}
                        placeholder="Add internal operations note..."
                        aria-label="Internal note"
                        className="flex-1 px-2.5 py-1.5 border border-slate-300 rounded-md"
                      />
                      <button type="submit" disabled={!noteText.trim()} className="px-3 py-1.5 font-medium bg-slate-900 text-white rounded-md disabled:opacity-50">
                        Save
                      </button>
                    </form>
                    <div className="space-y-2 max-h-36 overflow-y-auto">
                      {detail.notes.length === 0 ? (
                        <p className="text-slate-400">No internal notes recorded.</p>
                      ) : detail.notes.map((n) => (
                        <div key={n.id} className="bg-slate-50 p-2 rounded border border-slate-100">
                          <div className="text-[10px] text-slate-500">{n.authorName} · {formatDateTime(n.createdAt)}</div>
                          <div className="text-slate-800 mt-0.5">{n.text}</div>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="bg-white border border-slate-200 rounded-md p-4 space-y-2 text-xs">
                    <h2 className="font-semibold text-slate-900">Timeline</h2>
                    <div className="space-y-2 max-h-48 overflow-y-auto">
                      {detail.timeline.map((t) => (
                        <div key={t.id} className="border-b border-slate-100 pb-1.5 last:border-0">
                          <div className="font-medium text-slate-800">{t.event.replace(/_/g, ' ')}</div>
                          <div className="text-slate-500">{t.detail}</div>
                          <div className="text-[10px] font-mono text-slate-400">{formatDateTime(t.at)} · {t.source}</div>
                        </div>
                      ))}
                    </div>
                  </div>
                </>
              ) : null}
            </div>
          </div>
        )}
      </div>

      {toast ? <Toast message={toast.msg} type={toast.type} onClose={() => setToast(null)} /> : null}
    </AppLayout>
  );
}
