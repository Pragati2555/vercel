const test = require('node:test');
const assert = require('node:assert/strict');
const { computePartnerBalance, allocatePaidEarnings } = require('../utils/partnerLedger');

const e = (id, gross, adjustments = 0, createdAt = '2026-01-01') => ({ _id: id, grossAmount: gross, adjustments, createdAt });

test('payable = earned - PAID payouts; pending payouts are only reserved', () => {
  const b = computePartnerBalance({
    earnings: [e('1', 600), e('2', 300, -50)],
    payouts: [{ status: 'paid', amount: 400 }, { status: 'pending', amount: 100 }, { status: 'failed', amount: 999 }]
  });
  assert.deepEqual(b, { earned: 850, paidOut: 400, reserved: 100, payable: 450, available: 350 });
});

test('payable never goes negative', () => {
  assert.equal(computePartnerBalance({ earnings: [e('1', 100)], payouts: [{ status: 'paid', amount: 150 }] }).payable, 0);
});

test('paid payouts settle the oldest earnings first, only when fully covered', () => {
  const earnings = [e('b', 300, 0, '2026-02-01'), e('a', 600, 0, '2026-01-01')];
  assert.deepEqual(allocatePaidEarnings(earnings, 600), ['a']);
  assert.deepEqual(allocatePaidEarnings(earnings, 899), ['a']);
  assert.deepEqual(allocatePaidEarnings(earnings, 900), ['a', 'b']);
  assert.deepEqual(allocatePaidEarnings(earnings, 0), []);
});
