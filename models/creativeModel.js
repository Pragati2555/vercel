const mongoose = require('mongoose');

const schema = new mongoose.Schema({
  campaign: { type: mongoose.Schema.Types.ObjectId, ref: 'Campaign', required: true, index: true },
  title: { type: String, required: true }, fileUrl: String, previewUrl: String,
  version: { type: Number, default: 1 }, printDetails: String, isActive: { type: Boolean, default: true }
}, { timestamps: true });

module.exports = mongoose.model('AdCreative', schema);
