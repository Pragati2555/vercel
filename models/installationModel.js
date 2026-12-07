const mongoose = require('mongoose');

const schema = new mongoose.Schema({
  assignment: { type: mongoose.Schema.Types.ObjectId, ref: 'Assignment', required: true },
  vehicle: { type: mongoose.Schema.Types.ObjectId, ref: 'Vehicle', required: true },
  workType: { type: String, enum: ['installation', 'replacement'], default: 'installation' },
  replaces: { type: mongoose.Schema.Types.ObjectId, ref: 'InstallationVerification' },
  installer: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  photoUrl: String, installedAt: { type: Date, default: Date.now },
  geoLocation: { latitude: Number, longitude: Number }, notes: String,
  reviewStatus: { type: String, enum: ['pending', 'approved', 'rejected'], default: 'pending', index: true },
  reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  reviewedAt: Date,
  reviewNotes: String,
  isArchived: { type: Boolean, default: false }
}, { timestamps: true });

module.exports = mongoose.model('InstallationVerification', schema);
