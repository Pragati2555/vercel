const mongoose = require('mongoose');

const schema = new mongoose.Schema({
  ticketNumber: { type: String, unique: true },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  client: { type: mongoose.Schema.Types.ObjectId, ref: 'Client', index: true },
  partner: { type: mongoose.Schema.Types.ObjectId, ref: 'Partner', index: true },
  category: { type: String, enum: ['new_ad','damaged_cover','removed_cover','gps_issue','vehicle_maintenance','payment_query','other'], default: 'other' },
  subject: { type: String, required: true }, description: String, priority: { type: String, enum: ['low','medium','high'], default: 'medium' },
  status: { type: String, enum: ['open','in_progress','resolved','closed'], default: 'open' },
  assignedTo: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }, resolutionNotes: String
}, { timestamps: true });

module.exports = mongoose.model('SupportTicket', schema);
