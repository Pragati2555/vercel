const mongoose = require('mongoose');

const schema = new mongoose.Schema({
  role: { type: String, required: true, unique: true },
  permissions: [{ type: String }]
}, { timestamps: true });

module.exports = mongoose.model('RolePermission', schema);
