const mongoose = require('mongoose');

const schema = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  action: { type: String, required: true }, entity: String, entityId: String,
  before: mongoose.Schema.Types.Mixed, after: mongoose.Schema.Types.Mixed,
  ipAddress: String, createdAt: { type: Date, default: Date.now, immutable: true }
}, { timestamps: true });

module.exports = mongoose.model('AuditLog', schema);
