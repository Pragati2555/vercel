const Partner = require('../models/partnerModel');

module.exports = async (req, res, next) => {
  if (!req.user || req.user.role !== 'partner' || !req.user.partner) {
    return res.status(403).json({ success: false, message: 'An active partner profile is required' });
  }
  try {
    const partner = await Partner.findById(req.user.partner).select('status');
    if (!partner || partner.status !== 'approved') {
      return res.status(403).json({ success: false, message: 'An approved partner profile is required' });
    }
    next();
  } catch (error) {
    next(error);
  }
};
