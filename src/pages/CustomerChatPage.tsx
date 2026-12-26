import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import { CheckCheck, ExternalLink, Send } from 'lucide-react';
import { apiFetch, formatDateTime } from '../lib/api';
import type { SupportedLanguage } from '../types';

interface ChatPayload {
  conversation: {
    id: string;
    awb: string;
    brand: string;
    customerNameMasked: string;
    language: SupportedLanguage;
    reasonCode: string;
    reasonLabel: string;
    state: string;
    aiPaused: boolean;
    humanTakeover: boolean;
    paymentLink: string | null;
    codAmount: number;
    paymentMode: string;
    nextAttempt: { date: string; slot: string } | null;
  };
  messages: Array<{
    id: string;
    sender: 'customer' | 'ai' | 'human' | 'system';
    senderName: string;
    text: string;
    createdAt: string;
  }>;
}

export function CustomerChatPage() {
  const { id = '' } = useParams();
  const [data, setData] = useState<ChatPayload | null>(null);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [optimisticMsg, setOptimisticMsg] = useState<{ id: string; text: string; createdAt: string } | null>(null);
  const [error, setError] = useState('');
  const endRef = useRef<HTMLDivElement>(null);

  const loadChat = async () => {
    try {
      const resp = await apiFetch<ChatPayload>(`/api/public/chat/${encodeURIComponent(id)}`);
      setData(resp);
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to open chat.');
    }
  };

  useEffect(() => {
    if (id) loadChat();
    const t = setInterval(() => {
      if (id) loadChat();
    }, 8000);
    return () => clearInterval(t);
  }, [id]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [data?.messages.length, optimisticMsg?.id, sending]);

  const handleSend = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = text.trim();
    if (!trimmed || sending) return;
    setSending(true);
    setError('');
    setText('');
    setOptimisticMsg({
      id: `opt-${Date.now()}`,
      text: trimmed,
      createdAt: new Date().toISOString(),
    });
    try {
      await apiFetch(`/api/public/chat/${encodeURIComponent(id)}/messages`, {
        method: 'POST',
        body: JSON.stringify({ text: trimmed }),
      });
      await loadChat();
    } catch (err) {
      setText(trimmed);
      setError(err instanceof Error ? err.message : 'Message failed to send.');
    } finally {
      setOptimisticMsg(null);
      setSending(false);
    }
  };

  const handleLanguage = async (lang: SupportedLanguage) => {
    try {
      await apiFetch(`/api/public/chat/${encodeURIComponent(id)}/language`, {
        method: 'PATCH',
        body: JSON.stringify({ language: lang }),
      });
      await loadChat();
    } catch {
      // ignore
    }
  };

  return (
    <div className="min-h-screen bg-slate-100 flex flex-col items-center justify-center sm:p-4">
      <div className="w-full sm:max-w-md bg-white sm:border sm:border-slate-200 sm:rounded-md flex flex-col h-screen sm:h-[760px] overflow-hidden">
        {/* WhatsApp-style header */}
        <header className="bg-slate-900 text-white px-4 py-3 shrink-0">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-sm font-semibold truncate">{data?.conversation.brand || 'Dellivery'} Delivery Support</div>
              <div className="text-[11px] text-slate-300 font-mono truncate">
                {data?.conversation.awb || 'Loading...'} · {data?.conversation.reasonLabel || ''}
              </div>
            </div>
            <select
              aria-label="Select chat language"
              value={data?.conversation.language || 'en'}
              onChange={(e) => handleLanguage(e.target.value as SupportedLanguage)}
              className="text-xs bg-slate-800 text-white border border-slate-700 rounded px-2 py-1 shrink-0"
            >
              <option value="en">English</option>
              <option value="hinglish">Hinglish</option>
              <option value="hi">हिंदी</option>
              <option value="ta">தமிழ்</option>
            </select>
          </div>
          {data ? (
            <div className="mt-1.5 flex items-center justify-between text-[11px] text-slate-300">
              <span>Status: <span className="text-white font-medium">{data.conversation.state}</span></span>
              <Link to="/" className="text-slate-300 hover:text-white underline">Ops Dashboard</Link>
            </div>
          ) : null}
        </header>

        {/* Messages area */}
        <div className="flex-1 overflow-y-auto p-4 space-y-3 bg-[#efeae2]/50">
          {error ? (
            <div className="bg-red-50 border border-red-200 text-red-800 text-xs px-3 py-2 rounded">
              {error}
            </div>
          ) : null}

          {!data ? (
            <div className="text-center text-xs text-slate-500 py-8">Loading conversation...</div>
          ) : (
            <>
              {data.messages.map((m) => {
                const isMe = m.sender === 'customer';
                if (m.sender === 'system') {
                  return (
                    <div key={m.id} className="text-center">
                      <span className="inline-block bg-slate-200/80 text-slate-700 text-[11px] px-3 py-1 rounded">
                        {m.text}
                      </span>
                    </div>
                  );
                }
                return (
                  <div key={m.id} className={`flex ${isMe ? 'justify-end' : 'justify-start'}`}>
                    <div
                      className={`max-w-[85%] px-3.5 py-2 rounded-lg text-sm whitespace-pre-wrap border ${
                        isMe
                          ? 'bg-emerald-50 border-emerald-200 text-slate-900'
                          : 'bg-white border-slate-200 text-slate-900'
                      }`}
                    >
                      <div className="text-[10px] font-medium text-slate-500 mb-0.5">{m.senderName}</div>
                      <div>{m.text}</div>
                      <div className="mt-1 flex items-center justify-end gap-1 text-[10px] text-slate-400 font-mono">
                        <span>{formatDateTime(m.createdAt)}</span>
                        {isMe ? <CheckCheck className="w-3 h-3 text-blue-600" aria-hidden="true" /> : null}
                      </div>
                    </div>
                  </div>
                );
              })}

              {data.conversation.paymentLink ? (
                <div className="bg-white border border-blue-200 rounded-md p-3 text-xs space-y-1.5">
                  <div className="font-semibold text-slate-900">Official Prepaid Payment Link</div>
                  <div className="text-slate-600">Status: Payment pending verification ({data.conversation.paymentMode}).</div>
                  <a
                    href={data.conversation.paymentLink}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 font-medium text-blue-700 hover:underline break-all"
                  >
                    {data.conversation.paymentLink} <ExternalLink className="w-3 h-3 shrink-0" aria-hidden="true" />
                  </a>
                </div>
              ) : null}

              {optimisticMsg && !data.messages.some((m) => m.sender === 'customer' && m.text === optimisticMsg.text && m.createdAt >= optimisticMsg.createdAt) ? (
                <div className="flex justify-end">
                  <div className="max-w-[85%] px-3.5 py-2 rounded-lg text-sm whitespace-pre-wrap border bg-emerald-50 border-emerald-200 text-slate-900 opacity-90">
                    <div className="text-[10px] font-medium text-slate-500 mb-0.5">{data.conversation.customerNameMasked}</div>
                    <div>{optimisticMsg.text}</div>
                    <div className="mt-1 flex items-center justify-end gap-1 text-[10px] text-slate-400 font-mono">
                      <span>Sending...</span>
                    </div>
                  </div>
                </div>
              ) : null}

              {sending ? (
                <div className="flex justify-start" aria-live="polite" aria-label="Assistant is typing">
                  <div className="inline-flex items-center gap-2 px-3.5 py-2.5 rounded-lg bg-white border border-slate-200 text-xs text-slate-600">
                    <span className="inline-flex items-center gap-1" aria-hidden="true">
                      <span className="w-1.5 h-1.5 rounded-full bg-slate-400 animate-bounce [animation-delay:-0.25s]" />
                      <span className="w-1.5 h-1.5 rounded-full bg-slate-400 animate-bounce [animation-delay:-0.12s]" />
                      <span className="w-1.5 h-1.5 rounded-full bg-slate-400 animate-bounce" />
                    </span>
                    <span>Dellivery Assistant is typing...</span>
                  </div>
                </div>
              ) : null}
              <div ref={endRef} />
            </>
          )}
        </div>

        {/* Input */}
        <form onSubmit={handleSend} className="p-3 bg-white border-t border-slate-200 flex items-center gap-2 shrink-0">
          <input
            type="text"
            value={text}
            onChange={(e) => setText(e.target.value)}
            disabled={sending}
            placeholder="Type a message (EN / HI / TA)..."
            aria-label="Customer message"
            className="flex-1 px-3 py-2.5 text-sm border border-slate-300 rounded-md focus:outline-none focus:border-blue-700"
          />
          <button
            type="submit"
            disabled={sending || !text.trim()}
            aria-label="Send message"
            className="inline-flex items-center justify-center w-11 h-11 rounded-md bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white shrink-0"
          >
            <Send className="w-4 h-4" aria-hidden="true" />
          </button>
        </form>
      </div>
    </div>
  );
}
