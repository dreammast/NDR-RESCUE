import type { SupportedLanguage } from '../src/types.ts';

export const ALLOWED_SLOTS = ['morning', 'afternoon', 'evening'] as const;
export type DeliverySlot = (typeof ALLOWED_SLOTS)[number];

export function maskPhone(phone: string | null | undefined): string {
  if (!phone) return '******----';
  const digits = String(phone).replace(/\D/g, '');
  if (digits.length < 4) return '****';
  return `${'*'.repeat(Math.max(4, digits.length - 4))}${digits.slice(-4)}`;
}

export function maskCustomerName(name: string | null | undefined): string {
  if (!name) return 'Customer';
  const parts = String(name).trim().split(/\s+/);
  if (parts.length === 1) {
    return parts[0].length <= 2 ? `${parts[0][0] ?? 'C'}*` : `${parts[0].slice(0, 2)}${'*'.repeat(Math.min(4, parts[0].length - 2))}`;
  }
  return `${parts[0]} ${parts[parts.length - 1][0] ?? ''}.`;
}

export function maskAddress(line1: string | null | undefined, city?: string, pincode?: string): string {
  if (!line1) return [city, pincode].filter(Boolean).join(', ') || 'Hidden address';
  const maskedLine = String(line1)
    .replace(/\b\d{1,5}[A-Za-z/-]*\b/, '***')
    .replace(/Flat\s*\S+/i, 'Flat ***')
    .replace(/House\s*\S+/i, 'House ***');
  return [maskedLine, city, pincode].filter(Boolean).join(', ');
}

export function maskPIIInText(text: string): string {
  if (!text) return '';
  return text
    .replace(/\b(?:\+?91[\s-]?)?[6-9]\d{9}\b/g, '[PHONE_REDACTED]')
    .replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, '[EMAIL_REDACTED]');
}

const OPT_OUT_PATTERNS = [
  /^\s*stop\s*[.!]*\s*$/i,
  /\b(stop|unsubscribe|opt[\s-]?out|do not message|don'?t message|dont message|remove me|block me)\b/i,
  /\b(message mat bhejo|msg mat karo|band karo|mat karo message|roko|band kar do)\b/i,
  /(बंद करो|मैसेज मत भेजो|रोक दो|मत भेजो)/u,
  /(நிறுத்து|நிறுத்துங்கள்|மெசேஜ் வேண்டாம்|செய்தி அனுப்ப வேண்டாம்)/u,
];

export function detectOptOut(text: string): boolean {
  const normalized = (text || '').trim();
  if (!normalized) return false;
  return OPT_OUT_PATTERNS.some((re) => re.test(normalized));
}

const ABUSE_PATTERNS = [
  /\b(idiots?|stupid|scams?|scammers?|frauds?|fraudsters?|cheats?|losers?|bastards?|fuck(?:ing|er|ers)?|shit|assholes?|bitch(?:es)?|morons?|useless|go to hell)\b/i,
  /\b(bakwas|chutiya|madarchod|behenchod|bc|mc|harami|ghatiya|bewakoof|kutte|kamina|pagal)\b/i,
  /(बकवास|चूतिया|बेवकूफ|हरामी|धोखाधड़ी|कमीना)/u,
  /(முட்டாள்|திருட்டு|மோசடி|கெட்ட|நாய்)/u,
];

export function detectAbuse(text: string): boolean {
  const normalized = (text || '').trim();
  if (!normalized) return false;
  return ABUSE_PATTERNS.some((re) => re.test(normalized));
}

const HINGLISH_MARKERS = /\b(kal|aaj|parso|shaam|sham|subah|dopahar|bhej|bhejo|bhejna|nahi|nhi|haan|han|ji|mera|meri|mere|ghar|pata|naam|paise|cash|nahin|karo|kardo|karna|dena|dijiye|chahiye|mat|aaya|aayega|kripaya|bhai|bhaiya|yaar|order|delivery|cancel|wapas|lelo|dedo|rahega|rahoonga|rahengi|baad|pehle|number|gali|makan|pass|samne)\b/i;

export function detectLanguageHeuristic(text: string, fallback: SupportedLanguage = 'en'): SupportedLanguage {
  const trimmed = (text || '').trim();
  if (!trimmed) return fallback;
  if (/[\u0B80-\u0BFF]/u.test(trimmed)) return 'ta';
  if (/[\u0900-\u097F]/u.test(trimmed)) return 'hi';
  const matches = trimmed.match(new RegExp(HINGLISH_MARKERS.source, 'gi'));
  if (matches && matches.length >= 1) return 'hinglish';
  return fallback === 'ta' || fallback === 'hi' || fallback === 'hinglish' ? 'en' : fallback;
}

export function getISTDateString(date: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const year = parts.find((p) => p.type === 'year')?.value ?? '2026';
  const month = parts.find((p) => p.type === 'month')?.value ?? '01';
  const day = parts.find((p) => p.type === 'day')?.value ?? '01';
  return `${year}-${month}-${day}`;
}

function parseDateUTC(dateStr: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return null;
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return dt;
}

export function addDaysToDateString(dateStr: string, days: number): string {
  const dt = parseDateUTC(dateStr);
  if (!dt) return dateStr;
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

export function isSundayIST(dateStr: string): boolean {
  const dt = parseDateUTC(dateStr);
  if (!dt) return false;
  return dt.getUTCDay() === 0;
}

export function getDayName(dateStr: string): string {
  const dt = parseDateUTC(dateStr);
  if (!dt) return '';
  return ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][dt.getUTCDay()];
}

export function validateReattemptDate(
  dateStr: string,
  now: Date = new Date()
): { valid: boolean; reason?: string; dayOfWeek?: string } {
  const dt = parseDateUTC(dateStr);
  if (!dt) {
    return { valid: false, reason: 'Please provide a valid date in YYYY-MM-DD format.' };
  }
  const todayStr = getISTDateString(now);
  const maxStr = addDaysToDateString(todayStr, 3);
  const dayOfWeek = getDayName(dateStr);
  if (dateStr < todayStr) {
    return { valid: false, reason: `Date ${dateStr} is in the past. Please choose a date from ${todayStr} to ${maxStr}.`, dayOfWeek };
  }
  if (dateStr > maxStr) {
    return { valid: false, reason: `We can only schedule re-attempts up to 3 days ahead (${todayStr} to ${maxStr}).`, dayOfWeek };
  }
  if (isSundayIST(dateStr)) {
    return { valid: false, reason: `${dateStr} is a Sunday, and deliveries are not available on Sundays. Please pick another date.`, dayOfWeek };
  }
  return { valid: true, dayOfWeek };
}

export function getAllowedReattemptDates(now: Date = new Date()): Array<{ date: string; dayOfWeek: string; isSunday: boolean }> {
  const todayStr = getISTDateString(now);
  const result = [];
  for (let i = 0; i <= 3; i++) {
    const d = addDaysToDateString(todayStr, i);
    result.push({
      date: d,
      dayOfWeek: getDayName(d),
      isSunday: isSundayIST(d),
    });
  }
  return result;
}

export function validateSlot(slot: string | undefined | null): slot is DeliverySlot {
  if (!slot) return false;
  return (ALLOWED_SLOTS as readonly string[]).includes(slot.toLowerCase().trim());
}

export function validatePincodeFormat(pincode: string | undefined | null): boolean {
  if (!pincode) return false;
  return /^[1-9]\d{5}$/.test(pincode.trim());
}

export function normalizeReasonCode(raw: string | undefined | null): string {
  const code = (raw || '').toUpperCase().trim();
  if (!code) return 'OTHER';
  if (code.includes('NOT_REACHABLE') || code.includes('UNAVAILABLE') || code.includes('NO_ANSWER') || code.includes('FUTURE_DELIVERY')) {
    return code.includes('FUTURE') ? 'FUTURE_DELIVERY_REQUESTED' : 'CUSTOMER_NOT_REACHABLE';
  }
  if (code.includes('ADDRESS') || code.includes('WRONG_ADDR') || code.includes('INCOMPLETE')) return 'ADDRESS_ISSUE';
  if (code.includes('COD') || code.includes('CASH') || code.includes('PAYMENT')) return 'COD_NOT_READY';
  if (code.includes('NEVER_ORDERED') || code.includes('DID_NOT_ORDER') || code.includes('FAKE') || code.includes('NOT_ORDERED')) return 'DID_NOT_ORDER';
  if (code.includes('REFUS') || code.includes('CANCEL') || code.includes('DECLIN')) return 'CUSTOMER_REFUSED';
  return code;
}

export function getFlowTypeForReason(reasonCode: string): 'unreachable' | 'address' | 'cod' | 'never_ordered' | 'refused' | 'general' {
  const normalized = normalizeReasonCode(reasonCode);
  switch (normalized) {
    case 'CUSTOMER_NOT_REACHABLE':
    case 'FUTURE_DELIVERY_REQUESTED':
      return 'unreachable';
    case 'ADDRESS_ISSUE':
      return 'address';
    case 'COD_NOT_READY':
      return 'cod';
    case 'DID_NOT_ORDER':
      return 'never_ordered';
    case 'CUSTOMER_REFUSED':
      return 'refused';
    default:
      return 'general';
  }
}

export function parseRelativeDateAndSlot(
  text: string,
  now: Date = new Date()
): { date?: string; slot?: DeliverySlot } {
  const lower = (text || '').toLowerCase();
  const todayStr = getISTDateString(now);
  let date: string | undefined;

  const explicit = lower.match(/\b(20\d{2}-\d{2}-\d{2})\b/);
  if (explicit) {
    date = explicit[1];
  } else if (/\b(day after tomorrow|parso|parson|2 days)\b/i.test(lower) || /(परसों|நாளை மறுநாள்)/u.test(text)) {
    date = addDaysToDateString(todayStr, 2);
  } else if (/\b(tomorrow|kal|tmrw|next day)\b/i.test(lower) || /(कल|நாளை)/u.test(text)) {
    date = addDaysToDateString(todayStr, 1);
  } else if (/\b(today|aaj|tonight)\b/i.test(lower) || /(आज|இன்று)/u.test(text)) {
    date = todayStr;
  } else if (/\b(3 days|three days|in 3 days)\b/i.test(lower)) {
    date = addDaysToDateString(todayStr, 3);
  } else {
    // Check weekday names
    const weekdays = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
    for (let offset = 0; offset <= 6; offset++) {
      const candidate = addDaysToDateString(todayStr, offset);
      const dayName = getDayName(candidate).toLowerCase();
      if (new RegExp(`\\b${dayName}\\b`, 'i').test(lower) || (weekdays[0] === dayName && /(रविवार|ஞாயிறு)/u.test(text))) {
        date = candidate;
        break;
      }
    }
  }

  let slot: DeliverySlot | undefined;
  if (/\b(morning|subah|savere|am|9\s*am|10\s*am|11\s*am)\b/i.test(lower) || /(सुबह|காலை)/u.test(text)) {
    slot = 'morning';
  } else if (/\b(afternoon|dopahar|noon|1\s*pm|2\s*pm|3\s*pm|4\s*pm)\b/i.test(lower) || /(दोपहर|மதியம்)/u.test(text)) {
    slot = 'afternoon';
  } else if (/\b(evening|shaam|sham|night|5\s*pm|6\s*pm|7\s*pm|8\s*pm)\b/i.test(lower) || /(शाम|மாலை)/u.test(text)) {
    slot = 'evening';
  }

  return { date, slot };
}

export function extractPincode(text: string): string | undefined {
  const m = (text || '').match(/\b([1-9]\d{5})\b/);
  return m ? m[1] : undefined;
}

export function isAffirmative(text: string): boolean {
  const t = (text || '').trim().toLowerCase();
  return /^(yes|yeah|yep|yup|ok|okay|sure|confirm|confirmed|please proceed|go ahead|haan|han|haa|ji|ji haan|theek hai|thik hai|kar do|kardo|sahi hai|done|correct|agree|haan ji|हाँ|जी|जी हाँ|ठीक है|कर दो|सही है|ஆம்|சரி|செய்யுங்கள்)[.!,\s]*$/i.test(t)
    || /\b(yes confirm|confirm it|please confirm|haan confirm|yes switch|switch to prepaid|yes please|go ahead|haan bhej do|theek hai kar do)\b/i.test(t);
}

export function isNegative(text: string): boolean {
  const t = (text || '').trim().toLowerCase();
  return /^(no|nope|nah|nahi|nhi|nahin|cancel|don'?t|do not|wrong|incorrect|not correct|change|refuse|decline|नहीं|मत करो|गलत|இல்லை|வேண்டாம்)[.!,\s]*$/i.test(t);
}

export interface CostAnalyticsInput {
  aiCostInr: number;
  messagingCostInr: number;
  infrastructureCostInr: number;
  verifiedRescuedCount: number;
}

export interface CostAnalyticsResult {
  totalOperatingCostInr: number;
  aiCostInr: number;
  messagingCostInr: number;
  infrastructureCostInr: number;
  verifiedRescuedCount: number;
  costPerRescuedInr: number | null;
  targetCostPerRescuedInr: number;
  estimatedRtoAvoidedLowInr: number;
  estimatedRtoAvoidedHighInr: number;
  rtoUnitCostRangeInr: { low: number; high: number };
}

export function calculateCostAnalytics(input: CostAnalyticsInput): CostAnalyticsResult {
  const ai = Math.max(0, Number(input.aiCostInr) || 0);
  const msg = Math.max(0, Number(input.messagingCostInr) || 0);
  const infra = Math.max(0, Number(input.infrastructureCostInr) || 0);
  const rescued = Math.max(0, Math.floor(Number(input.verifiedRescuedCount) || 0));
  const total = Number((ai + msg + infra).toFixed(2));
  const costPerRescuedInr = rescued > 0 ? Number((total / rescued).toFixed(2)) : null;

  return {
    totalOperatingCostInr: total,
    aiCostInr: Number(ai.toFixed(2)),
    messagingCostInr: Number(msg.toFixed(2)),
    infrastructureCostInr: Number(infra.toFixed(2)),
    verifiedRescuedCount: rescued,
    costPerRescuedInr,
    targetCostPerRescuedInr: 10,
    estimatedRtoAvoidedLowInr: rescued * 150,
    estimatedRtoAvoidedHighInr: rescued * 200,
    rtoUnitCostRangeInr: { low: 150, high: 200 },
  };
}

export function formatReasonLabel(code: string): string {
  const normalized = normalizeReasonCode(code);
  switch (normalized) {
    case 'CUSTOMER_NOT_REACHABLE': return 'Customer Unreachable';
    case 'FUTURE_DELIVERY_REQUESTED': return 'Future Delivery Requested';
    case 'ADDRESS_ISSUE': return 'Incorrect / Incomplete Address';
    case 'COD_NOT_READY': return 'Not Ready for COD';
    case 'DID_NOT_ORDER': return 'Claims Never Ordered';
    case 'CUSTOMER_REFUSED': return 'Customer Refused Delivery';
    default: return code.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()) || 'Other Delivery Issue';
  }
}

export function formatLanguageLabel(lang: SupportedLanguage | null | undefined): string {
  switch (lang) {
    case 'en': return 'English';
    case 'hi': return 'Hindi';
    case 'hinglish': return 'Hinglish';
    case 'ta': return 'Tamil';
    default: return 'English (default)';
  }
}

export function buildIntroMessage(params: {
  language: SupportedLanguage;
  brand: string;
  awb: string;
  reasonCode: string;
  codAmount: number;
  customerFirstName: string;
  customTemplate?: string;
}): string {
  const { language, brand, awb, reasonCode, codAmount, customerFirstName, customTemplate } = params;
  const flow = getFlowTypeForReason(reasonCode);

  if (customTemplate && customTemplate.trim().length > 10) {
    return customTemplate
      .replace(/\{\{name\}\}/g, customerFirstName)
      .replace(/\{\{brand\}\}/g, brand)
      .replace(/\{\{awb\}\}/g, awb)
      .replace(/\{\{amount\}\}/g, String(codAmount));
  }

  if (language === 'ta') {
    if (flow === 'address') {
      return `வணக்கம் ${customerFirstName}, உங்கள் ${brand} ஆர்டர் (${awb}) முகவரி சரியில்லாததால் டெலிவரி செய்ய முடியவில்லை. வீட்டு எண், தெரு, அடையாளம் (Landmark), மற்றும் 6 இலக்க பின்கோடை அனுப்ப முடியுமா? வேண்டாம் எனில் STOP என பதிலளிக்கவும்.`;
    }
    if (flow === 'cod') {
      return `வணக்கம் ${customerFirstName}, உங்கள் ${brand} ஆர்டர் (${awb}, ₹${codAmount}) COD தொகை தயாராக இல்லாததால் டெலிவரி ஆகவில்லை. நீங்கள் இதை Prepaid ஆக மாற்றி ஆன்லைனில் செலுத்த விரும்புகிறீர்களா? வேண்டாம் எனில் STOP என பதிலளிக்கவும்.`;
    }
    if (flow === 'never_ordered') {
      return `வணக்கம் ${customerFirstName}, உங்கள் ${brand} ஆர்டர் (${awb}) டெலிவரி முயற்சி தோல்வியடைந்தது. குடும்பத்தில் வேறு யாராவது இந்த ஆர்டரை செய்திருக்கலாம் என்பதை உறுதி செய்ய முடியுமா?`;
    }
    if (flow === 'refused') {
      return `வணக்கம் ${customerFirstName}, உங்கள் ${brand} ஆர்டர் (${awb}) டெலிவரி மறுக்கப்பட்டதாக பதிவு செய்யப்பட்டுள்ளது. மீண்டும் டெலிவரி செய்ய வேண்டுமா அல்லது ஆர்டரை திருப்பி அனுப்ப (RTO) வேண்டுமா?`;
    }
    return `வணக்கம் ${customerFirstName}, உங்கள் ${brand} ஆர்டர் (${awb}) இன்று டெலிவரி செய்ய முடியவில்லை. மீண்டும் டெலிவரி செய்ய விரும்பும் தேதி (இன்று முதல் 3 நாட்களுக்குள், ஞாயிறு தவிர) மற்றும் நேரம் (காலை / மதியம் / மாலை) தெரிவிக்க முடியுமா? வேண்டாம் எனில் STOP என பதிலளிக்கவும்.`;
  }

  if (language === 'hi') {
    if (flow === 'address') {
      return `नमस्ते ${customerFirstName}, आपका ${brand} ऑर्डर (${awb}) पते में कमी के कारण डिलीवर नहीं हो पाया। कृपया मकान नंबर, गली/इलाका, लैंडमार्क और 6 अंकों का पिनकोड साझा करें। संदेश बंद करने के लिए STOP लिखें।`;
    }
    if (flow === 'cod') {
      return `नमस्ते ${customerFirstName}, आपका ${brand} ऑर्डर (${awb}, ₹${codAmount}) नकद भुगतान तैयार न होने के कारण डिलीवर नहीं हुआ। क्या आप इसे प्रीपेड में बदलकर ऑनलाइन भुगतान करना चाहेंगे? बंद करने के लिए STOP लिखें।`;
    }
    if (flow === 'never_ordered') {
      return `नमस्ते ${customerFirstName}, आपका ${brand} ऑर्डर (${awb}) डिलीवर नहीं हो पाया। कृपया बताएं कि क्या आपके परिवार के किसी अन्य सदस्य ने यह ऑर्डर किया था?`;
    }
    if (flow === 'refused') {
      return `नमस्ते ${customerFirstName}, आपके ${brand} ऑर्डर (${awb}) की डिलीवरी अस्वीकार की गई है। क्या आप दोबारा डिलीवरी चाहते हैं या इसे वापस (RTO) भेज दें?`;
    }
    return `नमस्ते ${customerFirstName}, आपका ${brand} ऑर्डर (${awb}) आज डिलीवर नहीं हो पाया। क्या हम दोबारा कोशिश करें? कृपया अपनी पसंदीदा तारीख (आज से 3 दिनों के अंदर, रविवार छोड़कर) और समय (सुबह / दोपहर / शाम) बताएं। बंद करने के लिए STOP लिखें।`;
  }

  if (language === 'hinglish') {
    if (flow === 'address') {
      return `Namaste ${customerFirstName}, aapka ${brand} order (${awb}) incomplete ya incorrect address ki wajah se deliver nahi ho paaya. Kya aap house number, street/locality, landmark aur 6-digit pincode share kar sakte hain? Opt-out ke liye STOP reply karein.`;
    }
    if (flow === 'cod') {
      return `Namaste ${customerFirstName}, aapka ${brand} order (${awb}, ₹${codAmount}) cash ready na hone ki wajah se deliver nahi hua. Kya aap is order ko prepaid mein switch karke online payment link lena chahenge? Opt-out ke liye STOP reply karein.`;
    }
    if (flow === 'never_ordered') {
      return `Namaste ${customerFirstName}, aapka ${brand} order (${awb}) deliver nahi ho paaya. Kya ghar mein kisi aur member ne yeh order place kiya ho sakta hai?`;
    }
    if (flow === 'refused') {
      return `Namaste ${customerFirstName}, aapke ${brand} order (${awb}) ki delivery refuse mark hui hai. Kya aap re-attempt chahte hain ya hum isko RTO mark kar dein?`;
    }
    return `Namaste ${customerFirstName}, aapka ${brand} order (${awb}) aaj deliver nahi ho paaya. Kya aap next delivery attempt chahte hain? Kripya date (aaj se 3 din ke andar, Sunday chhod kar) aur slot (morning / afternoon / evening) batayein. Opt-out ke liye STOP reply karein.`;
  }

  // English default
  if (flow === 'address') {
    return `Hello ${customerFirstName}, we could not deliver your ${brand} order (${awb}) due to an address issue. Could you please share your house/flat number, street/locality, landmark, and 6-digit pincode? Reply STOP to opt out.`;
  }
  if (flow === 'cod') {
    return `Hello ${customerFirstName}, your ${brand} COD order (${awb}, ₹${codAmount}) could not be delivered as cash was not ready. Would you like to switch this order to prepaid and receive an official payment link? Reply STOP to opt out.`;
  }
  if (flow === 'never_ordered') {
    return `Hello ${customerFirstName}, we had a failed delivery attempt for your ${brand} order (${awb}). Could you please check if another member of your household may have placed this order?`;
  }
  if (flow === 'refused') {
    return `Hello ${customerFirstName}, your ${brand} order (${awb}) was marked as refused during delivery. Would you prefer another delivery attempt, or should we confirm return to origin (RTO)?`;
  }
  return `Hello ${customerFirstName}, we could not reach you to deliver your ${brand} order (${awb}). Would you like us to schedule another delivery attempt? Please share your preferred date (today through 3 days ahead, excluding Sunday) and time slot (morning, afternoon, or evening). Reply STOP to opt out.`;
}
