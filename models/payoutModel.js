const mongoose = require('mongoose');

const schema = new mongoose.Schema({
  partner: { type: mongoose.Schema.Types.ObjectId, ref: 'Partner', required: true, index: true },
  amount: { type: Number, required: true }, method: String, transactionReference: String,
  status: { type: String, enum: ['pending','paid','failed'], default: 'pending' },
  paidAt: Date, recordedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }
}, { timestamps: true });

module.exports = mongoose.model('PartnerPayout', schema);
