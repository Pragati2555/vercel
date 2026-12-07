const mongoose = require('mongoose');

const schema = new mongoose.Schema({
  client: { type: mongoose.Schema.Types.ObjectId, ref: 'Client', required: true, index: true },
  campaign: { type: mongoose.Schema.Types.ObjectId, ref: 'Campaign', required: true, index: true },
  creative: { type: mongoose.Schema.Types.ObjectId, ref: 'AdCreative', required: true },
  vehicle: { type: mongoose.Schema.Types.ObjectId, ref: 'Vehicle', required: true, index: true },
  partner: { type: mongoose.Schema.Types.ObjectId, ref: 'Partner', required: true },
  startAt: { type: Date, required: true }, plannedEndAt: Date, endedAt: Date,
  partnerDailyRate: { type: Number, required: true }, earningPolicy: { type: String, default: 'calendar_day' },
  earningGeneratedAt: Date,
  // Placement-based pricing snapshot (saved so later rate-card edits never change history).
  placement: { type: String, enum: ['back', 'side', 'front', 'under'] },
  paymentMode: { type: String, enum: ['rate_card', 'custom_rate'], default: 'rate_card' },
  clientDailyCharge: Number, partnerSharePercent: Number, platformSharePercent: Number,
  status: { type: String, enum: ['scheduled','running','paused','stopped','completed','replaced'], default: 'scheduled', index: true },
  statusReason: String, createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }
}, { timestamps: true });

// Application-level overlap validation is also enforced in assignmentController.
schema.index({ vehicle: 1, status: 1 });
// Database-level guarantee: a vehicle can have at most one live (scheduled/running/paused) assignment.
schema.index(
  { vehicle: 1 },
  { unique: true, name: 'one_active_assignment_per_vehicle', partialFilterExpression: { status: { $in: ['scheduled', 'running', 'paused'] } } }
);
module.exports = mongoose.model('Assignment', schema);
