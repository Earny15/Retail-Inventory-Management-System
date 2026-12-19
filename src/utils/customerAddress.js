// Bill To / Ship To address helpers, shared by the document pages and PDFs.
//
// Bill To is always the customer master record. Ship To is the chosen
// location (customer_locations row). Every customer has one default
// "Main Address" location that the database keeps in sync with the
// customer's own address; for it — and when no location is set — Ship To is
// read straight from the customer: shipping address, else billing address,
// exactly what documents printed before ship-to locations existed.

const join = (parts) => parts.filter(Boolean).join(', ')

export function billToParty(customer) {
  const c = customer || {}
  return {
    name: c.customer_name || '',
    locationName: '',
    address: join([c.billing_address_line1, c.billing_address_line2]),
    cityState: join([c.billing_city, c.billing_state, c.billing_pincode]),
    gstin: c.gstin || '',
    contactPerson: '',
    phone: c.phone || ''
  }
}

export function shipToParty(customer, location) {
  const c = customer || {}
  if (location && !location.is_default) {
    return {
      name: c.customer_name || '',
      locationName: location.location_name || '',
      address: join([location.address_line1, location.address_line2]),
      cityState: join([location.city, location.state, location.pincode]),
      // A branch in another state has its own GSTIN; otherwise it's the customer's
      gstin: location.gstin || c.gstin || '',
      contactPerson: location.contact_person || '',
      phone: location.phone || ''
    }
  }
  if (!(c.shipping_address_line1 || c.shipping_city)) return billToParty(c)
  return {
    ...billToParty(c),
    address: join([c.shipping_address_line1, c.shipping_address_line2]),
    cityState: join([c.shipping_city, c.shipping_state, c.shipping_pincode])
  }
}

export function locationLabel(location) {
  if (!location) return ''
  const place = join([location.city, location.state])
  return place ? `${location.location_name} — ${place}` : location.location_name
}

// Main Address first, then the other locations by name
export function sortLocations(locations) {
  return [...(locations || [])].sort((a, b) =>
    (b.is_default ? 1 : 0) - (a.is_default ? 1 : 0) ||
    (a.location_name || '').localeCompare(b.location_name || ''))
}
