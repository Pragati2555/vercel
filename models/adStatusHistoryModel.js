const mongoose = require('mongoose');

const schema = new mongoose.Schema({
  assignment: { type: mongoose.Schema.Types.ObjectId, ref: 'Assignment', required: true, index: true },
  oldStatus: String, newStatus: { type: String, required: true }, reason: String,
  changedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }, changedAt: { type: Date, default: Date.now }
}, { timestamps: true });

module.exports = mongoose.model('AdStatusHistory', schema);
