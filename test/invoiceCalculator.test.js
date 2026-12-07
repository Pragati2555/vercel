const test = require('node:test');
const assert = require('node:assert/strict');
const { parseWindow, buildLine, computeInvoiceTotals } = require('../utils/invoiceCalculator');
const eligibleDays = require('../utils/calculateAssignmentEligibleDays');

const ev = (newStatus, at) => ({ newStatus, changedAt: new Date(at) });
const pricedAssignment = { _id: 'a1', vehicle: 'v1', partner: 'p1', placement: 'back', clientDailyCharge: 100, partnerSharePercent: 60, partnerDailyRate: 60, earningPolicy: 'calendar_day' };

test('billing window clips running days (calendar_day)', () => {
  const history = [ev('running', '2026-03-01T09:00:00Z'), ev('stopped', '2026-03-10T09:00:00Z')];
  const window = parseWindow('2026-03-03', '2026-03-05');
  assert.equal(eligibleDays({ earningPolicy: 'calendar_day' }, history, new Date(), window), 3);
  // Adjacent windows never count the same day twice.
  const a = eligibleDays({ earningPolicy: 'calendar_day' }, history, new Date(), parseWindow('2026-03-01', '2026-03-05'));
  const b = eligibleDays({ earningPolicy: 'calendar_day' }, history, new Date(), parseWindow('2026-03-06', '2026-03-31'));
  assert.equal(a + b, eligibleDays({ earningPolicy: 'calendar_day' }, history));
});

test('invoice line counts BOTH client charge and partner cost for the same days', () => {
  const history = [ev('running', '2026-03-01T09:00:00Z'), ev('stopped', '2026-03-10T09:00:00Z')];
  const line = buildLine({ assignment: pricedAssignment, history, window: parseWindow('2026-03-01', '2026-03-10') });
  assert.equal(line.days, 10);
  assert.equal(line.amount, 1000);
  assert.equal(line.partnerCost, 600);
  assert.equal(line.platformMargin, 400);
});

test('paused days are not billed and not paid to the partner', () => {
  const history = [ev('running', '2026-03-01T09:00:00Z'), ev('paused', '2026-03-04T09:00:00Z'), ev('running', '2026-03-08T09:00:00Z'), ev('stopped', '2026-03-10T09:00:00Z')];
  const line = buildLine({ assignment: pricedAssignment, history, window: parseWindow('2026-03-01', '2026-03-31') });
  assert.equal(line.days, 4 + 3);
  assert.equal(line.partnerCost, 7 * 60);
});

test('legacy assignment uses campaign client rate and its own partner rate', () => {
  const legacy = { _id: 'a2', vehicle: 'v2', partner: 'p2', partnerDailyRate: 40, earningPolicy: 'calendar_day' };
  const history = [ev('running', '2026-03-01T09:00:00Z'), ev('stopped', '2026-03-02T09:00:00Z')];
  const line = buildLine({ assignment: legacy, history, window: parseWindow('2026-03-01', '2026-03-31'), campaignClientRate: 90 });
  assert.deepEqual([line.amount, line.partnerCost, line.platformMargin], [180, 80, 100]);
  assert.throws(() => buildLine({ assignment: legacy, history, window: parseWindow('2026-03-01', '2026-03-31') }), /client charge/);
});

test('totals: tax on discounted subtotal, partner cost excludes tax, margin = net - partner cost', () => {
  const lines = [{ amount: 1000, partnerCost: 600 }, { amount: 500, partnerCost: 300 }];
  const t = computeInvoiceTotals({ lines, taxPercent: 18, discount: 100 });
  assert.equal(t.subtotal, 1500);
  assert.equal(t.taxAmount, 252);
  assert.equal(t.total, 1652);
  assert.equal(t.partnerCost, 900);
  assert.equal(t.platformMargin, 500);
  assert.throws(() => computeInvoiceTotals({ lines, discount: 5000 }), /Discount/);
  assert.throws(() => computeInvoiceTotals({ lines, taxPercent: 150 }), /taxPercent/);
});
