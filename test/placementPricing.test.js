const test = require('node:test');
const assert = require('node:assert/strict');
const { computePricing, computeSplit, getRateCard } = require('../utils/placementPricing');

test('rate card follows placement: back 100, side 75, front/under 50', () => {
  const card = getRateCard();
  assert.deepEqual([card.back, card.side, card.front, card.under], [100, 75, 50, 50]);
});

test('back placement at 60% partner share', () => {
  const p = computePricing({ placement: 'back', partnerSharePercent: 60 });
  assert.equal(p.clientDailyCharge, 100);
  assert.equal(p.partnerDailyRate, 60);
  assert.equal(p.platformDailyAmount, 40);
  assert.equal(p.platformSharePercent, 40);
});

test('custom_rate overrides the rate card and validates input', () => {
  assert.equal(computePricing({ placement: 'side', paymentMode: 'custom_rate', customDailyCharge: 90, partnerSharePercent: 50 }).partnerDailyRate, 45);
  assert.throws(() => computePricing({ placement: 'side', paymentMode: 'custom_rate' }), /customDailyCharge/);
  assert.throws(() => computePricing({ placement: 'roof' }), /placement/);
  assert.throws(() => computePricing({ placement: 'back', partnerSharePercent: 120 }), /partnerSharePercent/);
});

test('split for eligible days always adds up to the client charge', () => {
  const s = computeSplit({ eligibleDays: 10, clientDailyCharge: 75, partnerSharePercent: 60 });
  assert.deepEqual(s, { clientCharge: 750, partnerAmount: 450, platformAmount: 300 });
  const odd = computeSplit({ eligibleDays: 3, clientDailyCharge: 33.33, partnerSharePercent: 33.3 });
  assert.equal(Number((odd.partnerAmount + odd.platformAmount).toFixed(2)), odd.clientCharge);
});
