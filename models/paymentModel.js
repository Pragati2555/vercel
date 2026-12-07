const mongoose = require('mongoose');

const schema = new mongoose.Schema({
  client: { type: mongoose.Schema.Types.ObjectId, ref: 'Client', required: true, index: true },
  invoice: { type: mongoose.Schema.Types.ObjectId, ref: 'ClientInvoice' },
  amount: { type: Number, required: true }, method: String, transactionReference: String,
  receivedAt: { type: Date, default: Date.now }, receivedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }
}, { timestamps: true });

module.exports = mongoose.model('ClientPayment', schema);
