const mongoose = require('mongoose');
const Assignment = require('../models/assignmentModel');
const Vehicle = require('../models/vehicleModel');
const Campaign = require('../models/campaignModel');
const Creative = require('../models/creativeModel');
const Partner = require('../models/partnerModel');
const Client = require('../models/clientModel');
const History = require('../models/adStatusHistoryModel');
const AuditLog = require('../models/auditLogModel');
const isWithinAssignmentWindow = require('../utils/isWithinAssignmentWindow');
const { computePricing } = require('../utils/placementPricing');

// Placement pricing (preferred) or a legacy explicit partnerDailyRate.
const resolvePricing = (body) => {
  if (body.placement) {
    return computePricing({ placement: body.placement, paymentMode: body.paymentMode, customDailyCharge: body.customDailyCharge, partnerSharePercent: body.partnerSharePercent });
  }
  const rate = Number(body.partnerDailyRate);
  if (body.partnerDailyRate == null || !Number.isFinite(rate) || rate < 0) {
    throw Object.assign(new Error('Provide a placement (back, side, front, under) or a non-negative partnerDailyRate'), { status: 400 });
  }
  return { partnerDailyRate: rate };
};

const createMultipleAssignments = async (req, res, next, vehicleIds) => {
  const { startAt, plannedEndAt, campaign, creative, client } = req.body;
  const start = new Date(startAt);
  const end = plannedEndAt ? new Date(plannedEndAt) : null;
  let pricing;
  try { pricing = resolvePricing(req.body); } catch (error) { return res.status(error.status || 400).json({ success: false, message: error.message }); }
  const rate = pricing.partnerDailyRate;
  if (!creative) {
    return res.status(400).json({ success: false, message: 'Select an active creative for the campaign' });
  }
  if (!client || !campaign || !startAt) {
    return res.status(400).json({ success: false, message: 'client, campaign, creative, vehicles and startAt are required' });
  }
  if (vehicleIds.some((id) => !mongoose.isValidObjectId(id))) {
    return res.status(400).json({ success: false, message: 'Every selected vehicle must have a valid ID' });
  }
  if (new Set(vehicleIds.map(String)).size !== vehicleIds.length) {
    return res.status(400).json({ success: false, message: 'A vehicle can only be selected once' });
  }
  if (Number.isNaN(start.getTime()) || (end && Number.isNaN(end.getTime())) || (end && end <= start) || !Number.isFinite(rate) || rate < 0) {
    return res.status(400).json({ success: false, message: 'Provide valid dates and a non-negative partner daily rate' });
  }

  const session = await mongoose.startSession();
  try {
    let assignments = [];
    await session.withTransaction(async () => {
      const [clientRecord, campaignRecord, creativeRecord, vehicleRecords] = await Promise.all([
        Client.findById(client).select('status').session(session),
        Campaign.findById(campaign).select('client status').session(session),
        Creative.findById(creative).select('campaign isActive').session(session),
        Vehicle.find({ _id: { $in: vehicleIds } }).select('partner status').session(session)
      ]);

      if (!clientRecord || clientRecord.status !== 'active') throw Object.assign(new Error('Selected client is unavailable'), { status: 400 });
      if (!campaignRecord || String(campaignRecord.client) !== String(client)) throw Object.assign(new Error('Campaign does not belong to the selected client'), { status: 400 });
      if (!['active', 'upcoming'].includes(campaignRecord.status)) throw Object.assign(new Error('Campaign must be active or upcoming before assignment'), { status: 400 });
      if (!creativeRecord || String(creativeRecord.campaign) !== String(campaign) || creativeRecord.isActive === false) throw Object.assign(new Error('Creative is not active for the selected campaign'), { status: 400 });
      if (vehicleRecords.length !== vehicleIds.length) throw Object.assign(new Error('One or more selected vehicles were not found'), { status: 404 });
      if (vehicleRecords.some((vehicle) => vehicle.status !== 'available')) throw Object.assign(new Error('One or more selected vehicles are no longer available'), { status: 409 });

      const partnerIds = [...new Set(vehicleRecords.map((vehicle) => String(vehicle.partner)))];
      if (req.body.partner && vehicleRecords.some((vehicle) => String(vehicle.partner) !== String(req.body.partner))) {
        throw Object.assign(new Error('Selected vehicles do not belong to the selected partner'), { status: 400 });
      }
      const approvedPartners = await Partner.countDocuments({ _id: { $in: partnerIds }, status: 'approved' }).session(session);
      if (approvedPartners !== partnerIds.length) throw Object.assign(new Error('Every selected vehicle must belong to an approved partner'), { status: 400 });

      const conflict = await Assignment.exists({
        vehicle: { $in: vehicleIds },
        status: { $in: ['scheduled', 'running', 'paused'] },
        startAt: { $lt: end || new Date('2999-12-31') },
        $or: [{ plannedEndAt: { $gt: start } }, { plannedEndAt: null }]
      }).session(session);
      if (conflict) throw Object.assign(new Error('One or more vehicles have an overlapping active assignment'), { status: 409 });

      const reservation = await Vehicle.updateMany(
        { _id: { $in: vehicleIds }, status: 'available' },
        { $set: { status: 'assigned' } },
        { session }
      );
      if (reservation.modifiedCount !== vehicleIds.length) {
        throw Object.assign(new Error('One or more vehicles are no longer available for assignment'), { status: 409 });
      }

      const vehiclesById = new Map(vehicleRecords.map((vehicle) => [String(vehicle._id), vehicle]));
      const assignmentData = vehicleIds.map((vehicle) => ({
        client,
        campaign,
        creative,
        vehicle,
        partner: vehiclesById.get(String(vehicle)).partner,
        startAt: start,
        plannedEndAt: end,
        partnerDailyRate: rate,
        ...(pricing.placement ? { placement: pricing.placement, paymentMode: pricing.paymentMode, clientDailyCharge: pricing.clientDailyCharge, partnerSharePercent: pricing.partnerSharePercent, platformSharePercent: pricing.platformSharePercent } : {}),
        earningPolicy: req.body.earningPolicy === 'partial_day' ? 'partial_day' : 'calendar_day',
        status: 'scheduled',
        createdBy: req.user._id
      }));
      assignments = await Assignment.create(assignmentData, { session, ordered: true });
      await History.insertMany(assignments.map((assignment) => ({
        assignment: assignment._id,
        newStatus: assignment.status,
        reason: 'Assignment created',
        changedBy: req.user._id
      })), { session });
      await AuditLog.insertMany(assignments.map((assignment) => ({
        user: req.user._id,
        action: 'assignment.created',
        entity: 'Assignment',
        entityId: String(assignment._id),
        after: {
          client,
          campaign,
          creative,
          vehicle: assignment.vehicle,
          partner: assignment.partner,
          startAt: start,
          plannedEndAt: end,
          partnerDailyRate: rate
        }
      })), { session });
    });

    res.status(201).json({ success: true, data: assignments, count: assignments.length });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ success: false, message: error.message });
    if (error.code === 20 || error.codeName === 'IllegalOperation') {
      return res.status(503).json({ success: false, message: 'Multi-vehicle assignment requires MongoDB Atlas or a replica set' });
    }
    next(error);
  } finally {
    await session.endSession();
  }
};

exports.create = async (req, res, next) => {
  let reservedVehicleId;
  let createdAssignment;
  try {
    const vehicleIds = req.body.vehicles;
    if (Array.isArray(vehicleIds) && vehicleIds.length > 0) {
      return await createMultipleAssignments(req, res, next, vehicleIds);
    }
    const vehicle = req.body.vehicle || (Array.isArray(vehicleIds) ? vehicleIds[0] : null);
    const partner = req.body.partner;
    const { startAt, plannedEndAt, campaign, creative, client } = req.body;
    if (!creative) {
      return res.status(400).json({ success: false, message: 'Select an active creative for the campaign' });
    }
    let pricing;
    try { pricing = resolvePricing(req.body); } catch (error) { return res.status(error.status || 400).json({ success: false, message: error.message }); }
    if (!vehicle || !startAt || !campaign || !partner || !client) {
      return res.status(400).json({ success: false, message: 'client, campaign, creative, vehicle, partner and startAt are required' });
    }

    const start = new Date(startAt);
    const end = plannedEndAt ? new Date(plannedEndAt) : null;
    const rate = pricing.partnerDailyRate;
    if (Number.isNaN(start.getTime()) || (end && Number.isNaN(end.getTime())) || (end && end <= start)) {
      return res.status(400).json({ success: false, message: 'Provide valid dates and a non-negative partner daily rate' });
    }

    const [clientRecord, campaignRecord, creativeRecord, vehicleRecord, partnerRecord] = await Promise.all([
      Client.findById(client).select('status'),
      Campaign.findById(campaign).select('client status'),
      Creative.findById(creative).select('campaign isActive'),
      Vehicle.findById(vehicle).select('partner status'),
      Partner.findById(partner).select('status')
    ]);

    if (!clientRecord || clientRecord.status !== 'active') return res.status(400).json({ success: false, message: 'Selected client is unavailable' });
    if (!campaignRecord || String(campaignRecord.client) !== String(client)) return res.status(400).json({ success: false, message: 'Campaign does not belong to the selected client' });
    if (!['active', 'upcoming'].includes(campaignRecord.status)) return res.status(400).json({ success: false, message: 'Campaign must be active or upcoming before assignment' });
    if (!creativeRecord || String(creativeRecord.campaign) !== String(campaign) || creativeRecord.isActive === false) return res.status(400).json({ success: false, message: 'Creative is not active for the selected campaign' });
    if (!vehicleRecord || String(vehicleRecord.partner) !== String(partner) || vehicleRecord.status !== 'available') return res.status(409).json({ success: false, message: 'Selected vehicle is not available for this partner' });
    if (!partnerRecord || partnerRecord.status !== 'approved') return res.status(400).json({ success: false, message: 'Partner must be approved before assignment' });

    const conflict = await Assignment.findOne({
      vehicle,
      status: { $in: ['scheduled', 'running', 'paused'] },
      startAt: { $lt: end || new Date('2999-12-31') },
      $or: [{ plannedEndAt: { $gt: start } }, { plannedEndAt: null }]
    }).select('_id');
    if (conflict) return res.status(409).json({ success: false, message: 'Vehicle already has an overlapping active assignment' });

    const reservation = await Vehicle.updateOne({ _id: vehicle, status: 'available' }, { $set: { status: 'assigned' } });
    if (reservation.modifiedCount !== 1) return res.status(409).json({ success: false, message: 'Vehicle is no longer available for assignment' });
    reservedVehicleId = vehicle;

    createdAssignment = await Assignment.create({
      client,
      campaign,
      creative,
      vehicle,
      partner,
      startAt: start,
      plannedEndAt: end,
      partnerDailyRate: rate,
      ...(pricing.placement ? { placement: pricing.placement, paymentMode: pricing.paymentMode, clientDailyCharge: pricing.clientDailyCharge, partnerSharePercent: pricing.partnerSharePercent, platformSharePercent: pricing.platformSharePercent } : {}),
      earningPolicy: req.body.earningPolicy === 'partial_day' ? 'partial_day' : 'calendar_day',
      status: 'scheduled',
      createdBy: req.user._id
    });
    await History.create({ assignment: createdAssignment._id, newStatus: createdAssignment.status, reason: 'Assignment created', changedBy: req.user._id });
    await AuditLog.create({
      user: req.user._id,
      action: 'assignment.created',
      entity: 'Assignment',
      entityId: String(createdAssignment._id),
      after: { client, campaign, creative, vehicle, partner, startAt: start, plannedEndAt: end, partnerDailyRate: rate }
    });

    res.status(201).json({ success: true, data: createdAssignment });
  } catch (error) {
    if (createdAssignment) {
      try {
        await History.deleteMany({ assignment: createdAssignment._id });
        await Assignment.findByIdAndDelete(createdAssignment._id);
      } catch (cleanupError) {
        console.error('Assignment rollback failed:', cleanupError);
      }
    }
    if (reservedVehicleId) {
      try {
        await Vehicle.updateOne({ _id: reservedVehicleId, status: 'assigned' }, { $set: { status: 'available' } });
      } catch (cleanupError) {
        console.error('Vehicle reservation rollback failed:', cleanupError);
      }
    }
    next(error);
  }
};

exports.getAll = async (req, res, next) => {
  try {
    const filter = {};
    if (req.query.vehicle) filter.vehicle = req.query.vehicle;
    if (req.query.campaign) filter.campaign = req.query.campaign;
    if (req.query.status) filter.status = req.query.status;
    if (req.user.role.startsWith('client_')) filter.client = req.user.client;
    if (req.user.role === 'partner') filter.partner = req.user.partner;
    const partnerFields = req.user.role.startsWith('client_') ? 'name partnerId' : 'name partnerId mobile';
    const data = await Assignment.find(filter)
      .populate('client', 'companyName clientId')
      .populate('campaign', 'campaignId name city startDate endDate')
      .populate('creative', 'title previewUrl')
      .populate('vehicle', 'vehicleId registrationNumber city status gpsStatus')
      .populate('partner', partnerFields)
      .sort({ createdAt: -1 });
    res.json({ success: true, data });
  } catch (error) {
    next(error);
  }
};

exports.updateStatus = async (req, res, next) => {
  try {
    const { status, reason } = req.body;
    const validStatuses = ['scheduled', 'running', 'paused', 'stopped', 'completed', 'replaced'];
    if (!validStatuses.includes(status)) return res.status(400).json({ success: false, message: 'Invalid status' });
    if (!reason || !reason.trim()) return res.status(400).json({ success: false, message: 'A reason is required for status changes' });

    const item = await Assignment.findById(req.params.id);
    if (!item) return res.status(404).json({ success: false, message: 'Assignment not found' });
    const transitions = {
      scheduled: ['running', 'stopped', 'replaced'],
      running: ['paused', 'stopped', 'completed', 'replaced'],
      paused: ['running', 'stopped', 'completed', 'replaced']
    };
    if (!(transitions[item.status] || []).includes(status)) {
      return res.status(409).json({ success: false, message: `Cannot change assignment from ${item.status} to ${status}` });
    }
    if (status === 'running' && !isWithinAssignmentWindow(item)) {
      return res.status(409).json({ success: false, message: 'Assignment can only run within its scheduled dates' });
    }

    const oldStatus = item.status;
    item.status = status;
    item.statusReason = reason.trim();
    if (['stopped', 'completed', 'replaced'].includes(status)) item.endedAt = new Date();
    await item.save();
    await History.create({ assignment: item._id, oldStatus, newStatus: status, reason: reason.trim(), changedBy: req.user._id });
    await AuditLog.create({
      user: req.user._id,
      action: 'assignment.status_changed',
      entity: 'Assignment',
      entityId: String(item._id),
      before: { status: oldStatus },
      after: { status, reason: reason.trim() }
    });

    if (['stopped', 'completed', 'replaced'].includes(status)) {
      const anotherActiveAssignment = await Assignment.exists({
        _id: { $ne: item._id },
        vehicle: item.vehicle,
        status: { $in: ['scheduled', 'running', 'paused'] }
      });
      if (!anotherActiveAssignment) await Vehicle.findByIdAndUpdate(item.vehicle, { status: 'available' });
    }
    res.json({ success: true, data: item });
  } catch (error) {
    next(error);
  }
};
