import crypto from 'node:crypto';
import { addTimelineEntry, getActiveTmsApiKey, getDb, saveDb, updateShipmentStatus } from './db.ts';
import { syncNdrEventsFromTms } from './syncService.ts';
import { executeVerifiedTmsAction } from './tmsClient.ts';

let pollTimer: ReturnType<typeof setInterval> | null = null;
let workerTimer: ReturnType<typeof setInterval> | null = null;
let isPolling = false;
let isReconciling = false;

export const workerStatus = {
  lastPollRunAt: null as string | null,
  lastReminderRunAt: null as string | null,
  lastReconcileRunAt: null as string | null,
  lastPollError: null as string | null,
};

export function sendSingleReminder(conversationId: string): { sent: boolean; escalated: boolean; reason?: string } {
  const db = getDb();
  const conv = db.conversations.find((c) => c.id === conversationId);
  if (!conv) return { sent: false, escalated: false, reason: 'Conversation not found' };
  if (conv.humanTakeover || conv.aiPaused || conv.state === 'Customer Opted Out' || conv.resolvedAt) {
    return { sent: false, escalated: false, reason: 'Automation disabled for this conversation' };
  }

  // Strictly enforce EXACTLY ONE reminder rule
  if (conv.reminderSentCount >= 1) {
    // Escalate after reminder if still unanswered
    if (conv.state !== 'Human Review Required') {
      conv.state = 'Human Review Required';
      conv.aiPaused = true;
      conv.updatedAt = new Date().toISOString();
      const rem = db.reminders.find((r) => r.conversationId === conv.id);
      if (rem) {
        rem.status = 'escalated_no_reply';
        rem.escalatedAt = new Date().toISOString();
      }
      updateShipmentStatus(conv.awb, 'Human Review Required', { conversationStatus: 'Human Review Required' });
      addTimelineEntry({
        shipmentAwb: conv.awb,
        ndrId: conv.ndrId,
        conversationId: conv.id,
        source: 'worker',
        event: 'ESCALATED_NO_REPLY_AFTER_REMINDER',
        detail: 'Customer did not respond after the single allowed reminder. Escalated to human review.',
      });
      saveDb();
      return { sent: false, escalated: true };
    }
    return { sent: false, escalated: false, reason: 'One-reminder limit already reached' };
  }

  const now = new Date().toISOString();
  const text =
    conv.language === 'ta'
      ? `நினைவூட்டல்: உங்கள் ${conv.brand} ஆர்டர் (${conv.awb}) டெலிவரிக்கு உங்கள் பதிலுக்காக காத்திருக்கிறோம். நிறுத்த STOP என பதிலளிக்கவும்.`
      : conv.language === 'hi'
        ? `अनुस्मारक: आपके ${conv.brand} ऑर्डर (${conv.awb}) की डिलीवरी के लिए हम आपके उत्तर की प्रतीक्षा कर रहे हैं। बंद करने के लिए STOP लिखें।`
        : conv.language === 'hinglish'
          ? `Reminder: Aapke ${conv.brand} order (${conv.awb}) ki delivery confirm karne ke liye hum aapke reply ka intezaar kar rahe hain. Opt-out ke liye STOP likhein.`
          : `Reminder: We are awaiting your reply to resolve delivery for your ${conv.brand} order (${conv.awb}). Reply STOP to opt out.`;

  db.messages.push({
    id: crypto.randomUUID(),
    conversationId: conv.id,
    sender: 'ai',
    senderName: 'Dellivery Rescue Assistant',
    text,
    language: conv.language,
    deliveryStatus: 'delivered',
    createdAt: now,
  });

  db.reminders.push({
    id: crypto.randomUUID(),
    conversationId: conv.id,
    awb: conv.awb,
    reminderNumber: 1,
    status: 'sent',
    sentAt: now,
  });

  conv.reminderSentCount = 1;
  conv.reminderSentAt = now;
  conv.state = 'Reminder Sent';
  conv.lastMessageAt = now;
  conv.updatedAt = now;
  updateShipmentStatus(conv.awb, 'Reminder Sent', { conversationStatus: 'Reminder Sent' });
  addTimelineEntry({
    shipmentAwb: conv.awb,
    ndrId: conv.ndrId,
    conversationId: conv.id,
    source: 'worker',
    event: 'REMINDER_SENT',
    detail: 'Sent single automated reminder (1/1 allowed).',
  });
  saveDb();
  return { sent: true, escalated: false };
}

export async function runReminderSweep(): Promise<{ remindersSent: number; escalated: number }> {
  const db = getDb();
  const nowMs = Date.now();
  const remWindowMs = (db.settings.reminderWindowMinutes || 60) * 60_000;
  const escWindowMs = (db.settings.escalationAfterReminderMinutes || 60) * 60_000;
  let remindersSent = 0;
  let escalated = 0;

  for (const conv of db.conversations) {
    if (conv.aiPaused || conv.humanTakeover || conv.resolvedAt || conv.isEvalSession) continue;
    if (!['Awaiting Customer', 'Reminder Sent', 'Address Correction Pending', 'Awaiting Confirmation'].includes(conv.state)) continue;
    const lastMs = new Date(conv.lastMessageAt).getTime();

    if (conv.reminderSentCount === 0 && nowMs - lastMs >= remWindowMs) {
      const r = sendSingleReminder(conv.id);
      if (r.sent) remindersSent += 1;
    } else if (conv.reminderSentCount === 1 && conv.reminderSentAt) {
      const remMs = new Date(conv.reminderSentAt).getTime();
      if (nowMs - remMs >= escWindowMs) {
        const r = sendSingleReminder(conv.id);
        if (r.escalated) escalated += 1;
      }
    }
  }
  workerStatus.lastReminderRunAt = new Date().toISOString();
  return { remindersSent, escalated };
}

export async function reconcileUncertainOperations(): Promise<{ checked: number; verified: number }> {
  if (isReconciling) return { checked: 0, verified: 0 };
  const apiKey = getActiveTmsApiKey();
  if (!apiKey) return { checked: 0, verified: 0 };
  isReconciling = true;
  let checked = 0;
  let verified = 0;
  try {
    const db = getDb();
    const pending = db.tms_operations.filter((o) => o.status === 'uncertain' || o.status === 'pending').slice(0, 5);
    for (const op of pending) {
      checked += 1;
      const res = await executeVerifiedTmsAction({
        apiKey,
        awb: op.awb,
        conversationId: op.conversationId,
        operationType: op.operationType,
        payload: op.payload,
        existingOperationId: op.id,
      });
      if (res.verified) verified += 1;
    }
    workerStatus.lastReconcileRunAt = new Date().toISOString();
    return { checked, verified };
  } finally {
    isReconciling = false;
  }
}

export function startBackgroundWorkers(): void {
  if (pollTimer || workerTimer) return;

  pollTimer = setInterval(async () => {
    const db = getDb();
    if (!db.settings.pollingEnabled || !getActiveTmsApiKey() || isPolling) return;
    isPolling = true;
    try {
      await syncNdrEventsFromTms({ pagesToFetch: 1, autoInitiateLimit: 3 });
      workerStatus.lastPollRunAt = new Date().toISOString();
      workerStatus.lastPollError = null;
    } catch (err) {
      workerStatus.lastPollError = err instanceof Error ? err.message : String(err);
    } finally {
      isPolling = false;
    }
  }, Math.max(60_000, getDb().settings.pollingIntervalMs || 120_000));

  workerTimer = setInterval(async () => {
    try {
      await runReminderSweep();
      await reconcileUncertainOperations();
    } catch (err) {
      console.warn('[workers] background sweep error:', err instanceof Error ? err.message : 'unknown');
    }
  }, 60_000);
}

export function stopBackgroundWorkers(): void {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
  if (workerTimer) {
    clearInterval(workerTimer);
    workerTimer = null;
  }
}
