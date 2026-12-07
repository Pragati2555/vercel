const mongoose = require('mongoose');
const Model = require('../models/gpsLocationModel');
const Vehicle = require('../models/vehicleModel');
const Assignment = require('../models/assignmentModel');

const isClient = (user) => user.role.startsWith('client_');
const assignmentEnd = (assignment) => {
  const end = assignment.endedAt || assignment.plannedEndAt || new Date();
  return new Date(Math.min(new Date(end).getTime(), Date.now()));
};

const canViewLocation = async (user, location) => {
  if (user.role === 'partner') return String(location.partner) === String(user.partner);
  if (!isClient(user)) return true;
  const assignments = await Assignment.find({
    client: user.client,
    vehicle: location.vehicle,
    startAt: { $lte: location.recordedAt }
  }).select('startAt plannedEndAt endedAt');
  return assignments.some((assignment) => location.recordedAt <= assignmentEnd(assignment));
};

exports.create = async (req, res, next) => {
  try {
    const latitude = Number(req.body.latitude);
    const longitude = Number(req.body.longitude);
    const accuracy = req.body.accuracy == null ? undefined : Number(req.body.accuracy);
    const speed = req.body.speed == null ? undefined : Number(req.body.speed);
    const vehicleReference = req.body.vehicle || req.body.vehicleId;
    if (!vehicleReference || req.body.latitude == null || req.body.longitude == null || !Number.isFinite(latitude) || !Number.isFinite(longitude) || latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) {
      return res.status(400).json({ success:false, message:'vehicleId, latitude and longitude are required; coordinates must be valid' });
    }
    if (req.body.vehicle && !mongoose.isValidObjectId(req.body.vehicle)) {
      return res.status(400).json({ success: false, message: 'vehicle must be a valid MongoDB vehicle ID' });
    }
    if ((accuracy !== undefined && (!Number.isFinite(accuracy) || accuracy < 0)) || (speed !== undefined && (!Number.isFinite(speed) || speed < 0))) {
      return res.status(400).json({ success: false, message: 'GPS accuracy and speed must be non-negative numbers' });
    }
    let vehicle;
    const publicVehicleId = String(req.body.vehicleId || '').trim();
    const vehicleQuery = req.body.vehicle
      ? { _id: req.body.vehicle }
      : mongoose.isValidObjectId(publicVehicleId)
        ? { _id: publicVehicleId }
        : { vehicleId: publicVehicleId.toUpperCase() };
    if (req.user.role === 'partner') {
      vehicle = await Vehicle.findOne(vehicleQuery).select('partner');
      if (!vehicle || String(vehicle.partner) !== String(req.user.partner)) {
        return res.status(403).json({ success: false, message: 'A partner can only upload GPS for their own vehicle' });
      }
      const now = new Date();
      const activeAssignment = await Assignment.exists({
        vehicle: vehicle._id,
        partner: req.user.partner,
        status: 'running',
        startAt: { $lte: now },
        $and: [
          { $or: [{ plannedEndAt: null }, { plannedEndAt: { $gt: now } }] },
          { $or: [{ endedAt: null }, { endedAt: { $gt: now } }] }
        ]
      });
      if (!activeAssignment) return res.status(403).json({ success: false, message: 'GPS sharing is available only for a currently running vehicle assignment' });
    } else {
      vehicle = await Vehicle.findOne(vehicleQuery).select('partner');
      if (!vehicle) return res.status(404).json({ success: false, message: 'Vehicle not found' });
    }
    const recordedAt = new Date();
    const item = await Model.create({
      vehicle: vehicle._id,
      partner: vehicle.partner,
      location: { type: 'Point', coordinates: [longitude, latitude] },
      accuracy,
      speed,
      recordedAt
    });
    await Vehicle.updateOne({ _id: vehicle._id }, { $set: { gpsStatus: 'online', lastGpsAt: recordedAt } });
    res.status(201).json({ success:true, data:item });
  } catch (error) { next(error); }
};

exports.getAll = async (req, res, next) => {
  try {
    const filter = {};
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 20));
    const from = req.query.from ? new Date(req.query.from) : null;
    const to = req.query.to ? new Date(req.query.to) : null;
    if ((from && Number.isNaN(from.getTime())) || (to && Number.isNaN(to.getTime())) || (from && to && from > to)) {
      return res.status(400).json({ success: false, message: 'Invalid GPS date range' });
    }
    if (from || to) {
      filter.recordedAt = {};
      if (from) filter.recordedAt.$gte = from;
      if (to) filter.recordedAt.$lte = to;
    }
    if (req.query.vehicle) filter.vehicle = req.query.vehicle;

    if (isClient(req.user)) {
      const assignmentFilter = { client: req.user.client };
      if (req.query.vehicle) assignmentFilter.vehicle = req.query.vehicle;
      if (from || to) {
        assignmentFilter.startAt = { $lte: to || new Date() };
        assignmentFilter.$or = [
          { plannedEndAt: { $gte: from || new Date(0) } },
          { plannedEndAt: null }
        ];
      }
      const assignments = await Assignment.find(assignmentFilter).select('vehicle startAt plannedEndAt endedAt');
      if (req.query.vehicle && !assignments.length) {
        return res.status(404).json({ success: false, message: 'Vehicle is not assigned to this client account' });
      }
      const allowedVehicles = [...new Set(assignments.map((item) => String(item.vehicle)))];
      if (!allowedVehicles.length) {
        return res.json({ success: true, data: [], pagination: { page, limit, total: 0, pages: 0 } });
      }
      filter.vehicle = { $in: allowedVehicles };
      const campaignWindows = assignments.map((assignment) => ({
        vehicle: assignment.vehicle,
        recordedAt: {
          $gte: assignment.startAt,
          $lte: assignmentEnd(assignment)
        }
      }));
      filter.$and = [{ $or: campaignWindows }];
    } else if (req.user.role === 'partner') {
      filter.partner = req.user.partner;
    }

    const [items,total] = await Promise.all([
      Model.find(filter).populate('vehicle', 'vehicleId registrationNumber').populate('partner', 'name partnerId').sort({ recordedAt:-1 }).skip((page-1)*limit).limit(limit),
      Model.countDocuments(filter)
    ]);
    res.json({ success:true, data:items, pagination:{ page, limit, total, pages:Math.ceil(total/limit) } });
  } catch (error) { next(error); }
};

exports.getOne = async (req, res, next) => {
  try {
    const item = await Model.findById(req.params.id).populate('vehicle', 'vehicleId registrationNumber');
    if (!item) return res.status(404).json({ success:false, message:'Record not found' });
    if (!(await canViewLocation(req.user, item))) return res.status(404).json({ success: false, message: 'Record not found' });
    res.json({ success:true, data:item });
  } catch (error) { next(error); }
};

exports.update = async (_req, res) => {
  res.status(405).json({ success: false, message: 'GPS location logs are immutable records and cannot be edited' });
};

exports.remove = async (_req, res) => {
  res.status(405).json({ success: false, message: 'GPS location logs are immutable records and cannot be deleted; record an adjustment or reversal instead' });
};
