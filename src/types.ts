export type SupportedLanguage = 'en' | 'hi' | 'hinglish' | 'ta';

export type UserRole = 'admin' | 'ops_manager' | 'agent';

export type RecoveryStatus =
  | 'New NDR'
  | 'Contact Initiated'
  | 'Awaiting Customer'
  | 'Reminder Sent'
  | 'Address Correction Pending'
  | 'Awaiting Confirmation'
  | 'Re-attempt Scheduled'
  | 'Prepaid Link Sent'
  | 'RTO Confirmed'
  | 'Human Review Required'
  | 'Customer Opted Out'
  | 'Resolved';

export type ConversationIntent =
  | 'reschedule_delivery'
  | 'correct_address'
  | 'switch_to_prepaid'
  | 'never_ordered'
  | 'household_ordered'
  | 'refuse_delivery'
  | 'cancel_or_decline'
  | 'human_assistance'
  | 'opt_out'
  | 'abuse'
  | 'confirm_action'
  | 'reject_action'
  | 'unclear';

export type AgentNode =
  | 'receive_message'
  | 'mask_pii'
  | 'detect_opt_out'
  | 'detect_abuse'
  | 'detect_language'
  | 'classify_intent'
  | 'extract_information'
  | 'validate_information'
  | 'request_clarification'
  | 'request_confirmation'
  | 'execute_tms_action'
  | 'verify_tms_action'
  | 'generate_customer_response'
  | 'update_timeline'
  | 'escalate_to_human'
  | 'close_conversation';

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  createdAt: string;
}

export interface ShipmentAddress {
  line1: string;
  landmark?: string;
  city: string;
  pincode: string;
}

export interface ShipmentItem {
  sku: string;
  name: string;
  qty: number;
}

export interface TimelineEntry {
  id: string;
  shipmentAwb: string;
  ndrId?: string | null;
  conversationId?: string | null;
  source: 'tms' | 'ai' | 'human' | 'system' | 'worker';
  event: string;
  detail: string;
  at: string;
}

export interface TmsOperation {
  id: string;
  operationType: 'reattempt' | 'address' | 'payment_mode' | 'rto' | 'opt_out';
  awb: string;
  conversationId?: string | null;
  idempotencyKey: string;
  payload: Record<string, unknown>;
  status: 'pending' | 'executing' | 'uncertain' | 'verified' | 'failed' | 'skipped_duplicate';
  attempts: number;
  lastHttpStatus?: number | null;
  lastError?: string | null;
  responseSnapshot?: Record<string, unknown> | null;
  verifiedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ShipmentRecord {
  id: string;
  awb: string;
  ndrId: string;
  brand: string;
  brandId: string;
  customerId: string;
  customerName: string;
  customerNameMasked: string;
  customerPhoneMasked: string;
  preferredLanguage: SupportedLanguage | null;
  reasonCode: string;
  courierRemark: string;
  attemptNo: number;
  attemptedAt: string;
  paymentMode: string;
  paymentLink?: string | null;
  codAmount: number;
  addressMasked: string;
  city: string;
  pincode: string;
  items: ShipmentItem[];
  tmsStatus: string;
  nextAttempt?: { date: string; slot: string } | null;
  optedOut: boolean;
  recoveryStatus: RecoveryStatus;
  conversationId?: string | null;
  conversationStatus?: string | null;
  assignedEmployeeId?: string | null;
  assignedEmployeeName?: string | null;
  verifiedDelivered?: boolean;
  isSandboxTest?: boolean;
  lastUpdated: string;
  createdAt: string;
}

export interface ConversationMessage {
  id: string;
  conversationId: string;
  sender: 'customer' | 'ai' | 'human' | 'system';
  senderName?: string;
  text: string;
  language?: SupportedLanguage;
  intent?: ConversationIntent;
  node?: AgentNode;
  deliveryStatus: 'queued' | 'sent' | 'delivered' | 'failed';
  createdAt: string;
}

export interface PendingConfirmation {
  actionType: 'reattempt' | 'address' | 'payment_mode' | 'rto';
  summary: string;
  payload: Record<string, unknown>;
}

export interface ConversationStateData {
  conversationId: string;
  currentNode: AgentNode;
  language: SupportedLanguage;
  flowType: 'unreachable' | 'address' | 'cod' | 'never_ordered' | 'refused' | 'general';
  intent: ConversationIntent;
  extracted: {
    date?: string;
    slot?: 'morning' | 'afternoon' | 'evening';
    line1?: string;
    landmark?: string;
    city?: string;
    pincode?: string;
    householdConfirmed?: boolean;
    neverOrderedConfirmed?: boolean;
    switchToPrepaidConfirmed?: boolean;
    refuseReason?: string;
  };
  validationErrors: string[];
  pendingConfirmation?: PendingConfirmation | null;
  transitions: Array<{ node: AgentNode; detail: string; at: string }>;
  updatedAt: string;
}

export interface ConversationRecord {
  id: string;
  awb: string;
  ndrId: string;
  brand: string;
  customerId: string;
  customerNameMasked: string;
  customerPhoneMasked: string;
  reasonCode: string;
  language: SupportedLanguage;
  state: RecoveryStatus;
  aiPaused: boolean;
  humanTakeover: boolean;
  assignedEmployeeId?: string | null;
  assignedEmployeeName?: string | null;
  lockedBy?: string | null;
  lockedAt?: string | null;
  reminderSentCount: number;
  reminderSentAt?: string | null;
  lastMessageAt: string;
  lastCustomerMessage?: string | null;
  resolvedAt?: string | null;
  outcome?: string | null;
  isEvalSession?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface InternalNote {
  id: string;
  conversationId: string;
  authorId: string;
  authorName: string;
  text: string;
  createdAt: string;
}

export interface BrandConfigRecord {
  id: string;
  brandId: string;
  brandName: string;
  tone: 'empathetic' | 'concise' | 'formal' | 'friendly';
  supportedLanguages: SupportedLanguage[];
  allowedActions: Array<'reattempt' | 'address' | 'payment_mode' | 'rto'>;
  reminderWindowMinutes: number;
  autoEscalateAfterReminderMinutes: number;
  templates: {
    unreachable?: string;
    address?: string;
    cod?: string;
    neverOrdered?: string;
    refused?: string;
  };
  escalationThresholdAttempts: number;
  updatedAt: string;
}

export interface AuditLogEntry {
  id: string;
  actorId?: string | null;
  actorName: string;
  action: string;
  targetType: string;
  targetId: string;
  detail: string;
  at: string;
}
