// Ensures client portal queries use the authenticated user's client, never a clientId from request input.
module.exports = (req, res, next) => {
  if (!req.user || !req.user.client) return res.status(403).json({ success: false, message: 'Client account required' });
  req.clientId = req.user.client;
  next();
};
