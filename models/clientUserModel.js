const mongoose = require('mongoose');

const schema = new mongoose.Schema({
  client: { type: mongoose.Schema.Types.ObjectId, ref: 'Client', required: true, index: true },
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  clientRole: { type: String, enum: ['owner','campaign_manager','viewer'], default: 'viewer' },
  permissions: [String]
}, { timestamps: true });

module.exports = mongoose.model('ClientUser', schema);
