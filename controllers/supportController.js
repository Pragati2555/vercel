const Model = require('../models/supportModel');
const generateId = require('../utils/generateId');
const AuditLog = require('../models/auditLogModel');

exports.create = async (req, res, next) => {
  try {
    const payload = {
      category: req.body.category,
      subject: req.body.subject,
      description: req.body.description,
      priority: req.body.priority,
      createdBy: req.user._id,
      ticketNumber: generateId('TK')
    };
    if (req.user.role === 'partner') payload.partner = req.user.partner;
    else if (req.user.role.startsWith('client_')) payload.client = req.user.client;
    else {
      payload.partner = req.body.partner;
      payload.client = req.body.client;
      payload.assignedTo = req.body.assignedTo;
    }
    const item = await Model.create(payload);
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
    if (req.user.role.startsWith('client_')) filter.client = req.user.client;
    if (req.user.role === 'partner') filter.partner = req.user.partner;
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 20));
    const [items,total] = await Promise.all([
      Model.find(filter).populate('client', 'companyName clientId').populate('partner', 'name partnerId mobile').populate('assignedTo', 'name').sort({ createdAt:-1 }).skip((page-1)*limit).limit(limit),
      Model.countDocuments(filter)
    ]);
    res.json({ success:true, data:items, pagination:{ page, limit, total, pages:Math.ceil(total/limit) } });
  } catch (error) { next(error); }
};

exports.getOne = async (req, res, next) => {
  try {
    const item = await Model.findById(req.params.id).populate('client', 'companyName clientId').populate('partner', 'name partnerId mobile');
    if (!item) return res.status(404).json({ success:false, message:'Record not found' });
    if (req.user.role.startsWith('client_') && String(item.client?._id || item.client) !== String(req.user.client)) return res.status(404).json({ success: false, message: 'Record not found' });
    if (req.user.role === 'partner' && String(item.partner?._id || item.partner) !== String(req.user.partner)) return res.status(404).json({ success: false, message: 'Record not found' });
    res.json({ success:true, data:item });
  } catch (error) { next(error); }
};

exports.update = async (req, res, next) => {
  try {
    const update = {};
    for (const field of ['status', 'resolutionNotes', 'assignedTo', 'priority']) {
      if (Object.prototype.hasOwnProperty.call(req.body, field)) update[field] = req.body[field];
    }
    if (!Object.keys(update).length) return res.status(400).json({ success: false, message: 'Provide ticket status, resolution notes, assignee or priority to update' });
    const item = await Model.findByIdAndUpdate(req.params.id, update, { new:true, runValidators:true });
    if (!item) return res.status(404).json({ success:false, message:'Record not found' });
    await AuditLog.create({ user: req.user._id, action: 'support.updated', entity: 'SupportTicket', entityId: String(item._id), after: update });
    res.json({ success:true, data:item });
  } catch (error) { next(error); }
};

exports.remove = async (req, res, next) => {
  try {
    const item = await Model.findByIdAndUpdate(req.params.id, { status: 'closed', resolutionNotes: 'Closed by administrator' }, { new: true });
    if (!item) return res.status(404).json({ success:false, message:'Record not found' });
    await AuditLog.create({ user: req.user._id, action: 'support.closed', entity: 'SupportTicket', entityId: String(item._id), after: { status: item.status } });
    res.json({ success:true, message:'Ticket closed; history retained' });
  } catch (error) { next(error); }
};
