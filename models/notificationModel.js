const mongoose = require('mongoose');

const schema = new mongoose.Schema({
  recipient: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  title: { type: String, required: true }, message: { type: String, required: true },
  type: { type: String, default: 'general' }, readAt: Date, data: mongoose.Schema.Types.Mixed,
  pushStatus: { type: String, enum: ['pending', 'sent', 'partial', 'failed', 'no_tokens', 'not_configured'], default: 'pending' },
  pushError: { type: String, select: false }
}, { timestamps: true });

module.exports = mongoose.model('Notification', schema);
