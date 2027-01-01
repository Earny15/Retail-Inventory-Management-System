/**
 * Manual stock changes from the SKU master: "Add Stock" on one SKU (adds to
 * the stock) and the bulk upload (sets the stock to the uploaded number).
 *
 * Stock is one number per SKU, in the SKU's main unit, kept in the inventory
 * table. Inward entries add to it and invoices reduce it elsewhere. Every
 * change made here is also written to inventory_transactions, so it can be
 * traced later; if that write fails the stock change still stands.
 */
import { supabase } from './supabase'

const round3 = (n) => Math.round(n * 1000) / 1000

async function logChanges(entries) {
  if (!entries.length) return
  const { error } = await supabase.from('inventory_transactions').insert(entries)
  if (error) console.warn('Stock changed, but the history entry could not be saved:', error.message)
}

/**
 * Add `change` (negative to reduce) to one SKU's stock. Returns the new stock.
 */
export async function addStock({ skuId, change, note, userId }) {
  const qty = Number(change)
  if (!Number.isFinite(qty) || qty === 0) throw new Error('Enter a quantity other than 0.')

  const { data: rows, error: readError } = await supabase
    .from('inventory')
    .select('id, current_stock, reserved_stock')
    .eq('sku_id', skuId)
    .limit(1)
  if (readError) throw readError
  const row = rows?.[0]
  const before = Number(row?.current_stock) || 0
  const after = round3(before + qty)
  const now = new Date().toISOString()

  if (row) {
    const { error } = await supabase
      .from('inventory')
      .update({ current_stock: after, available_stock: round3(after - (Number(row.reserved_stock) || 0)), updated_at: now })
      .eq('id', row.id)
    if (error) throw error
  } else {
    const { error } = await supabase
      .from('inventory')
      .insert({ sku_id: skuId, current_stock: after, available_stock: after, reserved_stock: 0, updated_at: now })
    if (error) throw error
  }

  await logChanges([{
    sku_id: skuId,
    transaction_type: qty > 0 ? 'manual_add' : 'manual_reduce',
    quantity: qty,
    reference_type: 'sku_master',
    notes: [`Stock ${before} → ${after}`, note?.trim()].filter(Boolean).join(' · '),
    created_by: userId || null
  }])
  return after
}

/**
 * Current stock of every SKU: { [skuId]: { id, current_stock, reserved_stock } }
 */
export async function fetchStockBySku() {
  const { data, error } = await supabase.from('inventory').select('id, sku_id, current_stock, reserved_stock')
  if (error) throw error
  const map = {}
  for (const row of data || []) if (!map[row.sku_id]) map[row.sku_id] = row
  return map
}

/**
 * Bulk upload: set each listed SKU's stock to `newStock` (replacing the old
 * number). changes = [{ skuId, newStock }]. Reads the stock fresh, so the
 * history records what was really replaced. Returns { updated, unchanged }.
 */
export async function setStockLevels(changes, userId) {
  const current = await fetchStockBySku()
  const now = new Date().toISOString()
  const updates = []
  const inserts = []
  const history = []

  for (const { skuId, newStock } of changes) {
    const value = round3(Number(newStock))
    const row = current[skuId]
    const before = Number(row?.current_stock) || 0
    if (row && before === value) continue
    const fields = { current_stock: value, available_stock: round3(value - (Number(row?.reserved_stock) || 0)), updated_at: now }
    if (row) updates.push({ id: row.id, sku_id: skuId, ...fields })
    else inserts.push({ sku_id: skuId, reserved_stock: 0, ...fields })
    history.push({
      sku_id: skuId,
      transaction_type: 'bulk_upload',
      quantity: round3(value - before),
      reference_type: 'bulk_upload',
      notes: `Bulk upload: stock ${before} → ${value}`,
      created_by: userId || null
    })
  }

  // Existing rows are updated by id; the id is the primary key, so this only
  // ever updates rows (it never creates duplicates).
  for (let i = 0; i < updates.length; i += 500) {
    const { error } = await supabase.from('inventory').upsert(updates.slice(i, i + 500), { onConflict: 'id' })
    if (error) throw error
  }
  for (let i = 0; i < inserts.length; i += 500) {
    const { error } = await supabase.from('inventory').insert(inserts.slice(i, i + 500))
    if (error) throw error
  }
  await logChanges(history)
  return { updated: history.length, unchanged: changes.length - history.length }
}
