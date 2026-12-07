const User = require('../models/userModel');
const { admin, firebaseApp } = require('../config/firebase');

const isInvalidTokenError = (error) => [
  'messaging/invalid-registration-token',
  'messaging/registration-token-not-registered'
].includes(error.code);

const sendPushNotification = async (recipientId, notification) => {
  if (!firebaseApp) {
    return { status: 'not_configured', message: 'Firebase push notifications are not configured' };
  }

  const recipient = await User.findById(recipientId).select('+pushTokens');
  const tokens = recipient?.pushTokens || [];
  if (!tokens.length) return { status: 'no_tokens', sent: 0, failed: 0 };

  const data = Object.fromEntries(Object.entries(notification.data || {})
    .filter(([key, value]) => /^[a-zA-Z0-9_]{1,40}$/.test(key) && ['string', 'number', 'boolean'].includes(typeof value))
    .map(([key, value]) => [key, String(value)]));
  const messaging = admin.messaging(firebaseApp);
  const invalidTokens = [];
  let sent = 0;
  let failed = 0;

  for (let index = 0; index < tokens.length; index += 500) {
    const batch = tokens.slice(index, index + 500);
    const result = await messaging.sendEachForMulticast({
      tokens: batch,
      notification: { title: notification.title, body: notification.message },
      data: { ...data, notificationId: String(notification._id), type: notification.type }
    });
    sent += result.successCount;
    failed += result.failureCount;
    result.responses.forEach((response, responseIndex) => {
      if (!response.success && isInvalidTokenError(response.error)) invalidTokens.push(batch[responseIndex]);
    });
  }

  if (invalidTokens.length) {
    await User.updateOne({ _id: recipientId }, { $pull: { pushTokens: { $in: invalidTokens } } });
  }

  return {
    status: failed === 0 ? 'sent' : sent === 0 ? 'failed' : 'partial',
    sent,
    failed
  };
};

module.exports = sendPushNotification;
