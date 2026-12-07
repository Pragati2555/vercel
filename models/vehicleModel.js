const mongoose = require('mongoose');

const schema = new mongoose.Schema({
  vehicleId: { type: String, unique: true, index: true },
  partner: { type: mongoose.Schema.Types.ObjectId, ref: 'Partner', required: true, index: true },
  registrationNumber: { type: String, required: true, unique: true, uppercase: true },
  city: String, operatingZone: String, photo: String,
  status: { type: String, enum: ['available','assigned','suspended','inactive'], default: 'available' },
  gpsStatus: { type: String, enum: ['online','stale','unavailable'], default: 'unavailable' },
  lastGpsAt: Date
}, { timestamps: true });

module.exports = mongoose.model('Vehicle', schema);
