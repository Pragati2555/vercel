
const Model = require('../models/clientUserModel');
const User = require('../models/userModel');
const Client = require('../models/clientModel');

// CREATE CLIENT USER LINK
exports.create = async (req, res) => {
  return res.status(400).json({
    success: false,
    message: 'Please create client users through /api/auth/register'
  });
};

// Client Role to User Role mapping
const roleMap = {
  owner: 'client_owner',
  campaign_manager: 'campaign_manager',
  viewer: 'client_viewer'
};


// ================= GET ALL CLIENT USERS =================
exports.getAll = async (req, res, next) => {
  try {
    const filter = {};

    if (req.query.client) {
      filter.client = req.query.client;
    }

    if (req.user && req.user.role.startsWith('client_')) {
      filter.client = req.user.client;
    }

    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 20));

    const [items, total] = await Promise.all([
      Model.find(filter)
        .populate('client', 'companyName brandName')
        .populate('user', 'name email mobile role isActive')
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


// ================= GET SINGLE CLIENT USER =================
exports.getOne = async (req, res, next) => {
  try {
    const item = await Model.findById(req.params.id)
      .populate('client', 'companyName brandName')
      .populate('user', 'name email mobile role isActive');

    if (!item) {
      return res.status(404).json({
        success: false,
        message: 'Record not found'
      });
    }

    if (
      req.user.role.startsWith('client_') &&
      String(item.client?._id || item.client) !== String(req.user.client)
    ) {
      return res.status(404).json({
        success: false,
        message: 'Record not found'
      });
    }

    res.json({
      success: true,
      data: item
    });

  } catch (error) {
    next(error);
  }
};


// ================= UPDATE CLIENT USER =================
exports.update = async (req, res, next) => {
  try {
    const { clientRole, permissions, client } = req.body;
    const item = await Model.findById(req.params.id);
    if (!item) {
      return res.status(404).json({
        success: false,
        message: 'Client user not found'
      });
    }

    const isClientOwner = req.user.role === 'client_owner';
    if (isClientOwner && String(item.client) !== String(req.user.client)) {
      return res.status(404).json({ success: false, message: 'Client user not found' });
    }

    const targetUser = await User.findById(item.user);
    if (!targetUser) {
      return res.status(404).json({ success: false, message: 'Linked user not found' });
    }

    const selectedRole = clientRole || item.clientRole;
    if (!roleMap[selectedRole]) {
      return res.status(400).json({
        success: false,
        message: 'Invalid client role'
      });
    }

    const selectedClient = client || item.client;
    if (isClientOwner && String(selectedClient) !== String(req.user.client)) {
      return res.status(403).json({ success: false, message: 'You can only manage users in your own client account' });
    }

    const clientExists = await Client.findById(selectedClient);
    if (!clientExists) {
      return res.status(404).json({
        success: false,
        message: 'Client not found'
      });
    }

    const isSelf = String(targetUser._id) === String(req.user._id);
    if (isClientOwner && isSelf && selectedRole !== item.clientRole) {
      return res.status(403).json({ success: false, message: 'You cannot change your own portal role' });
    }

    if (targetUser.isActive && targetUser.role === 'client_owner' && selectedRole !== 'owner') {
      const activeOwners = await User.countDocuments({ client: item.client, role: 'client_owner', isActive: true });
      if (activeOwners <= 1) {
        return res.status(400).json({ success: false, message: 'A client account must retain at least one active owner' });
      }
    }

    const userUpdates = {
      role: roleMap[selectedRole],
      client: selectedClient
    };
    if (Object.prototype.hasOwnProperty.call(req.body, 'name')) {
      userUpdates.name = String(req.body.name || '').trim();
      if (!userUpdates.name) return res.status(400).json({ success: false, message: 'Name is required' });
    }
    if (Object.prototype.hasOwnProperty.call(req.body, 'email')) {
      userUpdates.email = String(req.body.email || '').trim().toLowerCase();
      if (!userUpdates.email) return res.status(400).json({ success: false, message: 'Email is required' });
    }
    if (Object.prototype.hasOwnProperty.call(req.body, 'mobile')) {
      const mobile = String(req.body.mobile || '').trim();
      if (mobile) userUpdates.mobile = mobile;
    }

    const updatedUser = await User.findByIdAndUpdate(
      item.user,
      userUpdates,
      { new: true, runValidators: true }
    );
    if (!updatedUser) {
      return res.status(404).json({
        success: false,
        message: 'Linked user not found'
      });
    }

    item.client = selectedClient;
    item.clientRole = selectedRole;
    item.permissions = !isClientOwner && Array.isArray(permissions)
      ? permissions
      : item.permissions;

    await item.save();

    const updatedItem = await Model.findById(item._id)
      .populate('client', 'companyName brandName')
      .populate('user', 'name email mobile role isActive');

    res.json({
      success: true,
      message: 'Client user updated successfully',
      data: updatedItem
    });

  } catch (error) {
    next(error);
  }
};


// ================= DELETE CLIENT USER =================
exports.remove = async (req, res, next) => {
  try {
    const item = await Model.findById(req.params.id);
    if (!item) {
      return res.status(404).json({
        success: false,
        message: 'Client user not found'
      });
    }

    const isClientOwner = req.user.role === 'client_owner';
    if (isClientOwner && String(item.client) !== String(req.user.client)) {
      return res.status(404).json({ success: false, message: 'Client user not found' });
    }
    if (String(item.user) === String(req.user._id)) {
      return res.status(400).json({ success: false, message: 'You cannot deactivate your own account' });
    }

    const targetUser = await User.findById(item.user);
    if (!targetUser) {
      return res.status(404).json({ success: false, message: 'Linked user not found' });
    }
    if (targetUser.isActive && targetUser.role === 'client_owner') {
      const activeOwners = await User.countDocuments({ client: item.client, role: 'client_owner', isActive: true });
      if (activeOwners <= 1) {
        return res.status(400).json({ success: false, message: 'A client account must retain at least one active owner' });
      }
    }

    const user = await User.findByIdAndUpdate(
      item.user,
      { isActive: false },
      { new: true }
    );
    if (!user) {
      return res.status(404).json({ success: false, message: 'Linked user not found' });
    }

    res.json({
      success: true,
      message: 'Client user deactivated; account and activity history retained'
    });

  } catch (error) {
    next(error);
  }
};
