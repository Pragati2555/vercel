
const User = require('../models/userModel');
const Client = require('../models/clientModel');
const ClientUser = require('../models/clientUserModel');
const Partner = require('../models/partnerModel');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const fs = require('fs');
const path = require('path');
const { admin, firebaseApp } = require('../config/firebase');

const createAuthToken = (user) => jwt.sign(
  { id: user._id, role: user.role, tokenVersion: user.tokenVersion || 0 },
  process.env.JWT_SECRET,
  { expiresIn: process.env.JWT_EXPIRES_IN || '7d' }
);

const serializeAuthUser = (user) => ({
  id: user._id,
  name: user.name,
  email: user.email,
  mobile: user.mobile,
  photo: user.photo,
  role: user.role,
  client: user.client,
  partner: user.partner
});

const discardUploadedPhoto = async (req) => {
  if (!req.file?.filename) return;
  try {
    await fs.promises.unlink(path.join(__dirname, '..', 'uploads', req.file.filename));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
};

const isPartnerApproved = async (user) => {
  if (user.role !== 'partner') return true;
  const partner = user.partner ? await Partner.findById(user.partner).select('status') : null;
  return Boolean(partner && partner.status === 'approved');
};

const getPhoneLookupValues = (verifiedPhone) => {
  const digits = verifiedPhone.replace(/\D/g, '');
  const countryCode = String(process.env.PHONE_DEFAULT_COUNTRY_CODE || '+91').replace(/\D/g, '');
  const normalizedPhone = `+${digits}`;
  const values = [normalizedPhone, digits];
  if (countryCode && digits.startsWith(countryCode)) {
    const localNumber = digits.slice(countryCode.length);
    if (localNumber.length === 10) values.push(localNumber);
  }
  return [...new Set(values)];
};

// ================= REGISTER USER =================
exports.register = async (req, res, next) => {
  let createdUser = null;

  try {
    const { name, email, mobile, password, role, client } = req.body;

    // Required fields
    if (!password || (!email && !mobile)) {
      return res.status(400).json({
        success: false,
        message: 'Password and email or mobile are required'
      });
    }

    // First admin registration
    if (!req.user) {
      if (role !== 'super_admin') {
        return res.status(403).json({
          success: false,
          message: 'Not allowed'
        });
      }

      const hash = await bcrypt.hash(password, 12);

      const user = await User.create({
        name,
        email,
        mobile,
        password: hash,
        role: 'super_admin'
      });

      return res.status(201).json({
        success: true,
        message: 'First admin created successfully',
        data: {
          id: user._id,
          name: user.name,
          role: user.role
        }
      });
    }

    // Only authorized admins can create users
    const adminRoles = ['super_admin', 'operations_admin'];

    if (!adminRoles.includes(req.user.role)) {
      return res.status(403).json({
        success: false,
        message: 'Not allowed'
      });
    }

    const clientRoles = [
      'client_owner',
      'campaign_manager',
      'client_viewer'
    ];

    const allowedAdminRoles = [
      'super_admin',
      'operations_admin',
      'finance_admin',
      'support_staff'
    ];

    // Validate requested role
    if (
      !clientRoles.includes(role) &&
      !allowedAdminRoles.includes(role)
    ) {
      return res.status(400).json({
        success: false,
        message: 'Invalid role'
      });
    }

    // Only super_admin can create another admin account
    if (
      allowedAdminRoles.includes(role) &&
      req.user.role !== 'super_admin'
    ) {
      return res.status(403).json({
        success: false,
        message: 'Only super admin can create admin accounts'
      });
    }

    // Client user creation
    if (clientRoles.includes(role)) {
      if (!client) {
        return res.status(400).json({
          success: false,
          message: 'Client ID is required'
        });
      }

      const clientExists = await Client.findById(client);

      if (!clientExists) {
        return res.status(404).json({
          success: false,
          message: 'Client not found'
        });
      }
    }

    // Hash password
    const hash = await bcrypt.hash(password, 12);

    // Create User account
    createdUser = await User.create({
      name,
      email,
      mobile,
      password: hash,
      role,
      client: clientRoles.includes(role) ? client : null
    });

    // Link Client User with Client
    if (clientRoles.includes(role)) {
      const clientRoleMap = {
        client_owner: 'owner',
        campaign_manager: 'campaign_manager',
        client_viewer: 'viewer'
      };

      await ClientUser.create({
        client: createdUser.client,
        user: createdUser._id,
        clientRole: clientRoleMap[role],
        permissions: []
      });
    }

    return res.status(201).json({
      success: true,
      message: clientRoles.includes(role)
        ? 'Client user created successfully'
        : 'Admin user created successfully',
      data: {
        id: createdUser._id,
        name: createdUser.name,
        email: createdUser.email,
        mobile: createdUser.mobile,
        role: createdUser.role,
        client: createdUser.client
      }
    });

  } catch (error) {
    // If ClientUser creation fails, remove the newly created User
    if (createdUser) {
      await User.findByIdAndDelete(createdUser._id).catch(() => {});
    }

    next(error);
  }
};


// ================= LOGIN USER =================
exports.login = async (req, res, next) => {
  try {
    const { email, mobile, password } = req.body;

    const user = await User.findOne(
      email
        ? { email: email.toLowerCase() }
        : { mobile }
    ).select('+password +tokenVersion');

    if (
      !user ||
      !user.isActive ||
      !(await bcrypt.compare(password || '', user.password))
    ) {
      return res.status(401).json({
        success: false,
        message: 'Invalid login details'
      });
    }

    if (!(await isPartnerApproved(user))) {
      return res.status(403).json({ success: false, message: 'Partner account is pending admin approval' });
    }

    res.json({ success: true, token: createAuthToken(user), user: serializeAuthUser(user) });

  } catch (error) {
    next(error);
  }
};

exports.otpLogin = async (req, res, next) => {
  const idToken = typeof req.body.idToken === 'string' ? req.body.idToken.trim() : '';
  if (!idToken) return res.status(400).json({ success: false, message: 'Firebase phone-auth ID token is required' });
  if (!firebaseApp) return res.status(503).json({ success: false, message: 'Firebase Authentication is not configured' });

  try {
    let decodedToken;
    try {
      decodedToken = await admin.auth(firebaseApp).verifyIdToken(idToken, true);
    } catch (error) {
      if (String(error.code || '').startsWith('auth/')) {
        return res.status(401).json({ success: false, message: 'Phone verification token is invalid or expired' });
      }
      throw error;
    }

    const verifiedPhone = decodedToken.phone_number;
    if (!verifiedPhone) return res.status(401).json({ success: false, message: 'Verified phone number is missing from the token' });
    const users = await User.find({
      mobile: { $in: getPhoneLookupValues(verifiedPhone) },
      isActive: true
    }).select('+tokenVersion');
    if (!users.length) return res.status(401).json({ success: false, message: 'No active account is registered with this phone number' });
    if (users.length > 1) return res.status(409).json({ success: false, message: 'Phone number matches multiple accounts; contact an administrator' });

    const user = users[0];
    if (!(await isPartnerApproved(user))) {
      return res.status(403).json({ success: false, message: 'Partner account is pending admin approval' });
    }
    res.json({ success: true, token: createAuthToken(user), user: serializeAuthUser(user) });
  } catch (error) {
    next(error);
  }
};


// ================= LOGOUT / SESSION REVOCATION =================
exports.logout = async (req, res, next) => {
  try {
    // Bumping tokenVersion invalidates every token issued earlier (see authMiddleware).
    await User.updateOne({ _id: req.user._id }, { $inc: { tokenVersion: 1 }, $set: { pushTokens: [] } });
    res.json({ success: true, message: 'Signed out; existing sessions revoked' });
  } catch (error) {
    next(error);
  }
};

// ================= GET LOGGED IN USER =================
exports.me = async (req, res) => {
  res.json({
    success: true,
    user: req.user
  });
};

exports.updateOwnProfile = async (req, res, next) => {
  let saved = false;
  const reject = async (status, message) => {
    await discardUploadedPhoto(req);
    return res.status(status).json({ success: false, message });
  };

  try {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    const mobile = typeof body.mobile === 'string' ? body.mobile.trim() : '';
    if (!name || name.length > 100 || mobile.length > 20) {
      return await reject(400, 'Enter a valid name and mobile number');
    }

    if (mobile) {
      const existingUser = await User.findOne({ mobile, _id: { $ne: req.user._id } }).select('_id');
      if (existingUser) return await reject(409, 'This mobile number is already in use');
    }

    const user = await User.findById(req.user._id);
    if (!user || !user.isActive) return await reject(404, 'Active user not found');

    user.name = name;
    user.mobile = mobile || undefined;
    if (req.file) user.photo = `/uploads/${req.file.filename}`;
    await user.save();
    saved = true;

    return res.json({
      success: true,
      message: 'Profile updated successfully',
      data: serializeAuthUser(user)
    });
  } catch (error) {
    if (req.file && !saved) {
      try {
        await discardUploadedPhoto(req);
      } catch (cleanupError) {
        return next(cleanupError);
      }
    }
    if (error.code === 11000 && error.keyPattern?.mobile) {
      return res.status(409).json({ success: false, message: 'This mobile number is already in use' });
    }
    next(error);
  }
};

exports.updateCredentials = async (req, res, next) => {
  try {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const hasEmail = Object.prototype.hasOwnProperty.call(body, 'email');
    const hasNewPassword = Object.prototype.hasOwnProperty.call(body, 'newPassword');
    const { currentPassword, newPassword, confirmPassword } = body;

    if (typeof currentPassword !== 'string' || !currentPassword) {
      return res.status(400).json({ success: false, message: 'Current password is required' });
    }
    if (!hasEmail && !hasNewPassword) {
      return res.status(400).json({ success: false, message: 'Provide a new email address or password' });
    }

    let email;
    if (hasEmail) {
      if (typeof body.email !== 'string') {
        return res.status(400).json({ success: false, message: 'Provide a valid email address' });
      }
      email = body.email.trim().toLowerCase();
      if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return res.status(400).json({ success: false, message: 'Provide a valid email address' });
      }
    }

    if (hasNewPassword) {
      if (typeof newPassword !== 'string' || newPassword.length < 8 || newPassword.length > 128) {
        return res.status(400).json({ success: false, message: 'New password must be between 8 and 128 characters' });
      }
      if (newPassword !== confirmPassword) {
        return res.status(400).json({ success: false, message: 'New password confirmation does not match' });
      }
    }

    const user = await User.findById(req.user._id).select('+password +tokenVersion');
    if (!user || !user.isActive) return res.status(404).json({ success: false, message: 'Active user not found' });
    if (!(await bcrypt.compare(currentPassword, user.password))) {
      return res.status(401).json({ success: false, message: 'Current password is incorrect' });
    }

    if (hasEmail && email === user.email && !hasNewPassword) {
      return res.status(400).json({ success: false, message: 'New email address must be different from the current one' });
    }
    if (hasEmail) user.email = email;

    if (hasNewPassword) {
      if (await bcrypt.compare(newPassword, user.password)) {
        return res.status(400).json({ success: false, message: 'New password must be different from the current password' });
      }
      user.password = await bcrypt.hash(newPassword, 12);
      user.tokenVersion = (user.tokenVersion || 0) + 1;
    }

    await user.save();
    return res.json({
      success: true,
      message: 'Login credentials updated successfully',
      token: createAuthToken(user),
      user: serializeAuthUser(user)
    });
  } catch (error) {
    if (error.code === 11000 && (error.keyPattern?.email || error.keyValue?.email)) {
      return res.status(409).json({ success: false, message: 'This email address is already in use' });
    }
    next(error);
  }
};

exports.registerPushToken = async (req, res, next) => {
  try {
    const token = typeof req.body.token === 'string' ? req.body.token.trim() : '';
    if (token.length < 20 || token.length > 4096) {
      return res.status(400).json({ success: false, message: 'A valid device push token is required' });
    }
    const result = await User.updateOne({ _id: req.user._id, isActive: true }, { $addToSet: { pushTokens: token } });
    if (result.matchedCount !== 1) return res.status(404).json({ success: false, message: 'Active user not found' });
    res.json({ success: true, message: 'Device push token registered' });
  } catch (error) {
    next(error);
  }
};

exports.removePushToken = async (req, res, next) => {
  try {
    const token = typeof req.body.token === 'string' ? req.body.token.trim() : '';
    if (token.length < 20 || token.length > 4096) {
      return res.status(400).json({ success: false, message: 'A valid device push token is required' });
    }
    await User.updateOne({ _id: req.user._id }, { $pull: { pushTokens: token } });
    res.json({ success: true, message: 'Device push token removed' });
  } catch (error) {
    next(error);
  }
};
