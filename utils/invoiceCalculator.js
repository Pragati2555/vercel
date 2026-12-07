// Pure invoice maths (no database access) so it can be unit tested and reused for previews.
// Every invoice line carries BOTH the client charge and the partner cost for the same days,
// so partner cost is always counted together with what the client is billed.
const calculateEligibleDays = require('./calculateAssignmentEligibleDays');
const { computeSplit } = require('./placementPricing');

const DAY_MS = 24 * 60 * 60 * 1000;
const round2 = (n) => Number(Number(n).toFixed(2));
const bad = (message, status = 400) => Object.assign(new Error(message), { status });

// "2026-03-01" -> start of that UTC day; the `to` date is inclusive, so the window ends the next midnight.
const parseWindow = (fromInput, toInput) => {
  const from = new Date(fromInput);
  const toDay = new Date(toInput);
  if (Number.isNaN(from.getTime()) || Number.isNaN(toDay.getTime())) throw bad('Billing period start and end dates are required');
  const start = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate()));
  const end = new Date(Date.UTC(toDay.getUTCFullYear(), toDay.getUTCMonth(), toDay.getUTCDate()) + DAY_MS);
  if (end <= start) throw bad('Billing period end must be on or after the start');
  return { from: start, to: end };
};

// Billable amounts for one assignment inside a window.
const buildLine = ({ assignment, history, window, campaignClientRate, now }) => {
  const days = calculateEligibleDays(assignment, history, now, window);
  const hasPricing = assignment.placement && Number.isFinite(Number(assignment.clientDailyCharge));
  let clientDailyCharge;
  let split;
  if (hasPricing) {
    clientDailyCharge = Number(assignment.clientDailyCharge);
    split = computeSplit({ eligibleDays: days, clientDailyCharge, partnerSharePercent: assignment.partnerSharePercent });
  } else {
    // Legacy assignment (explicit partner rate): the client charge comes from the campaign rate.
    clientDailyCharge = Number(campaignClientRate);
    if (!Number.isFinite(clientDailyCharge) || clientDailyCharge < 0) {
      throw bad('An assignment has no client charge. Use placement pricing or set the campaign client rate before invoicing', 422);
    }
    const clientCharge = round2(days * clientDailyCharge);
    const partnerAmount = round2(days * Number(assignment.partnerDailyRate));
    split = { clientCharge, partnerAmount, platformAmount: round2(clientCharge - partnerAmount) };
  }
  return {
    assignment: assignment._id,
    vehicle: assignment.vehicle?._id || assignment.vehicle,
    partner: assignment.partner?._id || assignment.partner,
    description: assignment.vehicle?.registrationNumber
      ? `${assignment.placement ? `${assignment.placement} placement` : 'Ad display'} - ${assignment.vehicle.registrationNumber}`
      : (assignment.placement ? `${assignment.placement} placement` : 'Ad display'),
    placement: assignment.placement,
    days,
    dailyCharge: round2(clientDailyCharge),
    amount: split.clientCharge,
    partnerCost: split.partnerAmount,
    platformMargin: split.platformAmount
  };
};

// Totals for a set of lines. Tax applies to (subtotal - discount); partner cost never includes tax.
const computeInvoiceTotals = ({ lines, taxPercent = 0, discount = 0 }) => {
  const tax = Number(taxPercent);
  const off = Number(discount);
  if (!Number.isFinite(tax) || tax < 0 || tax > 100) throw bad('taxPercent must be between 0 and 100');
  if (!Number.isFinite(off) || off < 0) throw bad('discount must be a non-negative number');
  const subtotal = round2(lines.reduce((sum, line) => sum + Number(line.amount || 0), 0));
  if (off > subtotal) throw bad('Discount cannot be more than the subtotal');
  const taxable = round2(subtotal - off);
  const taxAmount = round2(taxable * tax / 100);
  const partnerCost = round2(lines.reduce((sum, line) => sum + Number(line.partnerCost || 0), 0));
  return {
    subtotal,
    discount: round2(off),
    taxPercent: tax,
    taxAmount,
    total: round2(taxable + taxAmount),
    partnerCost,
    // Margin is measured on the discounted, tax-free amount: what eVijay keeps after paying partners.
    platformMargin: round2(taxable - partnerCost)
  };
};

module.exports = { parseWindow, buildLine, computeInvoiceTotals, round2 };
