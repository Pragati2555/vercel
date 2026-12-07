const router = require('express').Router();
const Model = require('../models/auditLogModel');
const auth = require('../middleware/authMiddleware');
const allow = require('../middleware/roleMiddleware');

router.use(auth, allow('super_admin', 'operations_admin', 'finance_admin'));
router.get('/', async (req, res, next) => {
  try {
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 50));
    const [data, total] = await Promise.all([
      Model.find().populate('user', 'name email role').sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit),
      Model.countDocuments()
    ]);
    res.json({ success: true, data, pagination: { page, limit, total, pages: Math.ceil(total / limit) } });
  } catch (error) {
    next(error);
  }
});

module.exports = router;
