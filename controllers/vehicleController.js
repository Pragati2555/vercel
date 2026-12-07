const mongoose = require('mongoose');
const Model = require('../models/vehicleModel');
const Partner = require('../models/partnerModel');
const generateId = require('../utils/generateId');
const Assignment = require('../models/assignmentModel');
const AuditLog = require('../models/auditLogModel');

const FIELDS = ['partner', 'registrationNumber', 'city', 'operatingZone', 'photo'];
const pick = (body) => Object.fromEntries(FIELDS.filter((f) => Object.prototype.hasOwnProperty.call(body, f)).map((f) => [f, body[f]]));

exports.create = async (req, res, next) => {
  try {
    const data = pick(req.body);
    if (!data.partner || !mongoose.isValidObjectId(data.partner) || !(await Partner.exists({ _id: data.partner }))) {
      return res.status(400).json({ success: false, message: 'A valid partner owner is required' });
    }
    if (!data.registrationNumber || !String(data.registrationNumber).trim()) return res.status(400).json({ success: false, message: 'Registration number is required' });
    // New vehicles always start available; "assigned" is only ever set by the assignment workflow.
    const item = await Model.create({ ...data, vehicleId: generateId('VH'), status: 'available' });
    await AuditLog.create({ user: req.user._id, action: 'vehicle.created', entity: 'Vehicle', entityId: String(item._id), after: { vehicleId: item.vehicleId, registrationNumber: item.registrationNumber, partner: item.partner } });
    res.status(201).json({ success:true, data:item });
  } catch (error) { next(error); }
};

exports.getAll = async (req, res, next) => {
  try {
    const filter = {};
    if (req.query.status) filter.status = req.query.status;
    if (req.query.partner && req.user.role !== 'partner') filter.partner = req.query.partner;
    if (req.user.role === 'partner') filter.partner = req.user.partner;
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 20));
    const [items,total] = await Promise.all([
      Model.find(filter).populate('partner', 'name partnerId').sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit),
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

exports.update = async (req, res, next) => {
  try {
    const current = await Model.findById(req.params.id);
    if (!current) return res.status(404).json({ success:false, message:'Record not found' });
    const data = pick(req.body);
    const live = await Assignment.exists({ vehicle: current._id, status: { $in: ['scheduled', 'running', 'paused'] } });
    if (live && data.partner && String(data.partner) !== String(current.partner)) {
      return res.status(409).json({ success: false, message: 'Stop or complete the vehicle assignment before changing its partner' });
    }
    if (data.partner && !(await Partner.exists({ _id: data.partner }))) return res.status(400).json({ success: false, message: 'Partner not found' });
    // Status may only be toggled by hand between available / suspended / inactive, and never under a live assignment.
    if (req.body.status !== undefined) {
      if (!['available', 'suspended', 'inactive'].includes(req.body.status)) return res.status(400).json({ success: false, message: 'Status must be available, suspended or inactive; "assigned" is set by assignments' });
      if (live) return res.status(409).json({ success: false, message: 'Stop or complete the vehicle assignment before changing vehicle status' });
      data.status = req.body.status;
    }
    const item = await Model.findByIdAndUpdate(req.params.id, data, { new:true, runValidators:true });
    await AuditLog.create({ user: req.user._id, action: 'vehicle.updated', entity: 'Vehicle', entityId: String(item._id), after: data });
    res.json({ success:true, data:item });
  } catch (error) { next(error); }
};

exports.remove = async (req, res, next) => {
  try {
    const activeAssignment = await Assignment.exists({ vehicle: req.params.id, status: { $in: ['scheduled', 'running', 'paused'] } });
    if (activeAssignment) return res.status(409).json({ success: false, message: 'Stop or complete this vehicle assignment before deactivating the vehicle' });
    const item = await Model.findByIdAndUpdate(req.params.id, { status: 'inactive' }, { new: true });
    if (!item) return res.status(404).json({ success:false, message:'Record not found' });
    res.json({ success:true, message:'Vehicle deactivated; history retained' });
  } catch (error) { next(error); }
};
