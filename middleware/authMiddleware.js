const jwt = require('jsonwebtoken');
const User = require('../models/userModel');

module.exports = async (req, res, next) => {
  try {
    const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    if (!token) return res.status(401).json({ success: false, message: 'Authentication token required' });
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const user = await User.findById(decoded.id).select('-password +tokenVersion');
    if (!user || !user.isActive) return res.status(401).json({ success: false, message: 'Account unavailable' });
    const tokenVersion = typeof decoded.tokenVersion === 'number' ? decoded.tokenVersion : 0;
    const currentTokenVersion = typeof user.tokenVersion === 'number' ? user.tokenVersion : 0;
    if (tokenVersion !== currentTokenVersion) {
      return res.status(401).json({ success: false, message: 'Session expired. Please sign in again.' });
    }
    req.user = user;
    next();
  } catch (error) {
    return res.status(401).json({ success: false, message: 'Invalid or expired token' });
  }
};
