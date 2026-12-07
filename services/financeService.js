// Shared finance helpers used by the payout, invoice and report controllers.
const Earning = require('../models/earningModel');
const Payout = require('../models/payoutModel');
const Assignment = require('../models/assignmentModel');
const History = require('../models/adStatusHistoryModel');
const calculateEligibleDays = require('../utils/calculateAssignmentEligibleDays');
const { computePartnerBalance, allocatePaidEarnings } = require('../utils/partnerLedger');
const { computeSplit } = require('../utils/placementPricing');

const round2 = (n) => Number(Number(n).toFixed(2));

const getPartnerBalance = async (partnerId) => {
  const [earnings, payouts] = await Promise.all([
    Earning.find({ partner: partnerId }).select('grossAmount adjustments status createdAt').lean(),
    Payout.find({ partner: partnerId, status: { $in: ['paid', 'pending'] } }).select('amount status').lean()
  ]);
  return computePartnerBalance({ earnings, payouts });
};

// Flags earnings as paid once PAID payouts cover them (oldest first), so the earning status the
// partner sees always matches the payouts finance has recorded.
const syncEarningPaidStatus = async (partnerId) => {
  const [earnings, payouts] = await Promise.all([
    Earning.find({ partner: partnerId }).select('grossAmount adjustments status createdAt').lean(),
    Payout.find({ partner: partnerId, status: 'paid' }).select('amount').lean()
  ]);
  const paidTotal = payouts.reduce((sum, payout) => sum + Number(payout.amount || 0), 0);
  const paidIds = new Set(allocatePaidEarnings(earnings, paidTotal));
  const toPaid = earnings.filter((e) => paidIds.has(String(e._id)) && e.status !== 'paid').map((e) => e._id);
  const toPending = earnings.filter((e) => !paidIds.has(String(e._id)) && e.status !== 'pending').map((e) => e._id);
  if (toPaid.length) await Earning.updateMany({ _id: { $in: toPaid } }, { $set: { status: 'paid' } });
  if (toPending.length) await Earning.updateMany({ _id: { $in: toPending } }, { $set: { status: 'pending' } });
};

// Partner money that is already being earned but not yet finalized in the ledger
// (running/paused assignments, or ended ones awaiting finance finalization).
const getAccruedPartnerCost = async ({ partner } = {}) => {
  const filter = { earningGeneratedAt: null, status: { $in: ['running', 'paused', 'stopped', 'completed', 'replaced'] } };
  if (partner) filter.partner = partner;
  const assignments = await Assignment.find(filter).lean();
  if (!assignments.length) return 0;
  const histories = await History.find({ assignment: { $in: assignments.map((a) => a._id) } }).lean();
  const byAssignment = new Map();
  for (const event of histories) {
    const key = String(event.assignment);
    if (!byAssignment.has(key)) byAssignment.set(key, []);
    byAssignment.get(key).push(event);
  }
  let total = 0;
  for (const assignment of assignments) {
    const days = calculateEligibleDays(assignment, byAssignment.get(String(assignment._id)) || []);
    if (!(days > 0)) continue;
    total += assignment.placement && Number.isFinite(Number(assignment.clientDailyCharge))
      ? computeSplit({ eligibleDays: days, clientDailyCharge: assignment.clientDailyCharge, partnerSharePercent: assignment.partnerSharePercent }).partnerAmount
      : days * Number(assignment.partnerDailyRate || 0);
  }
  return round2(total);
};

// Per-assignment live accrual (days run so far x saved rate) for assignments whose earning is not finalized yet.
// scope: { partner } or { client }. Used so a partner/client sees money building up before finance finalizes it.
const getAccruedDetail = async (scope = {}) => {
  const filter = { earningGeneratedAt: null, status: { $in: ['running', 'paused', 'stopped', 'completed', 'replaced'] }, ...scope };
  const assignments = await Assignment.find(filter).populate('vehicle', 'registrationNumber vehicleId').populate('campaign', 'name campaignId').lean();
  if (!assignments.length) return [];
  const histories = await History.find({ assignment: { $in: assignments.map((a) => a._id) } }).lean();
  const byAssignment = new Map();
  for (const event of histories) {
    const key = String(event.assignment);
    if (!byAssignment.has(key)) byAssignment.set(key, []);
    byAssignment.get(key).push(event);
  }
  return assignments.map((a) => {
    const days = calculateEligibleDays(a, byAssignment.get(String(a._id)) || []);
    const priced = a.placement && Number.isFinite(Number(a.clientDailyCharge));
    const split = priced ? computeSplit({ eligibleDays: days, clientDailyCharge: a.clientDailyCharge, partnerSharePercent: a.partnerSharePercent }) : null;
    return {
      assignment: a._id, status: a.status, vehicle: a.vehicle, campaign: a.campaign, placement: a.placement, startAt: a.startAt,
      days,
      dailyRate: Number(a.partnerDailyRate || 0),
      partnerAmount: split ? split.partnerAmount : round2(days * Number(a.partnerDailyRate || 0)),
      clientDailyCharge: priced ? a.clientDailyCharge : null,
      clientCharge: split ? split.clientCharge : null,
      finalized: false
    };
  });
};

module.exports = { getPartnerBalance, syncEarningPaidStatus, getAccruedPartnerCost, getAccruedDetail };
