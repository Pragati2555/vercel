const Model = require('../models/auditLogModel');
const generateId = require('../utils/generateId');

exports.create = async (req, res, next) => {
  try {
    const item = await Model.create(req.body);
    res.status(201).json({ success:true, data:item });
  } catch (error) { next(error); }
};

exports.getAll = async (req, res, next) => {
  try {
    const filter = {};
    if (req.query.status) filter.status = req.query.status;
    if (req.query.client) filter.client = req.query.client;
    if (req.query.partner) filter.partner = req.query.partner;
    if (req.query.vehicle) filter.vehicle = req.query.vehicle;
    if (req.query.campaign) filter.campaign = req.query.campaign;
    if (req.user && req.user.role.startsWith('client_')) filter.client = req.user.client;
    if (req.user && req.user.role === 'partner' && req.user.partner) filter.partner = req.user.partner;
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 20));
    const [items,total] = await Promise.all([
      Model.find(filter).sort({ createdAt:-1 }).skip((page-1)*limit).limit(limit),
      Model.countDocuments(filter)
    ]);
    res.json({ success:true, data:items, pagination:{ page, limit, total, pages:Math.ceil(total/limit) } });
  } catch (error) { next(error); }
};

exports.getOne = async (req, res, next) => {
  try {
    const item = await Model.findById(req.params.id);
    if (!item) return res.status(404).json({ success:false, message:'Record not found' });
    if (req.user && req.user.role.startsWith('client_') && item.client && String(item.client) !== String(req.user.client)) return res.status(404).json({success:false,message:'Record not found'});
    res.json({ success:true, data:item });
  } catch (error) { next(error); }
};

exports.update = async (req, res, next) => {
  try {
    const item = await Model.findByIdAndUpdate(req.params.id, req.body, { new:true, runValidators:true });
    if (!item) return res.status(404).json({ success:false, message:'Record not found' });
    res.json({ success:true, data:item });
  } catch (error) { next(error); }
};

exports.remove = async (_req, res) => {
  res.status(405).json({ success: false, message: 'Audit log entries are immutable records and cannot be deleted; record an adjustment or reversal instead' });
};
