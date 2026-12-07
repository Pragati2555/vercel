
const mongoose = require('mongoose');

const clientSchema = new mongoose.Schema({

  clientId: {
    type: String,
    unique: true,
    index: true
  },

  companyName: {
    type: String,
    required: true,
    trim: true
  },

  brandName: {
    type: String,
    trim: true
  },

  contactPerson: {
    type: String,
    trim: true
  },

  mobile: {
    type: String,
    trim: true
  },

  email: {
    type: String,
    trim: true,
    lowercase: true
  },

  billingAddress: {
    type: String,
    trim: true
  },

  gstin: {
    type: String,
    trim: true,
    uppercase: true
  },

  logo: {
    type: String,
    default: ''
  },

  status: {
    type: String,
    enum: ['active', 'inactive', 'suspended'],
    default: 'active'
  }

}, {
  timestamps: true
});

module.exports = mongoose.model('Client', clientSchema);
