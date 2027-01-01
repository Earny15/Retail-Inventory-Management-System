/**
 * Bulk stock upload: the downloadable template, reading a filled-in sheet
 * (Excel or CSV), and working out what will change before anything is saved.
 *
 * Rows are matched to SKUs by SKU Code. "New Stock" replaces the current
 * stock; a blank New Stock leaves that SKU as it is. The stock is in each
 * SKU's main unit (the Unit column is there for reference only).
 */

export const TEMPLATE_HEADERS = ['SKU Code', 'SKU Name', 'Unit', 'Current Stock', 'New Stock']

const loadXlsx = () => import('xlsx') // only loaded when the bulk upload is used

const round3 = (n) => Math.round(n * 1000) / 1000
const norm = (v) => String(v ?? '').trim()
const normCode = (v) => norm(v).toUpperCase()
const normHeader = (v) => norm(v).toLowerCase().replace(/[^a-z]/g, '')

/**
 * Download the template: every SKU given, with its current stock and an
 * empty New Stock column to fill in.
 */
export async function downloadStockTemplate(skus, stockBySku) {
  const XLSX = await loadXlsx()
  const rows = skus.map(s => [
    s.sku_code,
    s.sku_name,
    s.unit_of_measure || '',
    Number(stockBySku[s.id]?.current_stock) || 0,
    null
  ])
  const sheet = XLSX.utils.aoa_to_sheet([TEMPLATE_HEADERS, ...rows])
  sheet['!cols'] = [{ wch: 14 }, { wch: 42 }, { wch: 8 }, { wch: 14 }, { wch: 12 }]

  const help = XLSX.utils.aoa_to_sheet([
    ['How to update stock with this sheet'],
    [''],
    ['1. On the "Stock" sheet, type the counted stock in the New Stock column.'],
    ['2. Leave New Stock empty for items you are not changing.'],
    ['3. New Stock replaces the current stock: if Current Stock is 10 and you type 20, the stock becomes 20.'],
    ['4. Type the stock in the unit shown in the Unit column.'],
    ['5. Do not change the SKU Code column: it is how each row is matched to the item.'],
    ['6. Save the file and upload it in SKU Master → Bulk Stock Upload. You will see what changes before it is saved.']
  ])
  help['!cols'] = [{ wch: 100 }]

  const book = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(book, sheet, 'Stock')
  XLSX.utils.book_append_sheet(book, help, 'How to use')
  XLSX.writeFile(book, `Stock_Update_${new Date().toISOString().slice(0, 10)}.xlsx`)
}

/**
 * Read an uploaded sheet (.xlsx, .xls or .csv). Returns the rows of the
 * "Stock" sheet (or the first sheet) as arrays of cell values.
 */
export async function readStockSheet(file) {
  const XLSX = await loadXlsx()
  let book
  try {
    book = XLSX.read(await file.arrayBuffer(), { type: 'array' })
  } catch {
    throw new Error('Could not read this file. Upload the Excel template (.xlsx) or a CSV file.')
  }
  const name = book.SheetNames.find(n => n.trim().toLowerCase() === 'stock') || book.SheetNames[0]
  if (!name) throw new Error('This file has no sheets.')
  return XLSX.utils.sheet_to_json(book.Sheets[name], { header: 1, defval: '', raw: true, blankrows: false })
}

function parseStockValue(raw) {
  if (typeof raw === 'number') return raw
  const text = norm(raw).replace(/,/g, '')
  if (!/^-?\d+(\.\d+)?$/.test(text)) return NaN
  return Number(text)
}

/**
 * Work out what the upload will do, without saving anything.
 *   rows        sheet rows from readStockSheet
 *   skus        all SKUs ({ id, sku_code, sku_name, unit_of_measure })
 *   stockBySku  { [skuId]: { current_stock } }
 *   canReduce   whether this user may lower stock (admins only)
 * Returns { changes, unchangedCount, blankCount, problems }:
 *   changes   [{ sku, oldStock, newStock }] to be saved
 *   problems  [{ row, code, message }] rows that will be skipped
 */
export function planStockUpload(rows, skus, stockBySku, { canReduce }) {
  const headerIndex = rows.findIndex(r => r.some(c => normHeader(c) === 'skucode'))
  if (headerIndex === -1) throw new Error('Could not find the "SKU Code" column. Please use the downloaded template.')
  const header = rows[headerIndex].map(normHeader)
  const codeCol = header.indexOf('skucode')
  const newCol = header.indexOf('newstock')
  if (newCol === -1) throw new Error('Could not find the "New Stock" column. Please use the downloaded template.')

  const skuByCode = new Map(skus.map(s => [normCode(s.sku_code), s]))
  const problems = []
  const candidates = []
  let blankCount = 0

  rows.slice(headerIndex + 1).forEach((r, i) => {
    const rowNumber = headerIndex + i + 2 // as numbered in Excel
    const code = norm(r[codeCol])
    const rawValue = r[newCol]
    if (norm(rawValue) === '') {
      if (code) blankCount++
      return
    }
    if (!code) return problems.push({ row: rowNumber, code: '', message: 'New Stock is filled but SKU Code is empty' })
    const sku = skuByCode.get(normCode(code))
    if (!sku) return problems.push({ row: rowNumber, code, message: 'No SKU with this code' })
    const value = parseStockValue(rawValue)
    if (!Number.isFinite(value)) return problems.push({ row: rowNumber, code, message: `"${norm(rawValue)}" is not a number` })
    if (value < 0) return problems.push({ row: rowNumber, code, message: 'Stock cannot be negative' })
    candidates.push({ row: rowNumber, code, sku, newStock: round3(value) })
  })

  // A SKU listed twice with a New Stock is ambiguous: skip it and say so
  const rowsBySku = new Map()
  for (const c of candidates) rowsBySku.set(c.sku.id, [...(rowsBySku.get(c.sku.id) || []), c.row])

  const changes = []
  let unchangedCount = 0
  const reported = new Set()
  for (const c of candidates) {
    const dupRows = rowsBySku.get(c.sku.id)
    if (dupRows.length > 1) {
      if (!reported.has(c.sku.id)) {
        reported.add(c.sku.id)
        problems.push({ row: dupRows[0], code: c.code, message: `Listed more than once (rows ${dupRows.join(', ')}); keep one row` })
      }
      continue
    }
    const oldStock = round3(Number(stockBySku[c.sku.id]?.current_stock) || 0)
    if (c.newStock === oldStock) { unchangedCount++; continue }
    if (c.newStock < oldStock && !canReduce) {
      problems.push({ row: c.row, code: c.code, message: `Only an admin can reduce stock (${oldStock} → ${c.newStock})` })
      continue
    }
    changes.push({ sku: c.sku, oldStock, newStock: c.newStock })
  }
  problems.sort((a, b) => a.row - b.row)
  return { changes, unchangedCount, blankCount, problems }
}
