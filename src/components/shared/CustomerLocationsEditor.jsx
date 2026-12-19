import { INDIAN_STATES } from '../../utils/indianStates'
import Input from '../ui/Input'
import Select from '../ui/Select'
import Button from '../ui/Button'
import { Badge } from '../ui/Badge'
import { Plus, Edit3, MapPin, ToggleLeft, ToggleRight, Trash2 } from 'lucide-react'

const EMPTY_LOCATION = {
  location_name: '', contact_person: '', phone: '',
  address_line1: '', address_line2: '', city: '', state: '', pincode: '', gstin: '',
  is_active: true
}

function validateLocation(draft) {
  const errors = {}
  if (!draft.location_name?.trim()) errors.location_name = 'Location name is required'
  if (!draft.address_line1?.trim()) errors.address_line1 = 'Address is required'
  if (!draft.city?.trim()) errors.city = 'City is required'
  if (!draft.state?.trim()) errors.state = 'State is required'
  return errors
}

function LocationForm({ draft, errors, onChange, onSave, onCancel }) {
  const field = (name) => ({
    value: draft[name] || '',
    onChange: (e) => onChange({ ...draft, [name]: e.target.value })
  })

  // This sits inside the customer <form>: Enter must save the location,
  // not submit the whole customer form. (The State dropdown marks its own
  // Enter-to-pick-an-option as handled, so that still works.)
  const onKeyDown = (e) => {
    if (e.key === 'Enter' && !e.defaultPrevented && e.target.tagName === 'INPUT') {
      e.preventDefault()
      onSave()
    }
  }

  return (
    <div className="border border-primary-200 bg-primary-50/40 rounded-lg p-3 space-y-3" onKeyDown={onKeyDown}>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <Input label="Location Name" required placeholder="e.g. Velachery Site, Warehouse 2"
          {...field('location_name')} error={errors.location_name} />
        <Input label="Contact Person" {...field('contact_person')} />
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <Input label="Phone" {...field('phone')} />
        <Input label="GSTIN (if different)" placeholder="Leave blank to use the customer's GSTIN"
          {...field('gstin')} />
      </div>
      <Input label="Address Line 1" required {...field('address_line1')} error={errors.address_line1} />
      <Input label="Address Line 2" {...field('address_line2')} />
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <Input label="City" required {...field('city')} error={errors.city} />
        <Select label="State" required options={INDIAN_STATES}
          value={INDIAN_STATES.find(s => s.value === draft.state) || null}
          onChange={(s) => onChange({ ...draft, state: s?.value || '' })} error={errors.state} />
        <Input label="PIN Code" {...field('pincode')} />
      </div>
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" size="sm" onClick={onCancel}>Cancel</Button>
        <Button type="button" size="sm" onClick={onSave}>Save Location</Button>
      </div>
    </div>
  )
}

/**
 * Ship-to locations inside the customer form. Fully controlled:
 *   locations      the customer's other sites as drafts ({ id? , _key, _dirty?, ...fields });
 *                  never the Main Address, which the database owns
 *   editing        { index, draft, errors } | null   (index -1 = new)
 *   mainAddress    live text of the customer's own address, for the Main Address row
 * Nothing is written to the database here; the customer form saves
 * the customer and its locations together.
 */
export default function CustomerLocationsEditor({ locations, onLocationsChange, editing, onEditingChange, available = true, mainAddress = '' }) {
  if (!available) {
    return (
      <div className="pt-2">
        <h4 className="font-medium text-gray-700">Ship-to Locations</h4>
        <p className="text-sm text-amber-700 bg-amber-50 border border-amber-200 rounded-lg p-3 mt-2">
          Locations aren't set up in the database yet. Run ADD-CUSTOMER-LOCATIONS.sql in Supabase to enable them.
        </p>
      </div>
    )
  }

  const startAdd = () => onEditingChange({ index: -1, draft: { ...EMPTY_LOCATION }, errors: {} })
  const startEdit = (index) => onEditingChange({ index, draft: { ...locations[index] }, errors: {} })

  const saveDraft = () => {
    const errors = validateLocation(editing.draft)
    if (Object.keys(errors).length) {
      onEditingChange({ ...editing, errors })
      return
    }
    const saved = { ...editing.draft, _dirty: true }
    if (editing.index === -1) {
      onLocationsChange([...locations, { ...saved, _key: `new-${Date.now()}` }])
    } else {
      onLocationsChange(locations.map((l, i) => (i === editing.index ? saved : l)))
    }
    onEditingChange(null)
  }

  const toggleActive = (index) => {
    onLocationsChange(locations.map((l, i) => (i === index ? { ...l, is_active: !l.is_active, _dirty: true } : l)))
  }

  // Only never-saved locations can be removed; saved ones are deactivated
  const removeUnsaved = (index) => onLocationsChange(locations.filter((_, i) => i !== index))

  return (
    <div className="pt-2 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h4 className="font-medium text-gray-700">Ship-to Locations</h4>
        {!editing && (
          <Button type="button" variant="outline" size="sm" onClick={startAdd}>
            <Plus className="h-4 w-4 mr-1" />Add Location
          </Button>
        )}
      </div>
      <p className="text-xs text-gray-500 -mt-2">
        The billing address above is the Bill To. Any of these locations can be chosen as the Ship To on invoices,
        note keeping and quotations; the Main Address is selected by default.
      </p>

      {/* The Main Address is created and kept in sync by the database — shown, never edited here */}
      <div className="flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50/50 p-3 text-sm">
        <MapPin className="h-4 w-4 mt-0.5 text-emerald-600 flex-shrink-0" />
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium text-gray-900">Main Address</span>
            <Badge variant="success">Default</Badge>
          </div>
          <div className="text-gray-600">{mainAddress || 'Fill in the address above'}</div>
          <div className="text-xs text-gray-500 mt-0.5">
            The customer's own address (shipping address if given, otherwise billing). Created and updated
            automatically, so there's no need to add it again.
          </div>
        </div>
      </div>

      {locations.length === 0 && !editing && (
        <p className="text-sm text-gray-500 italic">No other sites yet. Add one if this customer has goods delivered elsewhere.</p>
      )}

      {locations.map((loc, index) => (
        editing?.index === index ? (
          <LocationForm key={loc.id || loc._key} draft={editing.draft} errors={editing.errors}
            onChange={(draft) => onEditingChange({ ...editing, draft })} onSave={saveDraft} onCancel={() => onEditingChange(null)} />
        ) : (
          <div key={loc.id || loc._key}
            className={`flex items-start justify-between gap-3 rounded-lg border p-3 text-sm ${loc.is_active ? 'border-gray-200 bg-white' : 'border-gray-200 bg-gray-50 opacity-70'}`}>
            <div className="flex items-start gap-2 min-w-0">
              <MapPin className="h-4 w-4 mt-0.5 text-gray-400 flex-shrink-0" />
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium text-gray-900">{loc.location_name}</span>
                  {!loc.is_active && <Badge variant="danger">Inactive</Badge>}
                  {!loc.id && <Badge variant="info">New</Badge>}
                  {loc.id && loc._dirty && <Badge variant="warning">Edited</Badge>}
                </div>
                <div className="text-gray-600">
                  {[loc.address_line1, loc.address_line2, loc.city, loc.state, loc.pincode].filter(Boolean).join(', ')}
                </div>
                {(loc.gstin || loc.contact_person || loc.phone) && (
                  <div className="text-gray-500 text-xs mt-0.5">
                    {[loc.gstin && `GSTIN: ${loc.gstin}`, loc.contact_person, loc.phone].filter(Boolean).join(' · ')}
                  </div>
                )}
              </div>
            </div>
            {!editing && (
              <div className="flex gap-1 flex-shrink-0">
                <button type="button" title="Edit location" onClick={() => startEdit(index)}
                  className="p-1 text-gray-600 hover:text-primary-600 rounded hover:bg-primary-50"><Edit3 className="h-4 w-4" /></button>
                {loc.id ? (
                  <button type="button" title={loc.is_active ? 'Deactivate' : 'Activate'} onClick={() => toggleActive(index)}
                    className="p-1 rounded hover:bg-gray-100">
                    {loc.is_active ? <ToggleRight className="h-4 w-4 text-green-600" /> : <ToggleLeft className="h-4 w-4 text-gray-400" />}
                  </button>
                ) : (
                  <button type="button" title="Remove" onClick={() => removeUnsaved(index)}
                    className="p-1 text-red-500 hover:text-red-700 rounded hover:bg-red-50"><Trash2 className="h-4 w-4" /></button>
                )}
              </div>
            )}
          </div>
        )
      ))}

      {editing?.index === -1 && (
        <LocationForm draft={editing.draft} errors={editing.errors}
          onChange={(draft) => onEditingChange({ ...editing, draft })} onSave={saveDraft} onCancel={() => onEditingChange(null)} />
      )}
    </div>
  )
}
