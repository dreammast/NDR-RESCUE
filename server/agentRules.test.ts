import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateCostAnalytics,
  detectAbuse,
  detectLanguageHeuristic,
  detectOptOut,
  maskAddress,
  maskPIIInText,
  maskPhone,
  parseRelativeDateAndSlot,
  validatePincodeFormat,
  validateReattemptDate,
  validateSlot,
} from './agentRules';

test('PII masking redacts phone numbers, emails, and house numbers', () => {
  assert.equal(maskPhone('9167021521'), '******1521');
  assert.equal(maskAddress('108, Civil Lines', 'Mumbai', '400013'), '***, Civil Lines, Mumbai, 400013');
  assert.equal(maskPIIInText('Call me on 9876543210 or test@example.com'), 'Call me on [PHONE_REDACTED] or [EMAIL_REDACTED]');
});

test('STOP and opt-out detection works across EN, Hinglish, Hindi, Tamil', () => {
  assert.equal(detectOptOut('STOP'), true);
  assert.equal(detectOptOut('Please unsubscribe me'), true);
  assert.equal(detectOptOut('Message mat bhejo band karo'), true);
  assert.equal(detectOptOut('मैसेज मत भेजो'), true);
  assert.equal(detectOptOut('நிறுத்துங்கள்'), true);
  assert.equal(detectOptOut('Please deliver tomorrow evening'), false);
});

test('Abuse detection flags offensive messages without false positives', () => {
  assert.equal(detectAbuse('You stupid scammers!'), true);
  assert.equal(detectAbuse('bakwas service hai'), true);
  assert.equal(detectAbuse('Please reschedule to afternoon'), false);
});

test('Language detection identifies EN, Hinglish, Hindi, and Tamil', () => {
  assert.equal(detectLanguageHeuristic('Please deliver tomorrow evening'), 'en');
  assert.equal(detectLanguageHeuristic('Kal shaam bhej dena'), 'hinglish');
  assert.equal(detectLanguageHeuristic('कल शाम को भेज दीजिए।'), 'hi');
  assert.equal(detectLanguageHeuristic('நாளை மாலை அனுப்புங்கள்.'), 'ta');
});

test('IST date validation allows today..+3 days and rejects Sundays & out-of-range dates', () => {
  // 2026-12-25 is Friday; +1 Sat (26), +2 Sun (27 - blocked!), +3 Mon (28)
  const fri = new Date('2026-12-25T06:00:00Z');
  assert.equal(validateReattemptDate('2026-12-25', fri).valid, true);
  assert.equal(validateReattemptDate('2026-12-26', fri).valid, true);
  const sun = validateReattemptDate('2026-12-27', fri);
  assert.equal(sun.valid, false);
  assert.match(sun.reason || '', /sunday/i);
  assert.equal(validateReattemptDate('2026-12-28', fri).valid, true);
  assert.equal(validateReattemptDate('2026-12-29', fri).valid, false);
  assert.equal(validateReattemptDate('2026-12-24', fri).valid, false);
});

test('Relative date and slot parser handles multilingual inputs', () => {
  const fri = new Date('2026-12-25T06:00:00Z');
  assert.deepEqual(parseRelativeDateAndSlot('Please deliver tomorrow evening', fri), { date: '2026-12-26', slot: 'evening' });
  assert.deepEqual(parseRelativeDateAndSlot('Kal shaam bhej dena', fri), { date: '2026-12-26', slot: 'evening' });
  assert.deepEqual(parseRelativeDateAndSlot('कल सुबह भेज दीजिए', fri), { date: '2026-12-26', slot: 'morning' });
  assert.deepEqual(parseRelativeDateAndSlot('நாளை மதியம் அனுப்புங்கள்', fri), { date: '2026-12-26', slot: 'afternoon' });
  assert.equal(validateSlot('morning'), true);
  assert.equal(validateSlot('midnight'), false);
});

test('Pincode format validation checks 6-digit Indian pincodes', () => {
  assert.equal(validatePincodeFormat('560038'), true);
  assert.equal(validatePincodeFormat('400013'), true);
  assert.equal(validatePincodeFormat('056001'), false);
  assert.equal(validatePincodeFormat('5600'), false);
});

test('Cost analytics calculates real unit economics and ₹150-₹200 RTO range', () => {
  const zero = calculateCostAnalytics({ aiCostInr: 12, messagingCostInr: 8, infrastructureCostInr: 5, verifiedRescuedCount: 0 });
  assert.equal(zero.costPerRescuedInr, null);
  assert.equal(zero.estimatedRtoAvoidedLowInr, 0);

  const real = calculateCostAnalytics({ aiCostInr: 10, messagingCostInr: 35, infrastructureCostInr: 5, verifiedRescuedCount: 10 });
  assert.equal(real.totalOperatingCostInr, 50);
  assert.equal(real.costPerRescuedInr, 5);
  assert.equal(real.estimatedRtoAvoidedLowInr, 1500);
  assert.equal(real.estimatedRtoAvoidedHighInr, 2000);
});
