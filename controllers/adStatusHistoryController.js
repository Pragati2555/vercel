const mongoose = require('mongoose');
const History = require('../models/adStatusHistoryModel');
const Assignment = require('../models/assignmentModel');

// Status history is scoped to the caller: clients only see their own assignments, partners only theirs.
exports.getAll = async (req, res, next) => {
  try {
    const filter = {};
    const { role } = req.user;
    const scope = {};
    if (role.startsWith('client_')) scope.client = req.user.client;
    else if (role === 'partner') scope.partner = req.user.partner;
    if (req.query.assignment) {
      if (!mongoose.isValidObjectId(req.query.assignment)) return res.status(400).json({ success: false, message: 'Invalid assignment' });
      scope._id = req.query.assignment;
    }
    if (Object.keys(scope).length) {
      const ids = await Assignment.find(scope).distinct('_id');
      filter.assignment = { $in: ids };
    }
    const limit = Math.min(500, Math.max(1, Number(req.query.limit) || 200));
    const data = await History.find(filter).populate('changedBy', 'name role').sort({ changedAt: -1 }).limit(limit);
    res.json({ success: true, data });
  } catch (error) { next(error); }
};
