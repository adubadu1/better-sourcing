require('dotenv').config()
const express = require('express')
const cors = require('cors')
const mongoose = require('mongoose')
// Initialize OpenAI client robustly supporting multiple 'openai' package versions.
// Modern SDK: `const OpenAI = require('openai'); const client = new OpenAI({ apiKey })`
// Older SDK: `const { Configuration, OpenAIApi } = require('openai'); const client = new OpenAIApi(new Configuration({ apiKey }))`
let openai = null
try{
  const openaiPkg = require('openai')
  // If package exports a constructor/class (modern v4+)
  if(typeof openaiPkg === 'function' || openaiPkg.OpenAI){
    const OpenAIClass = openaiPkg.OpenAI || openaiPkg
    if(process.env.OPENAI_API_KEY){
      openai = new OpenAIClass({ apiKey: process.env.OPENAI_API_KEY })
      console.log('OpenAI client initialized (modern SDK)')
    } else {
      console.warn('OPENAI_API_KEY not set — AI endpoints will be disabled')
    }
  // Older API style with Configuration/OpenAIApi
  } else if(openaiPkg.Configuration && openaiPkg.OpenAIApi){
    const { Configuration, OpenAIApi } = openaiPkg
    if(process.env.OPENAI_API_KEY){
      openai = new OpenAIApi(new Configuration({ apiKey: process.env.OPENAI_API_KEY }))
      console.log('OpenAI client initialized (legacy SDK)')
    } else {
      console.warn('OPENAI_API_KEY not set — AI endpoints will be disabled')
    }
  } else if(openaiPkg.default && (openaiPkg.default.OpenAI || openaiPkg.default.Configuration)){
    // handle transpiled default export
    const pkg = openaiPkg.default
    if(pkg.OpenAI){
      if(process.env.OPENAI_API_KEY) openai = new pkg.OpenAI({ apiKey: process.env.OPENAI_API_KEY })
    } else if(pkg.Configuration && pkg.OpenAIApi){
      if(process.env.OPENAI_API_KEY) openai = new pkg.OpenAIApi(new pkg.Configuration({ apiKey: process.env.OPENAI_API_KEY }))
    }
    if(openai) console.log('OpenAI client initialized (default export)')
  } else {
    console.warn('Unsupported openai package shape — AI endpoints will be disabled')
  }
}catch(e){
  console.warn('openai package import failed or not installed:', e.message)
}
const sgMail = require('@sendgrid/mail')

const Supplier = require('./models/supplier')
const RFQ = require('./models/rfq')
const fs = require('fs')
const path = require('path')
const csv = require('csv-parser')

const app = express()
app.use(cors())
app.use(express.json())

const PORT = process.env.PORT || 3000

if(process.env.SENDGRID_API_KEY){ sgMail.setApiKey(process.env.SENDGRID_API_KEY) }

// Connect to MongoDB if MONGO_URI provided
let mongoConnected = false
if(process.env.MONGO_URI){
  mongoose.connect(process.env.MONGO_URI, { useNewUrlParser:true, useUnifiedTopology:true })
    .then(()=>{ console.log('Connected to MongoDB'); mongoConnected = true })
    .catch(err=>console.error('Mongo connection error', err))
} else {
  console.warn('MONGO_URI not set — will attempt to load suppliers from CSV if available')
}

// In-memory suppliers loaded from CSV when Mongo is not configured
let suppliersInMemory = []
const CSV_PATH_DEFAULTS = [
  process.env.CSV_PATH,
  path.join(__dirname, '..', 'data', 'database.csv'),
  path.join(require('os').homedir(), 'Downloads', 'database.csv'),
  '/Users/adu/Downloads/database.csv'
].filter(Boolean)
let csvPathUsed = null

async function loadSuppliersFromCSV(){
  const csvPath = CSV_PATH_DEFAULTS.find(p=>p && fs.existsSync(p))
  if(!csvPath){
    console.warn('No CSV found at defaults:', CSV_PATH_DEFAULTS)
    suppliersInMemory = []
    csvPathUsed = null
    return
  }
  csvPathUsed = csvPath
  console.log('Loading suppliers from CSV at', csvPath)
  return new Promise((resolve, reject)=>{
    const results = []
    fs.createReadStream(csvPath)
      .pipe(csv())
      .on('data', (row)=>{
        try{
          // normalize keys to lower-case trimmed
          const r = {}
          for(const k of Object.keys(row)) r[k.trim().toLowerCase()] = (row[k]||'').trim()

          // detect name/email/location
          let name = r['supplier']||r['supplier_name']||r['company']||r['vendor']||r['name']||''
          const email = r['email']||r['contact_email']||r['e-mail']||''
          const location = r['location']||r['city']||r['country']||''

          // product detection: prefer explicit product-like columns, else heuristics
          let productVal = ''
          const productKeyCandidates = Object.keys(r).filter(k=>/(product|item|desc|description|sku|goods|title)/i.test(k))
          if(productKeyCandidates.length) productVal = r[productKeyCandidates[0]]
          else {
            for(const k of Object.keys(r)){
              if(/email|supplier|name|location|city|country|cert|rating|phone|contact/.test(k)) continue
              const v = r[k]
              if(!v) continue
              if(v.includes(';')||v.includes('|')||v.split(',').length>1 || v.split(' ').length>3){ productVal = v; break }
            }
          }

          const products = productVal ? productVal.split(/;|,|\|/).map(s=>s.trim()).filter(Boolean) : []

          const certsVal = r['certifications']||r['certs']||r['cert']||''
          const certs = certsVal ? certsVal.split(/;|,|\|/).map(s=>s.trim()).filter(Boolean) : []
          const rating = r['rating'] ? Number(r['rating']) : undefined

          if(!name){
            const nameCandidates = Object.keys(r).filter(k=>/(company|vendor|provider|org)/i.test(k))
            if(nameCandidates.length) name = r[nameCandidates[0]]
          }

          results.push({ name: name || '', email: email || '', location: location || '', products, certifications: certs, rating })
        }catch(e){ console.warn('row parse error', e) }
      })
      .on('end', ()=>{ suppliersInMemory = results; console.log('Loaded', results.length, 'suppliers from CSV'); resolve() })
      .on('error', reject)
  })
}

// Attempt to load CSV on startup if Mongo not configured
if(!process.env.MONGO_URI){ loadSuppliersFromCSV().catch(err=>console.error('CSV load error', err)) }

// Compatibility helper: invoke the available OpenAI method (legacy createChatCompletion,
// modern chat.completions.create, or responses.create). Returns the assistant text.
async function aiChatCompletion({ messages, prompt, max_tokens = 700, model = process.env.OPENAI_MODEL || 'gpt-4o-mini' }){
  if(!openai) throw new Error('OpenAI client not configured')

  // legacy style
  if(typeof openai.createChatCompletion === 'function'){
    const completion = await openai.createChatCompletion({ model, messages, max_tokens })
    return completion.data?.choices?.[0]?.message?.content || completion.data?.choices?.[0]?.text || ''
  }

  // modern class style
  if(openai.chat && openai.chat.completions && typeof openai.chat.completions.create === 'function'){
    const resp = await openai.chat.completions.create({ model, messages })
    return resp.choices?.[0]?.message?.content || resp.choices?.[0]?.message || resp.choices?.[0]?.text || ''
  }

  // Responses API
  if(openai.responses && typeof openai.responses.create === 'function'){
    const input = messages ? messages.map(m=>m.content).join('\n') : prompt
    const resp = await openai.responses.create({ model, input })
    if(resp.output && Array.isArray(resp.output)){
      let out = ''
      for(const o of resp.output){
        if(Array.isArray(o.content)){
          for(const c of o.content){
            if(typeof c === 'string') out += c
            else if(c.text) out += c.text
          }
        } else if(typeof o === 'string') out += o
      }
      return out
    }
    return resp.output_text || ''
  }

  throw new Error('No compatible OpenAI method available')
}

// Generate RFQ using AI
app.post('/api/generate-rfq', async (req, res) => {
  const { description } = req.body || {}
  if(!description) return res.status(400).json({ error: 'description required' })
  try{
    // Use OpenAI to create a structured RFQ draft
    const prompt = `You are an RFQ assistant. Create a structured RFQ for this product request:\n\n${description}\n\nInclude: product summary, required specs, packaging, desired MOQ, lead time, quality/certifications, sample request, shipping & payment terms, and key questions for supplier.`

    const draft = await aiChatCompletion({ messages: [{ role: 'user', content: prompt }], max_tokens: 800 })
    return res.json({ draft })
  }catch(err){
    console.error('OpenAI error', err.response?.data || err.message)
    return res.status(500).json({ error: 'AI generation failed' })
  }
})

// Prepare RFQ: filter suppliers and produce a draft (calls OpenAI if available)
app.post('/api/prepare-rfq', async (req, res) => {
  const { description, maxSuppliers = 20 } = req.body || {}
  if(!description) return res.status(400).json({ error: 'description required' })
  try{
    // filter suppliers (use mongo if available)
    let suppliers = []
    const q = description || ''
    const regex = new RegExp(q.split(/\s+/).join('|'), 'i')
    if(mongoConnected){
      suppliers = await Supplier.find({ $or: [{ name: regex }, { products: regex }] }).limit(maxSuppliers)
    } else {
      suppliers = suppliersInMemory.filter(s => {
        const hay = (s.name+' '+(s.products||[]).join(' ')+' '+(s.location||'')).toLowerCase()
        return regex.test(hay)
      }).slice(0, maxSuppliers)
    }

    // generate draft using OpenAI if available
    let draft = ''
    if(openai){
      const prompt = `You are an RFQ assistant. Write a professional Request for Quotation email to send to suppliers for the following product request:\n\n${description}\n\nInclude: concise product summary, required specs, packaging, MOQ, lead time, sample request, quality/certifications, shipping & payment terms, and a polite request for price and lead time. Keep it suitable to paste into an email.`
      draft = await aiChatCompletion({ messages: [{ role: 'user', content: prompt }], max_tokens: 700 })
    } else {
      // fallback draft
      draft = `Hello,\n\nWe are sourcing the following product: ${description}.\n\nPlease provide your best FOB price, MOQ, lead time, packaging options, and any relevant certifications. Also let us know about sample availability and shipping terms.\n\nRegards.`
    }

    res.json({ draft, suppliers })
  }catch(err){
    console.error('prepare-rfq error', err)
    res.status(500).json({ error: 'prepare failed' })
  }
})

// Send RFQ via Gmail using user's access token
app.post('/api/send-via-gmail', async (req, res) => {
  const { accessToken, draft, subject, to = [] } = req.body || {}
  if(!accessToken) return res.status(400).json({ error: 'accessToken required' })
  if(!draft) return res.status(400).json({ error: 'draft required' })
  if(!to || !Array.isArray(to) || to.length===0) return res.status(400).json({ error: 'to (array) required' })

  try{
    // send each email individually
    const sendResults = []
    for(const recipient of to){
      // build raw MIME message
      const messageLines = []
      messageLines.push(`From: me`)
      messageLines.push(`To: ${recipient}`)
      messageLines.push(`Subject: ${subject || 'Request for Quotation'}`)
      messageLines.push('Content-Type: text/plain; charset="UTF-8"')
      messageLines.push('MIME-Version: 1.0')
      messageLines.push('')
      messageLines.push(draft)
      const raw = Buffer.from(messageLines.join('\r\n')).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

      // send via Gmail API
      const resp = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ raw })
      })
      const data = await resp.json()
      sendResults.push({ recipient, status: resp.status, data })
    }

    res.json({ results: sendResults })
  }catch(err){
    console.error('send-via-gmail error', err)
    res.status(500).json({ error: 'send failed' })
  }
})

// Query suppliers (very simple text match for MVP)
app.get('/api/suppliers', async (req, res) => {
  const q = req.query.q || ''
  try{
    const regex = new RegExp(q.split(/\s+/).join('|'), 'i')
    if(mongoConnected){
      const suppliers = await Supplier.find({ $or: [{ name: regex }, { products: regex }] }).limit(30)
      return res.json({ suppliers })
    }
    // Fallback to in-memory CSV suppliers
    const filtered = suppliersInMemory.filter(s => {
      if(!q) return true
      const hay = (s.name+' '+(s.products||[]).join(' ')+' '+(s.location||'')).toLowerCase()
      return regex.test(hay)
    }).slice(0,30)
    return res.json({ suppliers: filtered })
  }catch(err){
    console.error('Supplier query error', err)
    res.status(500).json({ error: 'supplier query failed' })
  }
})

// Health endpoint
app.get('/api/health', (req, res) => {
  res.json({
    uptime: process.uptime(),
    mongoConnected: !!mongoConnected,
    csvLoaded: suppliersInMemory.length > 0,
    supplierCount: suppliersInMemory.length,
    csvPath: csvPathUsed || null
  })
})

// Reload suppliers from CSV without restarting
app.post('/api/reload-suppliers', async (req, res) => {
  try{
    await loadSuppliersFromCSV()
    res.json({ message: 'reloaded', supplierCount: suppliersInMemory.length, csvPath: csvPathUsed })
  }catch(err){
    console.error('reload error', err)
    res.status(500).json({ error: 'reload failed' })
  }
})

// Send RFQ to list of suppliers (email via SendGrid stub)
app.post('/api/send-rfq', async (req, res) => {
  const { supplierIds=[], draft='' } = req.body || {}
  if(!supplierIds.length) return res.status(400).json({ error: 'no supplierIds' })
  try{
    const suppliers = await Supplier.find({ _id: { $in: supplierIds } })

    const rfq = new RFQ({ draft, supplierIds, status: 'sent', createdAt: new Date() })
    await rfq.save()

    // For each supplier, send an email (if SendGrid configured)
    if(process.env.SENDGRID_API_KEY){
      const messages = suppliers.map(s => ({
        to: s.email,
        from: process.env.RFQ_FROM_EMAIL || 'noreply@better-sourcing.local',
        subject: `Request for Quotation — ${s.name}`,
        text: `Dear ${s.name},\n\n${draft}\n\nPlease reply to this message or contact us.`
      }))
      // Send individually to preserve personalization
      for(const m of messages){
        await sgMail.send(m)
      }
    } else {
      console.warn('SendGrid not configured — skipping actual email send')
    }

    res.json({ message: 'RFQ queued/sent', rfqId: rfq._id })
  }catch(err){
    console.error('Send RFQ error', err)
    res.status(500).json({ error: 'send failed' })
  }
})

// Track RFQ
app.get('/api/track/:id', async (req, res) => {
  try{
    const rfq = await RFQ.findById(req.params.id)
    if(!rfq) return res.status(404).json({ error: 'not found' })
    res.json({ rfq })
  }catch(err){ res.status(500).json({ error: 'tracking failed' }) }
})

app.listen(PORT, () => {
  console.log(`Server listening on ${PORT}`)
})
