const mongoose = require('mongoose');

const schema = new mongoose.Schema({
  campaignId: { type: String, unique: true, index: true },
  client: { type: mongoose.Schema.Types.ObjectId, ref: 'Client', required: true, index: true },
  name: { type: String, required: true }, description: String, objective: String,
  city: String, targetAreas: [String], startDate: Date, endDate: Date,
  budget: Number, billingModel: { type: String, enum: ['per_vehicle_per_day','fixed_package','negotiated'], default: 'per_vehicle_per_day' },
  clientRate: Number, partnerDailyRate: Number,
  status: { type: String, enum: ['draft','upcoming','active','paused','completed','cancelled'], default: 'draft' }
}, { timestamps: true });

module.exports = mongoose.model('Campaign', schema);
