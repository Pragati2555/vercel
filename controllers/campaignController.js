const mongoose = require('mongoose');
const Model = require('../models/campaignModel');
const Client = require('../models/clientModel');
const Assignment = require('../models/assignmentModel');
const Invoice = require('../models/invoiceModel');
const generateId = require('../utils/generateId');
const AuditLog = require('../models/auditLogModel');

const FIELDS = ['name', 'description', 'objective', 'city', 'targetAreas', 'startDate', 'endDate', 'budget', 'billingModel', 'clientRate', 'partnerDailyRate', 'status'];
const pick = (body) => Object.fromEntries(FIELDS.filter((f) => Object.prototype.hasOwnProperty.call(body, f)).map((f) => [f, body[f]]));
const invalid = (res, message) => res.status(400).json({ success: false, message });

const validate = (data, current = {}) => {
  const merged = { ...current, ...data };
  if (data.name !== undefined && !String(data.name).trim()) return 'Campaign name is required';
  for (const key of ['budget', 'clientRate', 'partnerDailyRate']) {
    if (data[key] !== undefined && data[key] !== null && data[key] !== '' && (!Number.isFinite(Number(data[key])) || Number(data[key]) < 0)) return `${key} must be a non-negative number`;
  }
  if (merged.startDate && merged.endDate && new Date(merged.endDate) < new Date(merged.startDate)) return 'Campaign end date cannot be before the start date';
  return null;
};

exports.create = async (req, res, next) => {
  try {
    const { client } = req.body;
    if (!client || !mongoose.isValidObjectId(client) || !(await Client.exists({ _id: client }))) return invalid(res, 'A valid client is required');
    const data = pick(req.body);
    if (!data.name || !String(data.name).trim()) return invalid(res, 'Campaign name is required');
    const problem = validate(data);
    if (problem) return invalid(res, problem);
    const item = await Model.create({ ...data, client, campaignId: generateId('CA') });
    await AuditLog.create({ user: req.user._id, action: 'campaign.created', entity: 'Campaign', entityId: String(item._id), after: { client: item.client, name: item.name, status: item.status } });
    res.status(201).json({ success:true, data:item });
  } catch (error) { next(error); }
};

exports.getAll = async (req, res, next) => {
  try {
    const filter = {};
    if (req.query.status) filter.status = req.query.status;
    if (req.query.client) filter.client = req.query.client;
    if (req.user && req.user.role.startsWith('client_')) filter.client = req.user.client;
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 20));
    // Partner rate and budget terms are internal; clients only see their own campaign facts.
    const select = req.user.role.startsWith('client_') ? '-partnerDailyRate' : '';
    const [items,total] = await Promise.all([
      Model.find(filter).select(select).populate('client', 'companyName clientId').sort({ createdAt:-1 }).skip((page-1)*limit).limit(limit),
      Model.countDocuments(filter)
    ]);
    res.json({ success:true, data:items, pagination:{ page, limit, total, pages:Math.ceil(total/limit) } });
  } catch (error) { next(error); }
};

exports.getOne = async (req, res, next) => {
  try {
    const select = req.user.role.startsWith('client_') ? '-partnerDailyRate' : '';
    const item = await Model.findById(req.params.id).select(select).populate('client', 'companyName clientId');
    if (!item) return res.status(404).json({ success:false, message:'Record not found' });
    if (req.user && req.user.role.startsWith('client_') && item.client && String(item.client._id || item.client) !== String(req.user.client)) return res.status(404).json({success:false,message:'Record not found'});
    res.json({ success:true, data:item });
  } catch (error) { next(error); }
};

exports.update = async (req, res, next) => {
  try {
    const current = await Model.findById(req.params.id).lean();
    if (!current) return res.status(404).json({ success:false, message:'Record not found' });
    const data = pick(req.body);
    const problem = validate(data, current);
    if (problem) return invalid(res, problem);
    // The owning client can never change once assignments or invoices exist; that would leak history across tenants.
    if (req.body.client && String(req.body.client) !== String(current.client)) {
      const [hasAssignments, hasInvoices] = await Promise.all([Assignment.exists({ campaign: current._id }), Invoice.exists({ campaign: current._id })]);
      if (hasAssignments || hasInvoices) return res.status(409).json({ success: false, message: 'A campaign with assignments or invoices cannot be moved to another client' });
      if (!(await Client.exists({ _id: req.body.client }))) return invalid(res, 'Client not found');
      data.client = req.body.client;
    }
    const item = await Model.findByIdAndUpdate(req.params.id, data, { new:true, runValidators:true });
    await AuditLog.create({ user: req.user._id, action: 'campaign.updated', entity: 'Campaign', entityId: String(item._id), before: pick(current), after: data });
    res.json({ success:true, data:item });
  } catch (error) { next(error); }
};

exports.remove = async (req, res, next) => {
  try {
    const item = await Model.findByIdAndUpdate(req.params.id, { status: 'cancelled' }, { new: true });
    if (!item) return res.status(404).json({ success:false, message:'Record not found' });
    await AuditLog.create({ user: req.user._id, action: 'campaign.cancelled', entity: 'Campaign', entityId: String(item._id), after: { status: 'cancelled' } });
    res.json({ success:true, message:'Campaign cancelled; history retained' });
  } catch (error) { next(error); }
};
