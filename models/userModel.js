const mongoose = require('mongoose');

const schema = new mongoose.Schema({
  name: { type: String, trim: true },
  email: { type: String, trim: true, lowercase: true, unique: true, sparse: true },
  mobile: { type: String, trim: true, unique: true, sparse: true },
  photo: { type: String, default: '' },
  password: { type: String, required: true, select: false },
  role: { type: String, enum: ['super_admin','operations_admin','finance_admin','support_staff','client_owner','campaign_manager','client_viewer','partner'], required: true },
  client: { type: mongoose.Schema.Types.ObjectId, ref: 'Client', default: null },
  partner: { type: mongoose.Schema.Types.ObjectId, ref: 'Partner', default: null },
  tokenVersion: { type: Number, default: 0, select: false },
  pushTokens: { type: [String], default: [], select: false },
  isActive: { type: Boolean, default: true }
}, { timestamps: true });

module.exports = mongoose.model('User', schema);
