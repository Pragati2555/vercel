const router = require('express').Router();
const auth = require('../middleware/authMiddleware');
const allow = require('../middleware/roleMiddleware');
const uploadProfilePhoto = require('../middleware/profilePhotoUpload');
const controller = require('../controllers/authController');
const createRateLimiter = require('../middleware/rateLimit');
const loginLimiter = createRateLimiter({ max: Number(process.env.LOGIN_RATE_LIMIT_MAX) || 10, message: 'Too many login attempts. Please try again in a few minutes.' });
router.post('/login',loginLimiter,controller.login);
router.post('/login/otp',loginLimiter,controller.otpLogin);
router.post('/logout',auth,controller.logout);
router.put('/push-token',auth,controller.registerPushToken);
router.delete('/push-token',auth,controller.removePushToken);
router.post('/register-first-admin',async (req,res,next)=> {
  try {
    const User=require('../models/userModel');
    if(await User.exists({})) return res.status(403).json({success:false,message:'Initial admin already exists'});
    req.body.role='super_admin';
    return controller.register({...req,user:null},res,next);
  } catch(e){next(e);}
});
router.post('/register',auth,controller.register);
router.patch('/me/credentials',auth,controller.updateCredentials);
router.patch('/me/profile',auth,allow('super_admin','operations_admin','finance_admin','support_staff','client_owner','campaign_manager','client_viewer'),uploadProfilePhoto,controller.updateOwnProfile);
router.get('/me',auth,controller.me);
module.exports=router;
