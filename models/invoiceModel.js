const mongoose = require('mongoose');

const lineSchema = new mongoose.Schema({
  assignment: { type: mongoose.Schema.Types.ObjectId, ref: 'Assignment', index: true },
  vehicle: { type: mongoose.Schema.Types.ObjectId, ref: 'Vehicle' },
  partner: { type: mongoose.Schema.Types.ObjectId, ref: 'Partner' },
  description: String, placement: String,
  days: { type: Number, default: 0 }, dailyCharge: { type: Number, default: 0 },
  amount: { type: Number, default: 0 },
  // Admin/finance only: stripped from every client-facing response.
  partnerCost: { type: Number, default: 0 }, platformMargin: { type: Number, default: 0 }
}, { _id: false });

const schema = new mongoose.Schema({
  client: { type: mongoose.Schema.Types.ObjectId, ref: 'Client', required: true, index: true },
  campaign: { type: mongoose.Schema.Types.ObjectId, ref: 'Campaign' },
  invoiceNumber: { type: String, required: true, unique: true }, issueDate: Date, dueDate: Date,
  periodFrom: Date, periodTo: Date,
  lineItems: [lineSchema],
  subtotal: { type: Number, default: 0 }, discount: { type: Number, default: 0 },
  taxPercent: { type: Number, default: 0 }, taxAmount: { type: Number, default: 0 },
  total: { type: Number, required: true }, amountPaid: { type: Number, default: 0 },
  // Partner cost behind this invoice (admin/finance only) and what eVijay keeps after it.
  partnerCost: { type: Number, default: 0 }, platformMargin: { type: Number, default: 0 },
  source: { type: String, enum: ['manual', 'generated'], default: 'manual' },
  notes: String, cancelReason: String,
  status: { type: String, enum: ['draft','issued','part_paid','paid','overdue','cancelled'], default: 'draft' }
}, { timestamps: true });

schema.index({ 'lineItems.assignment': 1, periodFrom: 1, periodTo: 1 });

module.exports = mongoose.model('ClientInvoice', schema);
