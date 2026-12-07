const Model = require('../models/notificationModel');
const User = require('../models/userModel');
const sendPushNotification = require('../services/pushNotificationService');

const serializeNotification = (item) => ({
  ...item.toObject(),
  id: String(item._id)
});

exports.create = async (req, res, next) => {
  try {
    const recipient = String(req.body.recipient || '');
    const title = String(req.body.title || '').trim();
    const message = String(req.body.message || '').trim();
    const type = String(req.body.type || 'general').trim();
    const data = req.body.data;
    if (!recipient || !title || !message || title.length > 120 || message.length > 2000 || type.length > 40) {
      return res.status(400).json({ success: false, message: 'A recipient, title (up to 120 characters) and message (up to 2000 characters) are required' });
    }
    if (data != null && (typeof data !== 'object' || Array.isArray(data))) {
      return res.status(400).json({ success: false, message: 'Notification data must be an object' });
    }
    if (!(await User.exists({ _id: recipient, isActive: true }))) {
      return res.status(404).json({ success: false, message: 'Active notification recipient not found' });
    }

    const item = await Model.create({ recipient, title, message, type, data, pushStatus: 'pending' });
    let delivery;
    try {
      delivery = await sendPushNotification(recipient, item);
      await Model.updateOne(
        { _id: item._id },
        { $set: { pushStatus: delivery.status, pushError: delivery.message } }
      );
      item.pushStatus = delivery.status;
    } catch (error) {
      console.error('Push notification delivery failed:', error);
      delivery = { status: 'failed', message: 'Notification was saved, but push delivery failed' };
      await Model.updateOne(
        { _id: item._id },
        { $set: { pushStatus: 'failed', pushError: error.message } }
      );
      item.pushStatus = 'failed';
    }
    res.status(201).json({ success: true, data: serializeNotification(item), delivery });
  } catch (error) { next(error); }
};

exports.getAll = async (req, res, next) => {
  try {
    const filter = {};
    if (!['super_admin', 'operations_admin', 'finance_admin', 'support_staff'].includes(req.user.role)) filter.recipient = req.user._id;
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 20));
    const [items,total] = await Promise.all([
      Model.find(filter).populate('recipient', 'name email').sort({ createdAt:-1 }).skip((page-1)*limit).limit(limit),
      Model.countDocuments(filter)
    ]);
    res.json({ success:true, data:items.map(serializeNotification), pagination:{ page, limit, total, pages:Math.ceil(total/limit) } });
  } catch (error) { next(error); }
};

exports.getOne = async (req, res, next) => {
  try {
    const item = await Model.findById(req.params.id);
    if (!item) return res.status(404).json({ success:false, message:'Record not found' });
    if (!['super_admin', 'operations_admin', 'finance_admin', 'support_staff'].includes(req.user.role) && String(item.recipient) !== String(req.user._id)) return res.status(404).json({ success: false, message: 'Record not found' });
    res.json({ success:true, data:serializeNotification(item) });
  } catch (error) { next(error); }
};

exports.update = async (req, res, next) => {
  try {
    const item = await Model.findByIdAndUpdate(req.params.id, req.body, { new:true, runValidators:true });
    if (!item) return res.status(404).json({ success:false, message:'Record not found' });
    res.json({ success:true, data:item });
  } catch (error) { next(error); }
};

exports.remove = async (req, res, next) => {
  try {
    const item = await Model.findByIdAndDelete(req.params.id);
    if (!item) return res.status(404).json({ success:false, message:'Record not found' });
    res.json({ success:true, message:'Record deleted' });
  } catch (error) { next(error); }
};
