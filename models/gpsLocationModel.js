const mongoose = require('mongoose');

const schema = new mongoose.Schema({
  vehicle: { type: mongoose.Schema.Types.ObjectId, ref: 'Vehicle', required: true, index: true },
  partner: { type: mongoose.Schema.Types.ObjectId, ref: 'Partner' },
  location: { type: { type: String, enum: ['Point'], default: 'Point' }, coordinates: { type: [Number], required: true } },
  accuracy: Number, speed: Number, recordedAt: { type: Date, default: Date.now, index: true }
}, { timestamps: true });

schema.index({ location: '2dsphere' });
module.exports = mongoose.model('GPSLocationLog', schema);
