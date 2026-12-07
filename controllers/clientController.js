
const Model = require('../models/clientModel');
const generateId = require('../utils/generateId');
const AuditLog = require('../models/auditLogModel');

// ================= CREATE CLIENT =================
exports.create = async (req, res, next) => {
  try {
    const {
      companyName,
      brandName,
      contactPerson,
      mobile,
      email,
      billingAddress,
      gstin,
      logo,
      status
    } = req.body;

    if (!companyName || !companyName.trim()) {
      return res.status(400).json({
        success: false,
        message: 'Company name is required'
      });
    }

    const item = await Model.create({
      clientId: generateId('CL'),
      companyName,
      brandName,
      contactPerson,
      mobile,
      email,
      billingAddress,
      gstin,
      logo,
      status
    });
    await AuditLog.create({
      user: req.user._id,
      action: 'client.created',
      entity: 'Client',
      entityId: String(item._id),
      after: { clientId: item.clientId, companyName: item.companyName, status: item.status }
    });

    res.status(201).json({
      success: true,
      message: 'Client created successfully',
      data: item
    });

  } catch (error) {
    next(error);
  }
};


// ================= GET ALL CLIENTS =================
exports.getAll = async (req, res, next) => {
  try {
    const filter = {};

    if (req.query.status) {
      filter.status = req.query.status;
    }

    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 20));

    const [items, total] = await Promise.all([
      Model.find(filter)
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit),

      Model.countDocuments(filter)
    ]);

    res.json({
      success: true,
      data: items,
      pagination: {
        page,
        limit,
        total,
        pages: Math.ceil(total / limit)
      }
    });

  } catch (error) {
    next(error);
  }
};


// ================= GET SINGLE CLIENT =================
exports.getOne = async (req, res, next) => {
  try {
    const item = await Model.findById(req.params.id);

    if (!item) {
      return res.status(404).json({
        success: false,
        message: 'Client not found'
      });
    }

    if (req.user.role.startsWith('client_') && String(item._id) !== String(req.user.client)) {
      return res.status(404).json({ success: false, message: 'Client not found' });
    }

    res.json({
      success: true,
      data: item
    });

  } catch (error) {
    next(error);
  }
};


// ================= UPDATE CLIENT =================
exports.update = async (req, res, next) => {
  try {
    const {
      clientId,
      _id,
      __v,
      createdAt,
      ...updateData
    } = req.body;

    const item = await Model.findByIdAndUpdate(
      req.params.id,
      updateData,
      {
        new: true,
        runValidators: true
      }
    );

    if (!item) {
      return res.status(404).json({
        success: false,
        message: 'Client not found'
      });
    }

    await AuditLog.create({
      user: req.user._id,
      action: 'client.updated',
      entity: 'Client',
      entityId: String(item._id),
      after: { companyName: item.companyName, brandName: item.brandName, status: item.status }
    });

    res.json({
      success: true,
      message: 'Client updated successfully',
      data: item
    });

  } catch (error) {
    next(error);
  }
};


// ================= DELETE CLIENT =================
exports.remove = async (req, res, next) => {
  try {
    const item = await Model.findByIdAndUpdate(req.params.id, { status: 'inactive' }, { new: true });

    if (!item) {
      return res.status(404).json({
        success: false,
        message: 'Client not found'
      });
    }

    await AuditLog.create({
      user: req.user._id,
      action: 'client.deactivated',
      entity: 'Client',
      entityId: String(item._id),
      after: { status: item.status }
    });

    res.json({
      success: true,
      message: 'Client deactivated successfully'
    });

  } catch (error) {
    next(error);
  }
};
