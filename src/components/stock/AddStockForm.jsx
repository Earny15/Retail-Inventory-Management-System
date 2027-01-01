import { useState } from 'react'
import toast from 'react-hot-toast'
import { useAuth } from '../../hooks/useAuth'
import { addStock } from '../../services/stockService'
import Button from '../ui/Button'
import Input from '../ui/Input'

const round3 = (n) => Math.round(n * 1000) / 1000

/**
 * Add stock to one SKU. Admins can also reduce it (damage, miscount).
 */
export default function AddStockForm({ sku, currentStock, onDone, onCancel }) {
  const { user, isAdmin } = useAuth()
  const [mode, setMode] = useState('add')
  const [qty, setQty] = useState('')
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)

  const unit = sku.unit_of_measure || ''
  const amount = Number(qty)
  const valid = qty !== '' && Number.isFinite(amount) && amount > 0
  const reducing = mode === 'reduce'
  const change = reducing ? -amount : amount
  const newStock = round3(currentStock + (valid ? change : 0))
  const belowZero = reducing && valid && newStock < 0

  const handleSubmit = async (e) => {
    e.preventDefault()
    if (!valid || belowZero || (reducing && !isAdmin)) return
    setSaving(true)
    try {
      const after = await addStock({ skuId: sku.id, change, note, userId: user?.id })
      toast.success(`${sku.sku_name}: stock is now ${after} ${unit}`)
      onDone(after)
    } catch (err) {
      toast.error(`Could not update stock: ${err.message}`)
    } finally {
      setSaving(false)
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div className="rounded-lg bg-gray-50 p-3">
        <div className="font-medium text-gray-900">{sku.sku_name}</div>
        <div className="text-sm text-gray-500">{sku.sku_code}</div>
        <div className="mt-2 text-sm text-gray-700">
          Current stock: <span className="font-semibold">{currentStock} {unit}</span>
        </div>
      </div>

      {isAdmin && (
        <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Add or reduce">
          {[['add', 'Add stock'], ['reduce', 'Reduce stock']].map(([value, label]) => (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={mode === value}
              onClick={() => setMode(value)}
              className={`rounded-lg border px-3 py-2 text-sm font-medium ${mode === value
                ? (value === 'add' ? 'border-green-500 bg-green-50 text-green-800' : 'border-red-400 bg-red-50 text-red-800')
                : 'border-gray-300 text-gray-600 hover:bg-gray-50'}`}
            >
              {label}
            </button>
          ))}
        </div>
      )}

      <Input
        label={`Quantity to ${reducing ? 'reduce' : 'add'}${unit ? ` (${unit})` : ''}`}
        type="number"
        step="any"
        min="0"
        inputMode="decimal"
        autoFocus
        value={qty}
        onChange={(e) => setQty(e.target.value)}
        placeholder="0"
      />
      <Input
        label="Note (optional)"
        value={note}
        onChange={(e) => setNote(e.target.value)}
        placeholder={reducing ? 'e.g. Damaged, counted wrong' : 'e.g. Opening stock, found in godown'}
      />

      {valid && (belowZero ? (
        <p className="text-sm text-red-600">Stock can't go below 0 (only {currentStock} {unit} in stock).</p>
      ) : (
        <p className="text-sm text-gray-700">
          New stock: <span className={`font-semibold ${reducing ? 'text-red-700' : 'text-green-700'}`}>{newStock} {unit}</span>
        </p>
      ))}
      {!isAdmin && <p className="text-xs text-gray-500">Only an admin can reduce stock.</p>}

      <div className="flex flex-col-reverse sm:flex-row justify-end gap-2 pt-3 border-t">
        <Button variant="outline" type="button" onClick={onCancel} className="w-full sm:w-auto">Cancel</Button>
        <Button type="submit" loading={saving} disabled={!valid || belowZero} className="w-full sm:w-auto">
          {reducing ? 'Reduce stock' : 'Add stock'}
        </Button>
      </div>
    </form>
  )
}
