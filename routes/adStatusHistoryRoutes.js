const router = require('express').Router();
const auth = require('../middleware/authMiddleware');
const allow = require('../middleware/roleMiddleware');
const requirePartner = require('../middleware/partnerMiddleware');
const c = require('../controllers/adStatusHistoryController');
router.get('/', auth, allow('super_admin', 'operations_admin', 'finance_admin', 'support_staff', 'client_owner', 'campaign_manager', 'client_viewer', 'partner'), (req, res, next) => req.user.role === 'partner' ? requirePartner(req, res, next) : next(), c.getAll);
module.exports = router;
