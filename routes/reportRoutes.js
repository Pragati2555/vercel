const router = require('express').Router();
const { dashboard, campaignReport } = require('../controllers/reportController');
const auth = require('../middleware/authMiddleware');
const allow = require('../middleware/roleMiddleware');
router.get('/dashboard',auth,allow('super_admin','operations_admin','finance_admin','support_staff'),dashboard);
router.get('/campaign/:id',auth,allow('super_admin','operations_admin','finance_admin','client_owner','campaign_manager','client_viewer'),campaignReport);
module.exports=router;
