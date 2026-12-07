const Model = require('../models/payoutModel');
const Partner = require('../models/partnerModel');
const AuditLog = require('../models/auditLogModel');
const { getPartnerBalance, syncEarningPaidStatus } = require('../services/financeService');

exports.create = async (req, res, next) => {
  try {
    const { partner, amount, method, transactionReference, status = 'pending' } = req.body;
    const numericAmount = Number(amount);
    if (!partner || !Number.isFinite(numericAmount) || numericAmount <= 0) return res.status(400).json({ success: false, message: 'Partner and a positive payout amount are required' });
    if (!['pending', 'paid', 'failed'].includes(status)) return res.status(400).json({ success: false, message: 'Invalid payout status' });
    if (status === 'paid' && !transactionReference?.trim()) return res.status(400).json({ success: false, message: 'Transaction reference is required for a paid payout' });
    if (!(await Partner.exists({ _id: partner }))) return res.status(404).json({ success: false, message: 'Partner not found' });
    // A payout can never exceed what the partner has earned and not yet been paid or promised.
    if (status !== 'failed') {
      const balance = await getPartnerBalance(partner);
      if (numericAmount > balance.available + 0.001) {
        return res.status(409).json({ success: false, message: `Payout exceeds the partner's available balance (₹${balance.available})` });
      }
    }
    const item = await Model.create({
      partner,
      amount: numericAmount,
      method,
      transactionReference,
      status,
      paidAt: status === 'paid' ? new Date() : undefined,
      recordedBy: req.user._id
    });
    await AuditLog.create({ user: req.user._id, action: 'payout.created', entity: 'PartnerPayout', entityId: String(item._id), after: { partner, amount: numericAmount, status, transactionReference } });
    if (status === 'paid') await syncEarningPaidStatus(partner);
    res.status(201).json({ success:true, data:item });
  } catch (error) { next(error); }
};

exports.markPaid = async (req, res, next) => {
  try {
    const { method, transactionReference } = req.body;
    if (!method?.trim() || !transactionReference?.trim()) return res.status(400).json({ success: false, message: 'Payment method and transaction reference are required' });
    const item = await Model.findOneAndUpdate(
      { _id: req.params.id, status: 'pending' },
      { $set: { status: 'paid', method: method.trim(), transactionReference: transactionReference.trim(), paidAt: new Date(), recordedBy: req.user._id } },
      { new: true, runValidators: true }
    );
    if (!item) return res.status(404).json({ success: false, message: 'Pending payout not found' });
    await AuditLog.create({ user: req.user._id, action: 'payout.paid', entity: 'PartnerPayout', entityId: String(item._id), after: { status: item.status, method: item.method, transactionReference: item.transactionReference } });
    await syncEarningPaidStatus(item.partner);
    res.json({ success: true, data: item });
  } catch (error) {
    next(error);
  }
};

// Partner balance: earned, paid out, reserved by pending payouts, and what is still payable.
exports.balance = async (req, res, next) => {
  try {
    const partner = req.user.role === 'partner' ? req.user.partner : req.query.partner;
    if (!partner || !require('mongoose').isValidObjectId(partner)) return res.status(400).json({ success: false, message: 'A valid partner is required' });
    res.json({ success: true, data: await getPartnerBalance(partner) });
  } catch (error) { next(error); }
};

exports.getAll = async (req, res, next) => {
  try {
    const filter = {};
    if (req.query.status) filter.status = req.query.status;
    if (req.user.role === 'partner') filter.partner = req.user.partner;
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 20));
    const [items,total] = await Promise.all([
      Model.find(filter).populate('partner', 'name partnerId').sort({ createdAt:-1 }).skip((page-1)*limit).limit(limit),
      Model.countDocuments(filter)
    ]);
    res.json({ success:true, data:items, pagination:{ page, limit, total, pages:Math.ceil(total/limit) } });
  } catch (error) { next(error); }
};

exports.getOne = async (req, res, next) => {
  try {
    const item = await Model.findById(req.params.id).populate('partner', 'name partnerId');
    if (!item) return res.status(404).json({ success:false, message:'Record not found' });
    if (req.user.role === 'partner' && String(item.partner?._id || item.partner) !== String(req.user.partner)) return res.status(404).json({ success: false, message: 'Record not found' });
    res.json({ success:true, data:item });
  } catch (error) { next(error); }
};

