const mongoose = require('mongoose');

const schema = new mongoose.Schema({
  partnerId: { type: String, unique: true, index: true },
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  name: { type: String, required: true }, mobile: { type: String, required: true },
  city: String, operatingArea: String, photo: String, documents: [String],
  payoutDetails: { upiId: String, accountHolder: String, accountNumber: String, ifsc: String },
  status: { type: String, enum: ['pending','approved','rejected','suspended'], default: 'pending' },
  rejectionReason: String
}, { timestamps: true });

module.exports = mongoose.model('Partner', schema);
