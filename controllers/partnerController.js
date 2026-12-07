const Model = require('../models/partnerModel');
const generateId = require('../utils/generateId');
const User = require('../models/userModel');
const bcrypt = require('bcryptjs');

exports.create = async (req, res, next) => {
  let partner;
  try {
    const { portalEmail, temporaryPassword, ...partnerData } = req.body;
    if (Boolean(portalEmail) !== Boolean(temporaryPassword)) {
      return res.status(400).json({ success: false, message: 'Provide both portal email and temporary password to create partner login' });
    }
    partner = await Model.create({ ...partnerData, partnerId: generateId('PA') });
    if (portalEmail && temporaryPassword) {
      const password = await bcrypt.hash(temporaryPassword, 12);
      const user = await User.create({
        name: partner.name,
        mobile: partner.mobile,
        email: portalEmail,
        password,
        role: 'partner',
        partner: partner._id
      });
      partner.user = user._id;
      await partner.save();
    }
    res.status(201).json({ success:true, data:partner });
  } catch (error) {
    if (partner && !partner.user) await Model.findByIdAndDelete(partner._id);
    next(error);
  }
};

exports.getAll = async (req, res, next) => {
  try {
    const filter = {};
    if (req.query.status) filter.status = req.query.status;
    if (req.user.role === 'partner') filter._id = req.user.partner;
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 20));
    const [items,total] = await Promise.all([
      Model.find(filter).select(req.user.role === 'support_staff' ? '-payoutDetails' : '').sort({ createdAt:-1 }).skip((page-1)*limit).limit(limit),
      Model.countDocuments(filter)
    ]);
    res.json({ success:true, data:items, pagination:{ page, limit, total, pages:Math.ceil(total/limit) } });
  } catch (error) { next(error); }
};

exports.getOne = async (req, res, next) => {
  try {
    const item = await Model.findById(req.params.id).select(req.user.role === 'support_staff' ? '-payoutDetails' : '');
    if (!item) return res.status(404).json({ success:false, message:'Record not found' });
    if (req.user.role === 'partner' && String(item._id) !== String(req.user.partner)) return res.status(404).json({ success: false, message: 'Record not found' });
    res.json({ success:true, data:item });
  } catch (error) { next(error); }
};

exports.update = async (req, res, next) => {
  try {
    const { _id, __v, partnerId, user, createdAt, updatedAt, ...updateData } = req.body;
    if (Object.prototype.hasOwnProperty.call(updateData, 'status')) {
      const allowedStatus = ['pending', 'approved', 'rejected', 'suspended'];
      if (!allowedStatus.includes(updateData.status)) {
        return res.status(400).json({ success: false, message: 'Invalid partner status' });
      }
      if (updateData.status === 'rejected') {
        if (!updateData.rejectionReason?.trim()) {
          return res.status(400).json({ success: false, message: 'Rejection reason is required' });
        }
        updateData.rejectionReason = updateData.rejectionReason.trim();
      } else {
        updateData.rejectionReason = '';
      }
    }
    const item = await Model.findByIdAndUpdate(req.params.id, updateData, { new:true, runValidators:true });
    if (!item) return res.status(404).json({ success:false, message:'Record not found' });
    res.json({ success:true, data:item });
  } catch (error) { next(error); }
};

exports.updateOwnProfile = async (req, res, next) => {
  try {
    const { name, mobile, city = '', operatingArea = '' } = req.body;
    if (typeof name !== 'string' || !name.trim() || name.trim().length > 100
      || typeof mobile !== 'string' || !mobile.trim() || mobile.trim().length > 20
      || typeof city !== 'string' || city.length > 100
      || typeof operatingArea !== 'string' || operatingArea.length > 150) {
      return res.status(400).json({ success: false, message: 'Enter a valid name, mobile number, city, and operating area' });
    }

    const cleanName = name.trim();
    const cleanMobile = mobile.trim();
    const existingUser = await User.findOne({ mobile: cleanMobile, _id: { $ne: req.user._id } }).select('_id');
    if (existingUser) {
      return res.status(409).json({ success: false, message: 'This mobile number is already in use' });
    }

    const partner = await Model.findById(req.user.partner);
    if (!partner) return res.status(404).json({ success: false, message: 'Partner profile not found' });

    const user = await User.findById(req.user._id);
    if (!user) return res.status(404).json({ success: false, message: 'Portal account not found' });

    partner.name = cleanName;
    partner.mobile = cleanMobile;
    partner.city = typeof city === 'string' ? city.trim() : '';
    partner.operatingArea = typeof operatingArea === 'string' ? operatingArea.trim() : '';
    if (req.file) partner.photo = `/uploads/${req.file.filename}`;

    await partner.validate();
    await User.updateOne(
      { _id: req.user._id },
      { $set: { name: cleanName, mobile: cleanMobile } },
      { runValidators: true }
    );
    await partner.save();
    res.json({ success: true, message: 'Partner profile updated successfully', data: partner });
  } catch (error) {
    next(error);
  }
};

exports.remove = async (req, res, next) => {
  try {
    const item = await Model.findByIdAndUpdate(req.params.id, { status: 'suspended' }, { new: true });
    if (!item) return res.status(404).json({ success:false, message:'Record not found' });
    res.json({ success:true, message:'Partner suspended; history retained' });
  } catch (error) { next(error); }
};

exports.updateStatus = async (req, res, next) => {
  try {
    const { status, rejectionReason } = req.body;

    const allowedStatus = [
      "pending",
      "approved",
      "rejected",
      "suspended"
    ];

    if (!allowedStatus.includes(status)) {
      return res.status(400).json({
        success: false,
        message: "Invalid partner status"
      });
    }

    if (status === "rejected" && !rejectionReason?.trim()) {
      return res.status(400).json({
        success: false,
        message: "Rejection reason is required"
      });
    }

    const updateData = { status };

    if (status === "rejected") {
      updateData.rejectionReason = rejectionReason.trim();
    } else {
      updateData.rejectionReason = "";
    }

    const partner = await Model.findByIdAndUpdate(
      req.params.id,
      updateData,
      { new: true, runValidators: true }
    );

    if (!partner) {
      return res.status(404).json({
        success: false,
        message: "Partner not found"
      });
    }

    res.json({
      success: true,
      message: "Partner status updated successfully",
      data: partner
    });

  } catch (error) {
    next(error);
  }
};

