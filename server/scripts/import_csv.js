#!/usr/bin/env node
/**
 * CSV import script for suppliers/products.
 * Usage:
 *   node scripts/import_csv.js path/to/database.csv
 * or set CSV_PATH env var.
 *
 * The script attempts to map common CSV headers:
 * supplier, supplier_name, name, email, location, product, products, certifications, rating
 * It upserts suppliers by email when available, otherwise by name+location.
 */

const fs = require('fs')
const path = require('path')
const csv = require('csv-parser')
require('dotenv').config()
const mongoose = require('mongoose')
const Supplier = require('../models/supplier')

const MONGO_URI = process.env.MONGO_URI || 'mongodb://localhost:27017/better_sourcing'
const csvPath = process.argv[2] || process.env.CSV_PATH || path.join(__dirname, '..', 'data', 'database.csv')

async function main(){
  if(!fs.existsSync(csvPath)){
    console.error('CSV not found at', csvPath)
    process.exit(1)
  }

  await mongoose.connect(MONGO_URI, { useNewUrlParser:true, useUnifiedTopology:true })
  console.log('Connected to MongoDB')

  const suppliersMap = new Map()

  fs.createReadStream(csvPath)
    .pipe(csv())
    .on('data', (row) => {
      try{
        // Normalize keys to lower-case trimmed
        const r = {}
        for(const k of Object.keys(row)) r[k.trim().toLowerCase()] = (row[k] || '').trim()

        // heuristics
        const product = r['product'] || r['products'] || r['item'] || r['item_name'] || ''
        const supplierName = r['supplier'] || r['supplier_name'] || r['company'] || r['name'] || ''
        const email = r['email'] || r['contact_email'] || ''
        const location = r['location'] || r['city'] || r['country'] || ''
        const rating = r['rating'] ? Number(r['rating']) : undefined
        const certs = (r['certifications'] || r['cert'] || r['certs'] || '')

        const key = email || (supplierName + '||' + location)
        if(!suppliersMap.has(key)){
          suppliersMap.set(key, { name: supplierName, email, location, products: new Set(), rating, certifications: new Set() })
        }
        const s = suppliersMap.get(key)
        if(product) product.split(/;|,|\|/).forEach(p => { if(p && p.trim()) s.products.add(p.trim()) })
        if(certs) certs.split(/;|,|\|/).forEach(c=>{ if(c && c.trim()) s.certifications.add(c.trim()) })
        if(rating) s.rating = rating
      }catch(e){ console.warn('row parse error', e) }
    })
    .on('end', async () => {
      console.log('CSV parsed. Upserting suppliers:', suppliersMap.size)
      let upserted = 0
      for(const [key, val] of suppliersMap.entries()){
        const filter = val.email ? { email: val.email } : { name: val.name, location: val.location }
        const update = {
          $set: { name: val.name, location: val.location, rating: val.rating },
          $addToSet: { products: { $each: Array.from(val.products) }, certifications: { $each: Array.from(val.certifications) } }
        }
        const opt = { upsert: true, new: true }
        try{
          await Supplier.findOneAndUpdate(filter, update, opt)
          upserted++
        }catch(err){ console.error('Upsert error for', filter, err) }
      }
      console.log(`Import complete. Upserted ${upserted} suppliers.`)
      mongoose.disconnect()
      process.exit(0)
    })
}

main().catch(err=>{ console.error(err); process.exit(1) })
