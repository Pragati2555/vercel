const mongoose = require('mongoose');

const schema = new mongoose.Schema({
  assignment: { type: mongoose.Schema.Types.ObjectId, ref: 'Assignment', required: true, index: true },
  partner: { type: mongoose.Schema.Types.ObjectId, ref: 'Partner', required: true, index: true },
  vehicle: { type: mongoose.Schema.Types.ObjectId, ref: 'Vehicle', required: true },
  eligibleDays: { type: Number, default: 0 }, dailyRate: { type: Number, required: true },
  grossAmount: { type: Number, default: 0 }, adjustments: { type: Number, default: 0 },
  // Full payment breakdown (null on legacy entries created before placement pricing).
  placement: String, paymentMode: String,
  clientDailyCharge: Number, clientCharge: Number,
  partnerSharePercent: Number, platformSharePercent: Number,
  partnerAmount: Number, platformAmount: Number,
  status: { type: String, enum: ['pending','paid'], default: 'pending' }, paymentReference: String
}, { timestamps: true });

module.exports = mongoose.model('PartnerEarning', schema);
