const mongoose = require('mongoose');
const Model = require('../models/earningModel');
const Assignment = require('../models/assignmentModel');
const History = require('../models/adStatusHistoryModel');
const Installation = require('../models/installationModel');
const AuditLog = require('../models/auditLogModel');
const calculateEarning = require('../utils/calculateEarning');
const { computeSplit } = require('../utils/placementPricing');
const calculateAssignmentEligibleDays = require('../utils/calculateAssignmentEligibleDays');

exports.create = async (req, res, next) => {
  const { assignment } = req.body;
  const adjustmentAmount = Number(req.body.adjustments || 0);
  if (!assignment || !mongoose.isValidObjectId(assignment) || !Number.isFinite(adjustmentAmount)) {
    return res.status(400).json({ success: false, message: 'A valid assignment and adjustment are required' });
  }
  if (Object.prototype.hasOwnProperty.call(req.body, 'eligibleDays')) {
    return res.status(400).json({ success: false, message: 'Eligible days are calculated from assignment status history' });
  }

  let session;
  try {
    session = await mongoose.startSession();
    let item;
    await session.withTransaction(async () => {
      const assignmentRecord = await Assignment.findById(assignment).session(session);
      if (!assignmentRecord) throw Object.assign(new Error('Assignment not found'), { status: 404 });
      if (!['stopped', 'completed', 'replaced'].includes(assignmentRecord.status)) {
        throw Object.assign(new Error('Earnings can only be finalized after the assignment ends'), { status: 409 });
      }
      if (!assignmentRecord.endedAt) {
        throw Object.assign(new Error('Assignment end time is required to finalize earnings'), { status: 409 });
      }
      if (assignmentRecord.earningGeneratedAt || await Model.exists({ assignment }).session(session)) {
        throw Object.assign(new Error('An earning ledger entry already exists for this assignment'), { status: 409 });
      }
      const verifiedInstallation = await Installation.exists({
        assignment,
        reviewStatus: 'approved',
        isArchived: { $ne: true }
      }).session(session);
      if (!verifiedInstallation) {
        throw Object.assign(new Error('An approved installation verification is required before earnings can be finalized'), { status: 409 });
      }

      const history = await History.find({ assignment }).sort({ changedAt: 1 }).session(session);
      const days = calculateAssignmentEligibleDays(assignmentRecord, history);
      if (!Number.isFinite(days) || days <= 0) {
        throw Object.assign(new Error('Assignment has no verified running days to earn'), { status: 409 });
      }
      const dailyRate = Number(assignmentRecord.partnerDailyRate);
      const hasPricing = assignmentRecord.placement && Number.isFinite(assignmentRecord.clientDailyCharge);
      const split = hasPricing ? computeSplit({ eligibleDays: days, clientDailyCharge: assignmentRecord.clientDailyCharge, partnerSharePercent: assignmentRecord.partnerSharePercent }) : null;
      // With placement pricing the partner amount is the split result; legacy assignments keep days x rate.
      const grossAmount = split ? split.partnerAmount : calculateEarning({ eligibleDays: days, dailyRate });
      if (grossAmount + adjustmentAmount < 0) {
        throw Object.assign(new Error('Adjustments cannot make the partner earning negative'), { status: 400 });
      }

      const generatedAt = new Date();
      const reservation = await Assignment.updateOne(
        { _id: assignment, status: assignmentRecord.status, earningGeneratedAt: null },
        { $set: { earningGeneratedAt: generatedAt } },
        { session }
      );
      if (reservation.modifiedCount !== 1) {
        throw Object.assign(new Error('An earning ledger entry is already being created'), { status: 409 });
      }

      [item] = await Model.create([{
        assignment: assignmentRecord._id,
        partner: assignmentRecord.partner,
        vehicle: assignmentRecord.vehicle,
        eligibleDays: days,
        dailyRate,
        grossAmount,
        adjustments: adjustmentAmount,
        ...(split ? {
          placement: assignmentRecord.placement, paymentMode: assignmentRecord.paymentMode,
          clientDailyCharge: assignmentRecord.clientDailyCharge, clientCharge: split.clientCharge,
          partnerSharePercent: assignmentRecord.partnerSharePercent, platformSharePercent: assignmentRecord.platformSharePercent,
          partnerAmount: split.partnerAmount, platformAmount: split.platformAmount
        } : {}),
        status: 'pending'
      }], { session });
      await AuditLog.create([{
        user: req.user._id,
        action: 'earning.finalized',
        entity: 'PartnerEarning',
        entityId: String(item._id),
        after: { assignment, eligibleDays: days, dailyRate, grossAmount, adjustments: adjustmentAmount, split }
      }], { session });
    });
    res.status(201).json({ success: true, data: item });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ success: false, message: error.message });
    if (error.code === 20 || error.codeName === 'IllegalOperation') {
      return res.status(503).json({ success: false, message: 'Finalizing earnings requires MongoDB Atlas or a replica set' });
    }
    next(error);
  } finally {
    if (session) await session.endSession();
  }
};

// Partners see their own share only; the client charge and platform margin stay admin-only.
const HIDDEN_FROM_PARTNER = ['clientDailyCharge', 'clientCharge', 'platformSharePercent', 'platformAmount'];
const sanitizeForRole = (user, doc) => {
  if (user.role !== 'partner') return doc;
  const plain = typeof doc.toObject === 'function' ? doc.toObject() : { ...doc };
  for (const key of HIDDEN_FROM_PARTNER) delete plain[key];
  if (plain.assignment && typeof plain.assignment === 'object') for (const key of HIDDEN_FROM_PARTNER) delete plain.assignment[key];
  return plain;
};

exports.getAll = async (req, res, next) => {
  try {
    const filter = {};
    if (req.query.status) filter.status = req.query.status;
    if (req.user.role === 'partner') filter.partner = req.user.partner;
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 20));
    const [items,total] = await Promise.all([
      Model.find(filter).populate('partner', 'name partnerId').populate('vehicle', 'registrationNumber vehicleId').populate('assignment').sort({ createdAt:-1 }).skip((page-1)*limit).limit(limit),
      Model.countDocuments(filter)
    ]);
    res.json({ success:true, data:items.map((item) => sanitizeForRole(req.user, item)), pagination:{ page, limit, total, pages:Math.ceil(total/limit) } });
  } catch (error) { next(error); }
};

exports.getOne = async (req, res, next) => {
  try {
    const item = await Model.findById(req.params.id).populate('partner', 'name partnerId').populate('vehicle', 'registrationNumber vehicleId');
    if (!item) return res.status(404).json({ success:false, message:'Record not found' });
    if (req.user.role === 'partner' && String(item.partner?._id || item.partner) !== String(req.user.partner)) return res.status(404).json({ success: false, message: 'Record not found' });
    res.json({ success:true, data:sanitizeForRole(req.user, item) });
  } catch (error) { next(error); }
};

exports.update = async (_req, res) => {
  res.status(405).json({ success: false, message: 'Earning ledger entries are immutable records; record an adjustment instead' });
};

exports.remove = async (_req, res) => {
  res.status(405).json({ success: false, message: 'Earning ledger entries are immutable records and cannot be deleted; record an adjustment or reversal instead' });
};

// GET /api/earnings/summary  - partner: own totals; finance/admin: ?partner=<id> or every partner's balance.
exports.summary = async (req, res, next) => {
  try {
    const Payout = require('../models/payoutModel');
    const Partner = require('../models/partnerModel');
    const { computePartnerBalance, earningNet } = require('../utils/partnerLedger');
    const requested = req.user.role === 'partner' ? req.user.partner : req.query.partner;
    const filter = requested ? { partner: requested } : {};
    if (requested && !mongoose.isValidObjectId(requested)) return res.status(400).json({ success: false, message: 'Invalid partner' });
    const [earnings, payouts] = await Promise.all([
      Model.find(filter).select('partner grossAmount adjustments status createdAt').lean(),
      Payout.find({ ...filter, status: { $in: ['paid', 'pending'] } }).select('partner amount status').lean()
    ]);
    const group = (rows) => rows.reduce((map, row) => { const key = String(row.partner); (map.get(key) || map.set(key, []).get(key)).push(row); return map; }, new Map());
    const earningsBy = group(earnings);
    const payoutsBy = group(payouts);
    const monthStart = new Date(); monthStart.setUTCDate(1); monthStart.setUTCHours(0, 0, 0, 0);
    const monthKey = (d) => new Date(d).toISOString().slice(0, 7);
    const detail = (partnerId) => {
      const mine = earningsBy.get(partnerId) || [];
      const byMonth = {};
      for (const e of mine) byMonth[monthKey(e.createdAt)] = Number(((byMonth[monthKey(e.createdAt)] || 0) + earningNet(e)).toFixed(2));
      return {
        ...computePartnerBalance({ earnings: mine, payouts: payoutsBy.get(partnerId) || [] }),
        thisMonth: Number(mine.filter((e) => new Date(e.createdAt) >= monthStart).reduce((s, e) => s + earningNet(e), 0).toFixed(2)),
        byMonth: Object.entries(byMonth).sort(([a], [b]) => (a < b ? 1 : -1)).map(([month, earned]) => ({ month, earned }))
      };
    };
    if (requested) {
      const { getAccruedDetail } = require('../services/financeService');
      const live = await getAccruedDetail({ partner: requested });
      const accruedNotFinalized = Number(live.reduce((sum, row) => sum + row.partnerAmount, 0).toFixed(2));
      // A partner only ever sees their own share; the client charge stays internal.
      const liveRows = live.map(({ clientDailyCharge, clientCharge, ...row }) => (req.user.role === 'partner' ? row : { ...row, clientDailyCharge, clientCharge }));
      const recentPayouts = await Payout.find({ partner: requested }).select('amount method transactionReference status paidAt createdAt').sort({ createdAt: -1 }).limit(20).lean();
      return res.json({ success: true, data: { partner: requested, ...detail(String(requested)), accruedNotFinalized, live: liveRows, payouts: recentPayouts } });
    }
    const ids = [...new Set([...earningsBy.keys(), ...payoutsBy.keys()])];
    const partners = await Partner.find({ _id: { $in: ids } }).select('name partnerId').lean();
    const rows = partners.map((p) => ({ partner: p._id, name: p.name, partnerId: p.partnerId, ...detail(String(p._id)) }));
    rows.sort((a, b) => b.payable - a.payable);
    const totals = rows.reduce((t, r) => ({ earned: t.earned + r.earned, paidOut: t.paidOut + r.paidOut, payable: t.payable + r.payable }), { earned: 0, paidOut: 0, payable: 0 });
    res.json({ success: true, data: rows.map(({ byMonth, ...r }) => r), totals: { earned: Number(totals.earned.toFixed(2)), paidOut: Number(totals.paidOut.toFixed(2)), payable: Number(totals.payable.toFixed(2)) } });
  } catch (error) { next(error); }
};
