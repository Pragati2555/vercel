const fs = require('fs');
const path = require('path');
const Model = require('../models/installationModel');
const Assignment = require('../models/assignmentModel');
const AuditLog = require('../models/auditLogModel');

const isValidLocation = (latitude, longitude) => Number.isFinite(latitude)
  && Number.isFinite(longitude)
  && latitude >= -90 && latitude <= 90
  && longitude >= -180 && longitude <= 180;

const removeUploadedPhoto = async (file) => {
  if (!file?.filename) return;
  try {
    await fs.promises.unlink(path.join(__dirname, '..', 'uploads', file.filename));
  } catch (error) {
    if (error.code !== 'ENOENT') console.error('Installation photo cleanup failed:', error);
  }
};

const rejectInstallation = async (req, res, status, message) => {
  await removeUploadedPhoto(req.file);
  return res.status(status).json({ success: false, message });
};

const canViewRecord = async (user, item) => {
  if (!user.role.startsWith('client_') && user.role !== 'partner') return true;
  const assignment = item.assignment && item.assignment.client
    ? item.assignment
    : await Assignment.findById(item.assignment).select('client partner');
  if (!assignment) return false;
  if (user.role === 'partner') return String(assignment.partner) === String(user.partner);
  return String(assignment.client) === String(user.client);
};

exports.create = async (req, res, next) => {
  let createdItem;
  try {
    const { assignment, latitude, longitude, notes, photoUrl } = req.body;
    const workType = req.body.workType || 'installation';
    if (!['installation', 'replacement'].includes(workType)) {
      return await rejectInstallation(req, res, 400, 'Work type must be installation or replacement');
    }
    if (!assignment) return await rejectInstallation(req, res, 400, 'Assignment is required for installation evidence');

    const assignmentRecord = await Assignment.findById(assignment).select('client partner vehicle status');
    if (!assignmentRecord) return await rejectInstallation(req, res, 404, 'Assignment not found');

    const isPartner = req.user.role === 'partner';
    if (isPartner && String(assignmentRecord.partner) !== String(req.user.partner)) {
      return await rejectInstallation(req, res, 404, 'Assignment not found');
    }
    if (isPartner && !['scheduled', 'running'].includes(assignmentRecord.status)) {
      return await rejectInstallation(req, res, 409, 'Installation evidence is only allowed for a scheduled or running assignment');
    }
    if (isPartner && !req.file) {
      return await rejectInstallation(req, res, 400, 'A photo of the installed cover is required');
    }
    if (!req.file && !String(photoUrl || '').trim()) {
      return await rejectInstallation(req, res, 400, 'An installation evidence photo is required');
    }

    const hasLatitude = latitude !== undefined && latitude !== null && latitude !== '';
    const hasLongitude = longitude !== undefined && longitude !== null && longitude !== '';
    const numericLatitude = Number(latitude);
    const numericLongitude = Number(longitude);
    if (hasLatitude !== hasLongitude || (hasLatitude && !isValidLocation(numericLatitude, numericLongitude))) {
      return await rejectInstallation(req, res, 400, 'Provide valid latitude and longitude together');
    }
    if (isPartner && !hasLatitude) {
      return await rejectInstallation(req, res, 400, 'Location is required with installation evidence');
    }

    let replaces;
    if (workType === 'replacement') {
      const previousInstallation = await Model.findOne({
        vehicle: assignmentRecord.vehicle,
        reviewStatus: 'approved',
        isArchived: { $ne: true }
      }).sort({ installedAt: -1 }).select('_id');
      if (!previousInstallation) {
        return await rejectInstallation(req, res, 409, 'An approved installation record is required before replacement');
      }
      replaces = previousInstallation._id;
    }

    createdItem = await Model.create({
      assignment: assignmentRecord._id,
      vehicle: assignmentRecord.vehicle,
      workType,
      replaces,
      installer: req.user._id,
      photoUrl: req.file ? `/uploads/${req.file.filename}` : String(photoUrl || '').trim() || undefined,
      installedAt: new Date(),
      geoLocation: hasLatitude ? { latitude: numericLatitude, longitude: numericLongitude } : undefined,
      notes: String(notes || '').trim().slice(0, 2000),
      reviewStatus: 'pending'
    });
    await AuditLog.create({
      user: req.user._id,
      action: 'installation.evidence_submitted',
      entity: 'InstallationVerification',
      entityId: String(createdItem._id),
      after: { assignment: createdItem.assignment, vehicle: createdItem.vehicle, workType: createdItem.workType, replaces: createdItem.replaces, reviewStatus: createdItem.reviewStatus }
    });
    res.status(201).json({ success: true, data: createdItem });
  } catch (error) {
    if (createdItem) {
      try {
        await Model.findByIdAndDelete(createdItem._id);
      } catch (cleanupError) {
        console.error('Installation record rollback failed:', cleanupError);
      }
    }
    await removeUploadedPhoto(req.file);
    next(error);
  }
};

exports.getAll = async (req, res, next) => {
  try {
    const filter = { isArchived: { $ne: true } };
    const reviewStatus = req.query.reviewStatus || req.query.status;
    if (reviewStatus) filter.reviewStatus = reviewStatus;
    if (req.query.assignment) filter.assignment = req.query.assignment;

    if (req.user.role.startsWith('client_')) {
      const assignmentIds = await Assignment.find({ client: req.user.client }).distinct('_id');
      filter.assignment = { $in: assignmentIds };
    } else if (req.user.role === 'partner') {
      const assignmentIds = await Assignment.find({ partner: req.user.partner }).distinct('_id');
      filter.assignment = { $in: assignmentIds };
    }

    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 20));
    const [items, total] = await Promise.all([
      Model.find(filter)
        .populate({ path: 'assignment', select: 'campaign status startAt plannedEndAt' })
        .populate('vehicle', 'registrationNumber vehicleId')
        .populate('replaces', 'workType installedAt reviewStatus')
        .populate('installer', 'name')
        .populate('reviewedBy', 'name')
        .sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit),
      Model.countDocuments(filter)
    ]);
    res.json({ success: true, data: items, pagination: { page, limit, total, pages: Math.ceil(total / limit) } });
  } catch (error) {
    next(error);
  }
};

exports.getOne = async (req, res, next) => {
  try {
    const item = await Model.findById(req.params.id)
      .populate({ path: 'assignment', select: 'client partner campaign status startAt plannedEndAt' })
      .populate('vehicle', 'registrationNumber vehicleId')
      .populate('replaces', 'workType installedAt reviewStatus')
      .populate('installer', 'name')
      .populate('reviewedBy', 'name');
    if (!item || !(await canViewRecord(req.user, item))) {
      return res.status(404).json({ success: false, message: 'Record not found' });
    }
    res.json({ success: true, data: item });
  } catch (error) {
    next(error);
  }
};

exports.update = async (req, res, next) => {
  try {
    const { reviewStatus, reviewNotes } = req.body;
    if (!['approved', 'rejected'].includes(reviewStatus)) {
      return res.status(400).json({ success: false, message: 'Review status must be approved or rejected' });
    }
    const notes = String(reviewNotes || '').trim().slice(0, 2000);
    if (reviewStatus === 'rejected' && !notes) {
      return res.status(400).json({ success: false, message: 'A reason is required when rejecting installation evidence' });
    }

    const item = await Model.findOneAndUpdate(
      { _id: req.params.id, isArchived: { $ne: true }, reviewStatus: { $in: ['pending', null] } },
      { $set: { reviewStatus, reviewNotes: notes, reviewedBy: req.user._id, reviewedAt: new Date() } },
      { new: true, runValidators: true }
    );
    if (!item) return res.status(404).json({ success: false, message: 'Pending installation evidence not found' });
    await AuditLog.create({
      user: req.user._id,
      action: 'installation.evidence_reviewed',
      entity: 'InstallationVerification',
      entityId: String(item._id),
      after: { reviewStatus, reviewNotes: notes }
    });
    res.json({ success: true, data: item });
  } catch (error) {
    next(error);
  }
};

exports.remove = async (req, res, next) => {
  try {
    const item = await Model.findOneAndUpdate(
      { _id: req.params.id, isArchived: { $ne: true } },
      { $set: { isArchived: true } },
      { new: true }
    );
    if (!item) return res.status(404).json({ success: false, message: 'Record not found' });
    await AuditLog.create({
      user: req.user._id,
      action: 'installation.evidence_archived',
      entity: 'InstallationVerification',
      entityId: String(item._id),
      after: { isArchived: true }
    });
    res.json({ success: true, message: 'Installation record archived; evidence retained in history' });
  } catch (error) {
    next(error);
  }
};
