/**
 * Claude AI helpers: reading invoices, quotation enquiries and dictation.
 *
 * Requests go to our own server (/api/claude, see api/claude.js), which holds
 * the Anthropic API key and checks that the user is signed in. The key is
 * never in the browser.
 */
import { supabase } from './supabase'

async function callClaude(body) {
  const { data: { session } } = await supabase.auth.getSession()
  if (!session?.access_token) throw new Error('Your login has expired. Please sign in again.')

  let response
  try {
    response = await fetch('/api/claude', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
      body: JSON.stringify(body)
    })
  } catch {
    throw new Error('Could not reach the server. Check the internet connection and try again.')
  }
  const data = await response.json().catch(() => null)
  if (response.status === 413) throw new Error('The file is too large to send. Try a smaller photo or PDF.')
  if (!response.ok) throw new Error(data?.error?.message || `AI request failed (${response.status})`)
  return data
}

/**
 * Extract vendor invoice data using Claude AI
 */
export async function extractVendorInvoice(imageBase64, mimeType, skuList, vendorAliases = []) {

  const supportedImageTypes = ['image/jpeg', 'image/png', 'image/gif', 'image/webp']
  const isPdf = mimeType === 'application/pdf'
  const isImage = supportedImageTypes.includes(mimeType)

  if (!isImage && !isPdf) {
    throw new Error(`Unsupported file type: ${mimeType}. Please upload a JPG, PNG, WebP image, or PDF.`)
  }

  try {
    console.log('Sending invoice to Claude AI for processing...')

    // Keep SKU list concise to avoid token limits
    const skuListCompact = skuList.map(s => ({
      id: s.id,
      code: s.sku_code,
      name: s.sku_name,
      uom: s.unit_of_measure
    }))

    const aliasesCompact = vendorAliases.map(a => ({
      vendor_item: a.vendor_item_name,
      sku_id: a.sku_id
    }))

    const data = await callClaude({
      model: 'claude-opus-4-7',
      max_tokens: 4096,
      messages: [{
        role: 'user',
        content: [
          {
            type: isPdf ? 'document' : 'image',
            source: {
              type: 'base64',
              media_type: mimeType,
              data: imageBase64
            }
          },
          {
            type: 'text',
            text: `You are an expert at reading vendor invoices for an aluminium hardware shop in India.

Extract all line items from this vendor invoice and match them to the internal SKU catalogue.

INTERNAL SKU CATALOGUE:
${JSON.stringify(skuListCompact)}

VENDOR-SPECIFIC ALIASES (use these first for matching):
${JSON.stringify(aliasesCompact)}

Extract and return a JSON object with this exact structure (return ONLY valid JSON, no markdown):
{
"invoice_no": "string or null",
"invoice_date": "YYYY-MM-DD or null",
"vendor_name": "string or null",
"subtotal": number or null,
"tax_amount": number or null,
"grand_total": number or null,
"line_items": [
  {
    "vendor_item_name": "exact name as on invoice",
    "quantity": number,
    "unit": "KGS/PCS/MTR etc",
    "rate": number,
    "amount": number,
    "matched_sku_id": "UUID from catalogue or null",
    "matched_sku_name": "internal SKU name or null",
    "match_confidence": number between 0-100,
    "match_method": "alias/ai/none"
  }
]
}

Quantity extraction rules (IMPORTANT):
1. ALWAYS prefer the quantity in PIECES (PCS / NOS / NUMBERS / count) when the invoice shows it.
2. Many invoices show multiple quantity columns per line (e.g. PCS and KGS, or PCS and MTR). In that case, set "quantity" to the PCS/NOS value and set "unit" to "PCS".
3. Only fall back to weight/length units (KGS, MTR, FT, SQM, etc.) if the invoice does NOT show a piece/number count for that line.
4. If you fall back, set "unit" to the actual unit shown on the invoice.

Matching rules:
1. First check vendor aliases - if vendor_item_name matches an alias exactly, use that SKU (confidence: 100, method: "alias")
2. Otherwise use semantic similarity - aluminium product names, sizes, types
3. Set confidence 80-100 for good matches, 50-79 for uncertain, below 50 for no match
4. If no match found, set matched_sku_id to null and confidence to 0`
          }
        ]
      }]
    })

    const text = data.content.find(block => block.type === 'text')?.text || '{}'

    // Clean the response text and parse JSON
    const cleanText = text.replace(/```json|```/g, '').trim()
    const result = JSON.parse(cleanText)

    console.log('Claude AI processing completed:', result)
    return result

  } catch (error) {
    console.error('Anthropic API error:', error)
    throw new Error(`AI processing failed: ${error.message}`)
  }
}

/**
 * Match a voice transcript to a list of line items (SKU + optional quantity).
 * The user may dictate multiple items in one breath, e.g.
 *   "10 pieces of aluminium pipe 25mm, 5 nos of L-bracket large, 20 sheets of channel"
 * Returns: [{ matched_sku_id, matched_sku_name, quantity, confidence }, ...]
 */
export async function extractInvoiceItemsFromVoice(transcript, skuList) {
  if (!transcript || !transcript.trim()) {
    return { items: [] }
  }

  const skuListCompact = skuList.map(s => ({
    id: s.id,
    code: s.sku_code,
    name: s.sku_name,
    uom: s.unit_of_measure
  }))

  const data = await callClaude({
    model: 'claude-opus-4-7',
    max_tokens: 2048,
    messages: [{
      role: 'user',
      content: `You are helping an aluminium hardware shop owner dictate an invoice in spoken English/Hindi mix.

The user dictated this (auto-transcribed, may have errors):
"${transcript}"

For each distinct item the user mentioned, return up to 3 candidate SKUs from the catalogue, ranked by likelihood.

SKU CATALOGUE:
${JSON.stringify(skuListCompact)}

Return ONLY a JSON object (no markdown, no commentary):
{
"items": [
  {
    "heard_as": "verbatim phrase from transcript (e.g. 'aluminium pipe')",
    "quantity": number (default 1 if not stated),
    "candidates": [
      { "sku_id": "UUID from catalogue", "sku_name": "internal SKU name", "confidence": 0-100 }
    ]
  }
]
}

Rules:
- One entry per distinct item mentioned. Order matches the order spoken.
- "PCS", "pieces", "nos", "numbers", "pcs", "pc" all mean pieces.
- If a quantity is mentioned (e.g. "10 pieces of X", "five X"), set quantity to that number. Otherwise default to 1.
- candidates: ALWAYS include up to 3 plausible SKUs from the catalogue, ranked by confidence (highest first).
- Confidence scoring:
* 90-100 = unmistakable single match
* 70-89  = strong match but other SKUs are similar
* 40-69  = partial match (e.g. user said only part of the name)
* 1-39   = weak guess
- Be liberal with candidates — if the user said only part of a SKU name (e.g. "channel" when several channel SKUs exist), include the top 3 most likely so the user can pick.
- Use semantic matching on aluminium product names, sizes, types.
- If you genuinely cannot find any plausible match, return candidates: [] for that item.`
    }]
  })

  const text = data.content.find(b => b.type === 'text')?.text || '{}'
  const cleanText = text.replace(/```json|```/g, '').trim()
  return JSON.parse(cleanText)
}

// JSON schema for extractCustomerInvoice — enforced by structured outputs, so
// the response is always parseable and has every field (null when unknown).
const nullable = (type) => ({ type: [type, 'null'] })
const CUSTOMER_INVOICE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['customer', 'source_invoice_number', 'invoice_date', 'due_date', 'tax_type', 'grand_total', 'line_items'],
  properties: {
    customer: {
      type: 'object',
      additionalProperties: false,
      required: ['name', 'gstin', 'state', 'matched_customer_id', 'match_confidence'],
      properties: {
        name: nullable('string'),
        gstin: nullable('string'),
        state: nullable('string'),
        matched_customer_id: nullable('string'),
        match_confidence: { type: 'number' }
      }
    },
    source_invoice_number: nullable('string'),
    invoice_date: nullable('string'),
    due_date: nullable('string'),
    tax_type: { type: 'string', enum: ['INTRA', 'INTER', 'UNKNOWN'] },
    grand_total: nullable('number'),
    line_items: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['description', 'hsn_code', 'quantity', 'unit', 'rate_excl_gst', 'gst_rate', 'line_total_incl_gst', 'candidates'],
        properties: {
          description: { type: 'string' },
          hsn_code: nullable('string'),
          quantity: { type: 'number' },
          unit: nullable('string'),
          rate_excl_gst: nullable('number'),
          gst_rate: nullable('number'),
          line_total_incl_gst: nullable('number'),
          candidates: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['sku_id', 'confidence'],
              properties: {
                sku_id: { type: 'string' },
                confidence: { type: 'number' }
              }
            }
          }
        }
      }
    }
  }
}

/**
 * Read an already-generated sales invoice (PDF or image) and extract what's
 * needed to recreate it: customer (matched to our customer list), dates,
 * GST type, and line items (matched to our SKU catalogue).
 */
export async function extractCustomerInvoice(files, skuList, customerList) {
  const content = fileBlocks(files)
  const multiNote = files.length > 1
    ? `These ${files.length} files are the pages of one invoice, in order. Read them together as a single invoice. If two photos overlap and show the same line, include that line once.\n\n`
    : ''

  const skuListCompact = skuList.map(s => ({
    id: s.id,
    code: s.sku_code,
    name: s.sku_name,
    uom: s.unit_of_measure,
    hsn: s.hsn_code || undefined
  }))
  const customerListCompact = customerList.map(c => ({
    id: c.id,
    name: c.customer_name,
    city: c.billing_city || undefined,
    gstin: c.gstin || undefined
  }))

  const data = await callClaude({
    model: 'claude-opus-5-5',
    max_tokens: 16000,
    fallbacks: 'default',
    output_config: {
      effort: 'medium',
      format: { type: 'json_schema', schema: CUSTOMER_INVOICE_SCHEMA }
    },
    messages: [{
      role: 'user',
      content: [
        ...content,
        {
          type: 'text',
          text: `${multiNote}This is a sales (outward) GST invoice from an aluminium hardware business in India. We want to recreate it in our system, so extract the buyer and every line item, and match them to our records.

OUR CUSTOMERS:
${JSON.stringify(customerListCompact)}

OUR SKU CATALOGUE:
${JSON.stringify(skuListCompact)}

Customer:
- The customer is the BUYER ("Bill to" / "Buyer" / "Consignee"), not the seller who issued the invoice.
- matched_customer_id: the id from OUR CUSTOMERS. A matching GSTIN is a certain match (confidence 100). Otherwise match on name and city; set null if none is plausible.

Dates: YYYY-MM-DD, or null if not shown.

tax_type: "INTER" if the invoice charges IGST, "INTRA" if it charges CGST + SGST, "UNKNOWN" if you can't tell.

Line items — one entry per invoice line, in order:
- quantity: prefer the piece count (PCS / NOS) when the invoice shows both pieces and weight/length; otherwise the quantity shown.
- rate_excl_gst: the per-unit rate BEFORE GST. If the invoice only shows a GST-inclusive rate, divide it by (1 + gst_rate/100).
- gst_rate: the GST percentage for the line (total of CGST + SGST, or IGST). If only an invoice-level rate is shown, use it for every line.
- line_total_incl_gst: the line amount including GST if shown or computable, else null.
- candidates: up to 3 SKUs from OUR SKU CATALOGUE ranked by likelihood, matching on product type, size and section. Confidence 90-100 = unmistakable, 70-89 = strong but similar SKUs exist, below 70 = uncertain. Empty array if nothing plausible.

grand_total: the invoice's final payable total.`
        }
      ]
    }]
  })

  if (data.stop_reason === 'refusal') {
    throw new Error('The AI declined to read this file. Please fill the invoice manually.')
  }
  if (data.stop_reason === 'max_tokens') {
    throw new Error('Invoice is too long to read in one go. Try uploading fewer pages.')
  }
  const text = data.content.find(b => b.type === 'text')?.text
  if (!text) throw new Error('AI returned no data')
  return JSON.parse(text)
}

// JSON schema for extractQuotationItems. Rates are nullable on purpose: most
// enquiry lists give only items and quantities, and the user fills the rates.
const QUOTATION_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['customer', 'items'],
  properties: {
    customer: {
      type: 'object',
      additionalProperties: false,
      required: ['name', 'gstin', 'matched_customer_id', 'match_confidence'],
      properties: {
        name: nullable('string'),
        gstin: nullable('string'),
        matched_customer_id: nullable('string'),
        match_confidence: { type: 'number' }
      }
    },
    items: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['description', 'quantity', 'unit', 'rate', 'candidates'],
        properties: {
          description: { type: 'string' },
          quantity: { type: 'number' },
          unit: nullable('string'),
          rate: nullable('number'),
          candidates: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['sku_id', 'confidence'],
              properties: {
                sku_id: { type: 'string' },
                confidence: { type: 'number' }
              }
            }
          }
        }
      }
    }
  }
}

/**
 * Read a list of items a customer wants priced (handwritten or typed enquiry,
 * WhatsApp screenshot, purchase order, old quotation or invoice) and extract
 * the items for a sales quotation, matched to our SKU catalogue. Lines with
 * only an item and a quantity are kept; rate is null when the file shows none.
 */
export async function extractQuotationItems(files, skuList, customerList) {
  const content = fileBlocks(files)
  const multiNote = files.length > 1
    ? `These ${files.length} files together make up one enquiry (for example several screenshots of one WhatsApp chat, or the pages of one list), in order. Combine the items from all of them into one list. Screenshots often overlap: when a line appears in two files only because the screenshots overlap, include it once; when the customer really writes an item twice, keep both.\n\n`
    : ''

  const skuListCompact = skuList.map(s => ({
    id: s.id,
    code: s.sku_code,
    name: s.sku_name,
    uom: s.unit_of_measure
  }))
  const customerListCompact = customerList.map(c => ({
    id: c.id,
    name: c.customer_name,
    city: c.billing_city || undefined,
    gstin: c.gstin || undefined
  }))

  const data = await callClaude({
    model: 'claude-opus-5-5',
    max_tokens: 16000,
    fallbacks: 'default',
    output_config: {
      effort: 'medium',
      format: { type: 'json_schema', schema: QUOTATION_SCHEMA }
    },
    messages: [{
      role: 'user',
      content: [
        ...content,
        {
          type: 'text',
          text: `${multiNote}An aluminium hardware shop in India wants to send a sales quotation for the items in this file. The file is usually a customer's enquiry: a handwritten or typed list, a WhatsApp screenshot, or a purchase order. It can also be an old quotation or invoice. Extract every item and match it to our records.

OUR CUSTOMERS:
${JSON.stringify(customerListCompact)}

OUR SKU CATALOGUE:
${JSON.stringify(skuListCompact)}

Customer:
- The customer is the buyer asking for the prices, not our shop. Many enquiry lists don't name anyone: then name and gstin are null, matched_customer_id is null and match_confidence is 0.
- matched_customer_id: the id from OUR CUSTOMERS. A matching GSTIN is a certain match (confidence 100). Otherwise match on name and city; set null if none is plausible.

Items: one entry per item line, in the order written. Include every line that names an item, even when it gives only the item and a quantity; skip totals, headings and notes.
- description: the item as written.
- quantity: the number asked for. Prefer the piece count (PCS / NOS) when both pieces and weight or length are shown. Use 1 if no quantity is written.
- unit: the unit as written, or null.
- rate: the price per unit, only when the file writes one for that line. Most enquiries have no prices, and then rate is null. Never estimate a price or take one from the catalogue; the shop fills in missing rates.
- candidates: up to 3 SKUs from OUR SKU CATALOGUE ranked by likelihood, matching on product type, size, section and finish; shorthand and spelling mistakes are common. Confidence 90-100 = unmistakable, 70-89 = strong but similar SKUs exist, below 70 = uncertain. Empty array if nothing plausible.`
        }
      ]
    }]
  })

  if (data.stop_reason === 'refusal') {
    throw new Error('The AI declined to read this file. Please fill the quotation manually.')
  }
  if (data.stop_reason === 'max_tokens') {
    throw new Error('The list is too long to read in one go. Try uploading fewer pages.')
  }
  const text = data.content.find(b => b.type === 'text')?.text
  if (!text) throw new Error('AI returned no data')
  return JSON.parse(text)
}

/**
 * Convert file to base64 string
 */
export function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const base64 = reader.result.split(',')[1] // Remove data:image/jpeg;base64, prefix
      resolve(base64)
    }
    reader.onerror = reject
    reader.readAsDataURL(file)
  })
}

const AI_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp']
export const MAX_AI_FILES = 10
// The server accepts requests up to 4.5 MB. Base64 makes files a third larger
// and the item and customer lists need room too, so all files together get 3 MB.
const AI_FILES_BUDGET = 3 * 1000 * 1000
const MAX_IMAGE_EDGE = 2400               // px; plenty for reading handwriting and small print
const MAX_IMAGE_BYTES = 1.5 * 1024 * 1024 // one photo never needs more than this
const MIN_IMAGE_BYTES = 120 * 1000        // below this, photos of small print get hard to read
// Sizes and qualities tried in turn until a photo fits its share of the budget
const JPEG_STEPS = [[2400, 0.85], [2000, 0.8], [1600, 0.75], [1280, 0.7], [1024, 0.65]]

const isPdfFile = (file) => file.type === 'application/pdf'
const readAsIs = async (file) => ({ base64: await fileToBase64(file), mimeType: file.type })

// Claude content blocks for prepared files ({ base64, mimeType })
function fileBlocks(files) {
  if (!files?.length) throw new Error('No file to read.')
  return files.map(({ base64, mimeType }) => {
    const source = { type: 'base64', media_type: mimeType, data: base64 }
    if (mimeType === 'application/pdf') return { type: 'document', source }
    if (AI_IMAGE_TYPES.includes(mimeType)) return { type: 'image', source }
    throw new Error(`Unsupported file type: ${mimeType}. Please upload a PDF, JPG, PNG or WebP.`)
  })
}

async function prepareImage(file, maxBytes) {
  const bitmap = await createImageBitmap(file).catch(() => null)
  if (!bitmap) {
    if (AI_IMAGE_TYPES.includes(file.type) && file.size <= maxBytes) return readAsIs(file)
    throw new Error(`Could not open "${file.name}". Please use JPG or PNG photos.`)
  }
  try {
    const longEdge = Math.max(bitmap.width, bitmap.height)
    if (longEdge <= MAX_IMAGE_EDGE && file.size <= maxBytes && AI_IMAGE_TYPES.includes(file.type)) {
      return readAsIs(file)
    }
    const canvas = document.createElement('canvas')
    const ctx = canvas.getContext('2d')
    for (const [edge, quality] of JPEG_STEPS) {
      const scale = Math.min(1, edge / longEdge)
      canvas.width = Math.round(bitmap.width * scale)
      canvas.height = Math.round(bitmap.height * scale)
      ctx.fillStyle = '#ffffff' // transparent PNGs would otherwise turn black
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
      const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', quality))
      if (!blob) throw new Error(`Could not prepare "${file.name}". Please try another photo.`)
      if (blob.size <= maxBytes) return { base64: await fileToBase64(blob), mimeType: 'image/jpeg' }
    }
    throw new Error(`"${file.name}" is too large to send with the others. Pick fewer files.`)
  } finally {
    bitmap.close()
  }
}

/**
 * Get uploaded files ready to send to the AI in one request: photos are
 * scaled down and re-saved as JPEG so that, together, they fit the server's
 * request limit (phone photos are often 5-10 MB each); PDFs are size-checked.
 * Returns [{ base64, mimeType }] in the order given.
 */
export async function prepareFilesForAI(fileList) {
  const files = Array.from(fileList || [])
  if (files.length === 0) throw new Error('No file selected.')
  if (files.length > MAX_AI_FILES) throw new Error(`Pick up to ${MAX_AI_FILES} files at a time.`)
  const odd = files.find(f => !isPdfFile(f) && !f.type.startsWith('image/'))
  if (odd) throw new Error(`"${odd.name}" is not a photo or PDF. Please upload JPG, PNG, WebP or PDF files.`)

  const pdfBytes = files.filter(isPdfFile).reduce((sum, f) => sum + f.size, 0)
  if (pdfBytes > AI_FILES_BUDGET) {
    throw new Error(files.length > 1
      ? 'These files are too large to read together (PDFs max 3 MB in all). Pick fewer, or use photos instead.'
      : 'This PDF is too large to read (max 3 MB). Upload a photo or a smaller PDF.')
  }
  const imageCount = files.filter(f => !isPdfFile(f)).length
  const perImage = imageCount ? Math.min(MAX_IMAGE_BYTES, (AI_FILES_BUDGET - pdfBytes) / imageCount) : 0
  if (imageCount && perImage < MIN_IMAGE_BYTES) throw new Error('Too much to send at once. Pick fewer files.')

  // One at a time: decoding several phone photos at once can run a phone out of memory
  const prepared = []
  for (const file of files) prepared.push(isPdfFile(file) ? await readAsIs(file) : await prepareImage(file, perImage))
  return prepared
}

/** One file: see prepareFilesForAI. Returns { base64, mimeType }. */
export async function prepareFileForAI(file) {
  const [prepared] = await prepareFilesForAI([file])
  return prepared
}

/**
 * The AI key is held by the server now, so the browser can't tell; kept for
 * callers that still ask.
 */
export function isAnthropicConfigured() {
  return true
}