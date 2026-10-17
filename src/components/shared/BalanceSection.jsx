import React from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '../ui/Card'
import { round2, resolveBalance } from '../../utils/balance'

const formatCurrency = (amount) => new Intl.NumberFormat('en-IN', {
  style: 'currency', currency: 'INR', minimumFractionDigits: 2
}).format(amount || 0)

/** Read-only view for detail pages. Renders nothing when the section is off. */
export function BalanceDetails({ record }) {
  if (!record?.show_balance) return null
  const rows = [
    ['Current Bill Value', record.balance_current_bill ?? record.total_amount],
    ['Old Balance', record.balance_old]
  ]
  return (
    <Card>
      <CardHeader><CardTitle>Balance Details</CardTitle></CardHeader>
      <CardContent>
        <div className="bg-gray-50 rounded-lg p-6 space-y-3 md:max-w-md md:ml-auto">
          {rows.map(([label, value]) => (
            <div key={label} className="flex justify-between text-sm">
              <span>{label}:</span>
              <span className="font-medium">{formatCurrency(value)}</span>
            </div>
          ))}
          <div className="border-t pt-3 flex justify-between text-lg font-bold">
            <span>Total Balance:</span>
            <span className="text-navy-600">{formatCurrency(record.balance_total)}</span>
          </div>
        </div>
      </CardContent>
    </Card>
  )
}

export default function BalanceSection({ balance, onChange, billTotal }) {
  const { currentBill, total } = resolveBalance(balance, billTotal)
  const set = (patch) => onChange({ ...balance, ...patch })
  const inputClass = 'w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-primary-400 focus:border-primary-400 disabled:bg-gray-100 disabled:text-gray-400'

  return (
    <Card>
      <CardHeader>
        <label className="flex items-center gap-3 cursor-pointer select-none">
          <input
            type="checkbox"
            checked={balance.enabled}
            onChange={(e) => set({ enabled: e.target.checked })}
            className="h-4 w-4 text-navy-600 rounded"
          />
          <CardTitle>Balance Details</CardTitle>
        </label>
        <p className="text-xs text-gray-500 mt-1 ml-7">
          Tick to add old balance — it will be printed at the end of the PDF.
        </p>
      </CardHeader>
      <CardContent>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Current Bill Value</label>
            <input
              type="number" step="0.01"
              disabled={!balance.enabled}
              value={currentBill}
              onChange={(e) => set({ currentBill: e.target.value === '' ? 0 : parseFloat(e.target.value) || 0 })}
              className={inputClass}
            />
            {balance.enabled && balance.currentBill != null && round2(balance.currentBill) !== round2(billTotal) && (
              <button
                type="button"
                onClick={() => set({ currentBill: null })}
                className="mt-1 text-xs text-navy-600 hover:underline"
              >
                Reset to bill total ({formatCurrency(billTotal)})
              </button>
            )}
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Old Balance</label>
            <input
              type="number" step="0.01"
              disabled={!balance.enabled}
              value={balance.oldBalance}
              placeholder="0.00"
              onChange={(e) => set({ oldBalance: e.target.value === '' ? '' : parseFloat(e.target.value) || 0 })}
              className={inputClass}
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Total Balance</label>
            <div className={`px-3 py-2 rounded-lg text-sm font-bold ${balance.enabled ? 'bg-gray-50 text-navy-600' : 'bg-gray-100 text-gray-400'}`}>
              {formatCurrency(total)}
            </div>
          </div>
        </div>
      </CardContent>
    </Card>
  )
}
