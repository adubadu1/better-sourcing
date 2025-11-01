const mongoose = require('mongoose')

const RFQSchema = new mongoose.Schema({
  draft: String,
  supplierIds: [ { type: mongoose.Schema.Types.ObjectId, ref: 'Supplier' } ],
  status: { type: String, default: 'created' },
  responses: Array
}, { timestamps: true })

module.exports = mongoose.model('RFQ', RFQSchema)
