const router = require('express').Router();
const controller = require('../controllers/partnerController');
const auth = require('../middleware/authMiddleware');
const allow = require('../middleware/roleMiddleware');
const requirePartner = require('../middleware/partnerMiddleware');
const uploadProfilePhoto = require('../middleware/profilePhotoUpload');
const roles = ["super_admin", "operations_admin"];
const createRateLimiter = require('../middleware/rateLimit');
const registerLimiter = createRateLimiter({ max: 5, message: 'Too many registration attempts. Please try again later.' });
router.post('/register', registerLimiter, async (req,res,next) => {
  try {
    const Partner=require('../models/partnerModel');
    const generateId=require('../utils/generateId');
    const body=req.body||{};
    // Whitelist: a self-registering partner cannot set status, user link or ID.
    const partner=await Partner.create({
      name:body.name, mobile:body.mobile, city:body.city, operatingArea:body.operatingArea,
      photo:body.photo, documents:Array.isArray(body.documents)?body.documents:[],
      payoutDetails:body.payoutDetails,
      partnerId:generateId('PA'), status:'pending'
    });
    res.status(201).json({success:true,data:partner});
  } catch(e){next(e);}
});
router.use(auth);
router.patch('/me/profile', allow('partner'), requirePartner, uploadProfilePhoto, controller.updateOwnProfile);
router.get('/', allow('super_admin', 'operations_admin', 'finance_admin', 'support_staff', 'partner'), (req, res, next) => req.user.role === 'partner' ? requirePartner(req, res, next) : next(), controller.getAll);
router.get('/:id', allow('super_admin', 'operations_admin', 'finance_admin', 'support_staff', 'partner'), (req, res, next) => req.user.role === 'partner' ? requirePartner(req, res, next) : next(), controller.getOne);
router.post('/', allow(...roles), controller.create);
router.put('/:id', allow(...roles), controller.update);
router.patch('/:id/status', allow(...roles), controller.updateStatus);
router.delete('/:id', allow('super_admin'), controller.remove);
module.exports = router;
