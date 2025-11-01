const mongoose = require('mongoose')

const SupplierSchema = new mongoose.Schema({
  name: { type: String, required: true },
  location: String,
  products: [String],
  rating: Number,
  email: String,
  apiEndpoint: String,
  certifications: [String]
}, { timestamps: true })

module.exports = mongoose.model('Supplier', SupplierSchema)
