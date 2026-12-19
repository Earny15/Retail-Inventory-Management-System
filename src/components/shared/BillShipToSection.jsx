import Select from '../ui/Select'
import { billToParty, shipToParty, locationLabel } from '../../utils/customerAddress'

/** One address block (Bill To or Ship To). */
export function PartyAddress({ party, className = '' }) {
  return (
    <div className={`p-4 bg-gray-50 rounded-lg text-sm space-y-0.5 ${className}`}>
      <p className="font-medium text-gray-900">{party.name || 'N/A'}</p>
      {party.locationName && <p className="font-medium text-primary-700">{party.locationName}</p>}
      {party.address && <p className="text-gray-600">{party.address}</p>}
      {party.cityState && <p className="text-gray-600">{party.cityState}</p>}
      {party.gstin && (
        <p className="text-gray-600 pt-1">GSTIN: <span className="font-mono">{party.gstin}</span></p>
      )}
      {(party.contactPerson || party.phone) && (
        <p className="text-gray-600">
          {[party.contactPerson, party.phone].filter(Boolean).join(' · ')}
        </p>
      )}
    </div>
  )
}

/**
 * Bill To (from the customer master, read-only) + Ship To (one of the
 * customer's locations; the Main Address is pre-selected by the page).
 * Used on the New/Edit Invoice, Note Keeping and Quotation pages.
 * Until locations exist (SQL not run, or still loading) Ship To simply shows
 * the customer's own address.
 */
export default function BillShipToSection({
  customer,
  locations = [],
  shipToLocationId,
  onShipToChange
}) {
  if (!customer) return null

  // Inactive locations aren't offered, except one already on this document
  const selectable = locations.filter(l => l.is_active || l.id === shipToLocationId)
  const options = selectable.map(l => ({
    value: l.id,
    label: locationLabel(l) + (l.is_active ? '' : ' (inactive)')
  }))
  const selectedLocation = locations.find(l => l.id === shipToLocationId) || null
  const hasOtherSites = selectable.some(l => !l.is_default)

  return (
    <div className="mt-4 grid grid-cols-1 md:grid-cols-2 gap-4">
      <div className="space-y-1">
        <span className="block text-sm font-medium text-gray-700">Bill To</span>
        <PartyAddress party={billToParty(customer)} />
      </div>
      <div className="space-y-1">
        {options.length > 0 ? (
          <Select
            label="Ship To"
            options={options}
            value={options.find(o => o.value === shipToLocationId) || null}
            onChange={(o) => onShipToChange(o?.value || null)}
            isSearchable={options.length > 6}
          />
        ) : (
          <span className="block text-sm font-medium text-gray-700">Ship To</span>
        )}
        <PartyAddress party={shipToParty(customer, selectedLocation)} className={options.length > 0 ? 'mt-2' : ''} />
        {options.length > 0 && !hasOtherSites && (
          <p className="text-xs text-gray-500">
            Only the main address so far. Add sites or branches in Customer Master to ship elsewhere.
          </p>
        )}
      </div>
    </div>
  )
}

/**
 * Read-only Bill To / Ship To for detail pages (stacked: these sit in
 * half-width cards). `shipTo` is the location row or null.
 */
export function BillShipToDetails({ customer, shipTo }) {
  if (!customer) return null
  return (
    <div className="space-y-3">
      <div className="space-y-1">
        <span className="block text-sm text-gray-600">Bill To</span>
        <PartyAddress party={billToParty(customer)} />
      </div>
      <div className="space-y-1">
        <span className="block text-sm text-gray-600">Ship To</span>
        <PartyAddress party={shipToParty(customer, shipTo)} />
      </div>
    </div>
  )
}
