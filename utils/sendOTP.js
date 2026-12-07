// Development helper only. Connect an SMS provider before production use.
module.exports = async (mobile, otp) => {
  if (process.env.NODE_ENV !== 'production') console.log(`DEV OTP for ${mobile}: ${otp}`);
  else throw new Error('SMS provider is not configured');
};
