import { supabase } from './supabase'
import { sortLocations } from '../utils/customerAddress'

// Customer ship-to locations (table created by ADD-CUSTOMER-LOCATIONS.sql).
//
// Every read here tolerates the table not existing yet, so the app keeps
// working exactly as before if the app is deployed ahead of the SQL.

export function isMissingLocationsTable(error) {
  if (!error) return false
  if (error.code === '42P01' || error.code === 'PGRST205') return true
  const msg = error.message || ''
  return msg.includes('customer_locations') && (msg.includes('does not exist') || msg.includes('schema cache'))
}

// -> { available, locations } with the Main Address first.
// available=false means the SQL hasn't been run.
export async function fetchCustomerLocations(customerId) {
  const { data, error } = await supabase
    .from('customer_locations')
    .select('*')
    .eq('customer_id', customerId)
  if (error) {
    if (isMissingLocationsTable(error)) return { available: false, locations: [] }
    throw error
  }
  return { available: true, locations: sortLocations(data) }
}

// -> { [customer_id]: number of active extra sites } (the Main Address,
// which every customer has, isn't counted)
export async function fetchLocationCounts() {
  const { data, error } = await supabase
    .from('customer_locations')
    .select('*')
  if (error) {
    if (isMissingLocationsTable(error)) return {}
    throw error
  }
  const counts = {}
  for (const row of data || []) {
    if (row.is_active && !row.is_default) counts[row.customer_id] = (counts[row.customer_id] || 0) + 1
  }
  return counts
}

// Adds `ship_to` (the location row, or null) to each document that has a
// ship_to_location_id. Documents that already carry `ship_to` are left as is.
// On any error the documents come back unchanged, so a PDF still renders
// (with the customer's own address) rather than failing.
export async function attachShipTo(records) {
  const list = records || []
  const needs = (r) => r?.ship_to_location_id && r.ship_to === undefined
  const ids = [...new Set(list.filter(needs).map(r => r.ship_to_location_id))]
  if (ids.length === 0) return list

  const { data, error } = await supabase
    .from('customer_locations')
    .select('*')
    .in('id', ids)
  if (error) {
    console.warn('Could not load ship-to locations:', error)
    return list
  }
  const byId = new Map((data || []).map(l => [l.id, l]))
  return list.map(r => (needs(r) ? { ...r, ship_to: byId.get(r.ship_to_location_id) || null } : r))
}

export async function withShipTo(record) {
  if (!record) return record
  const [withLocation] = await attachShipTo([record])
  return withLocation
}

// The ship_to_location_id field to write on a document insert/update.
// Only sent when there is something to say, so saving still works on a
// database where the column doesn't exist yet (no location chosen).
//   existing: the document row being edited (null when creating)
export function shipToDbField(shipToLocationId, existing = null) {
  if (shipToLocationId) return { ship_to_location_id: shipToLocationId }
  if (existing && existing.ship_to_location_id !== undefined) return { ship_to_location_id: null }
  return {}
}

const LOCATION_FIELDS = [
  'location_name', 'contact_person', 'phone', 'address_line1', 'address_line2',
  'city', 'state', 'pincode', 'gstin', 'is_active'
]

function toRow(draft) {
  const row = {}
  for (const f of LOCATION_FIELDS) {
    const v = draft[f]
    row[f] = typeof v === 'string' ? (v.trim() || null) : v
  }
  if (row.gstin) row.gstin = row.gstin.toUpperCase()
  row.is_active = draft.is_active !== false
  return row
}

// Persist the locations edited in the customer form. Drafts carry `_dirty`
// when changed; drafts without an id are new. Locations are never deleted
// (old documents may point at them) — they're deactivated instead. The
// Main Address is owned by the database (synced from the customer) and is
// never written from here.
export async function saveCustomerLocations(customerId, drafts, userId) {
  const changed = (drafts || []).filter(d => d._dirty && !d.is_default)
  const inserts = changed.filter(d => !d.id).map(d => ({
    ...toRow(d),
    customer_id: customerId,
    ...(userId ? { created_by: userId } : {})
  }))
  const updates = changed.filter(d => d.id)

  if (inserts.length) {
    const { error } = await supabase.from('customer_locations').insert(inserts)
    if (error) throw error
  }
  for (const d of updates) {
    const { error } = await supabase
      .from('customer_locations')
      .update({ ...toRow(d), updated_at: new Date().toISOString() })
      .eq('id', d.id)
    if (error) throw error
  }
  return { inserted: inserts.length, updated: updates.length }
}
