const API_BASE = 'http://localhost:3000/api'

const el = id => document.getElementById(id)

let currentSuppliers = []
function clearSuppliers(){ el('suppliers').innerHTML = '' ; el('supplierCount').textContent = '' }

el('prepare').addEventListener('click', async () => {
  const desc = el('product').value.trim()
  if(!desc){ alert('Please enter a product description'); return }
  el('prepare').disabled = true
  el('draft').textContent = 'Preparing...'
  clearSuppliers()
  try{
    const res = await fetch(`${API_BASE}/prepare-rfq`, {
      method: 'POST', headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({ description: desc, maxSuppliers: 50 })
    })
    const data = await res.json()
    el('draft').textContent = data.draft || '(no draft)'

  const sups = data.suppliers || []
  currentSuppliers = sups
    el('supplierCount').textContent = `(${sups.length} found)`
    if(sups.length===0) el('suppliers').innerHTML = '<li>No suppliers found</li>'
    else{
      sups.forEach((s,i)=>{
        const li = document.createElement('li')
        const label = document.createElement('label')
        const cb = document.createElement('input')
        cb.type='checkbox'
        cb.dataset.email = s.email || ''
        cb.dataset.idx = i
        label.appendChild(cb)
        const text = document.createTextNode(` ${s.name || s.email || 'Unknown'} — ${s.location || ''} — ${ (s.products||[]).slice(0,5).join(', ') }`)
        label.appendChild(text)
        li.appendChild(label)
        el('suppliers').appendChild(li)
      })
    }

    // enable Gmail actions
    el('openGmail').disabled = false
    el('sendNow').disabled = false
  }catch(err){
    el('draft').textContent = 'Error preparing RFQ: '+err.message
  } finally{ el('prepare').disabled = false }
})

el('openGmail').addEventListener('click', async ()=>{
  // Open one Gmail compose tab per selected supplier with personalized placeholders replaced
  const draft = el('draft').textContent || ''
  const subjectRaw = 'Request for Quotation'
  const selectedBoxes = Array.from(document.querySelectorAll('#suppliers input[type="checkbox"]:checked'))
  if(selectedBoxes.length===0){ alert('Select at least one supplier'); return }

  const productDesc = el('product').value.trim()
  const sender = {
    name: el('senderName')?.value.trim() || '',
    company: el('senderCompany')?.value.trim() || '',
    title: el('senderTitle')?.value.trim() || '',
    phone: el('senderPhone')?.value.trim() || '',
    email: el('senderEmail')?.value.trim() || ''
  }

  // helper to personalize placeholders
  function personalize(template, supplier){
    let out = template
    const sname = supplier.name || (supplier.email ? supplier.email.split('@')[0] : '')
    out = out.replace(/\[Supplier's Name\]|\[Supplier Name\]|\[SupplierName\]/gi, sname)
    out = out.replace(/\[Product\]|\[Product Description\]/gi, productDesc)
    out = out.replace(/\[Your Name\]/gi, sender.name)
    out = out.replace(/\[Your Company\]/gi, sender.company)
    out = out.replace(/\[Your Job Title\]|\[Your Title\]/gi, sender.title)
    out = out.replace(/\[Your Phone Number\]|\[Phone\]/gi, sender.phone)
    out = out.replace(/\[Your Email Address\]|\[Your Email\]/gi, sender.email)
    return out
  }

  // Open a compose tab per selected supplier
  for(const cb of selectedBoxes){
    const idx = Number(cb.dataset.idx)
    const supplier = currentSuppliers[idx]
    if(!supplier) continue
    const to = encodeURIComponent(supplier.email || '')
    if(!supplier.email) continue // skip suppliers without email
    const personalized = personalize(draft, supplier)
    const body = encodeURIComponent(personalized)
    const subject = encodeURIComponent(subjectRaw)
    const url = `https://mail.google.com/mail/?view=cm&fs=1&to=${to}&su=${subject}&body=${body}`
    window.open(url, '_blank')
  }
})

el('sendNow').addEventListener('click', async ()=>{
  let token = el('gmailToken').value.trim()
  // If no token provided, try to get one via chrome.identity (interactive)
  if(!token){
    if(typeof chrome !== 'undefined' && chrome.identity && chrome.identity.getAuthToken){
      try{
        token = await new Promise((resolve, reject)=>{
          chrome.identity.getAuthToken({ interactive: true }, (tok) => {
            if(chrome.runtime.lastError) return reject(new Error(chrome.runtime.lastError.message))
            resolve(tok)
          })
        })
      }catch(e){
        if(!confirm('Failed to obtain Google token interactively: '+e.message+'\n\nOpen Gmail compose instead?')) return
      }
    } else {
      if(!confirm('No Gmail token found and chrome.identity not available. Open compose instead?')) return
    }
  }
  const draft = el('draft').textContent || ''
  const subject = 'Request for Quotation'
  const selected = Array.from(document.querySelectorAll('#suppliers input[type="checkbox"]:checked')).map(c=>c.dataset.email).filter(Boolean)
  if(selected.length===0){ alert('Select at least one supplier'); return }
  el('sendNow').disabled = true
  try{
    if(!token){
      alert('No token available; aborting send.')
      return
    }
    const res = await fetch(`${API_BASE}/send-via-gmail`, {
      method: 'POST', headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({ accessToken: token, draft, subject, to: selected })
    })
    const data = await res.json()
    alert('Send results: ' + JSON.stringify(data.results?.slice(0,5) || data))
  }catch(err){ alert('Error sending via Gmail: '+err.message) }
  finally{ el('sendNow').disabled = false }
})

