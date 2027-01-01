import { useEffect, useRef, useState } from 'react'
import toast from 'react-hot-toast'
import { Download, Upload, AlertTriangle, CheckCircle } from 'lucide-react'
import { useAuth } from '../../hooks/useAuth'
import { fetchStockBySku, setStockLevels } from '../../services/stockService'
import { downloadStockTemplate, readStockSheet, planStockUpload } from '../../utils/stockSheet'
import Button from '../ui/Button'
import { Spinner } from '../ui/Spinner'

/**
 * Bulk stock upload: download a template of all SKUs with their stock filled
 * in, change the numbers counted, upload it, check the preview, then confirm.
 * A changed number replaces the stock; lowering stock needs an admin.
 */
export default function BulkStockUpload({ skus, onDone, onClose }) {
  const { user, isAdmin } = useAuth()
  const [stockBySku, setStockBySku] = useState(null)
  const [loadError, setLoadError] = useState('')
  const [busy, setBusy] = useState('') // 'template' | 'reading' | 'saving'
  const [plan, setPlan] = useState(null)
  const [fileName, setFileName] = useState('')
  const [fileError, setFileError] = useState('')
  const fileRef = useRef(null)

  useEffect(() => {
    fetchStockBySku().then(setStockBySku).catch(err => setLoadError(err.message))
  }, [])

  const activeSkus = skus.filter(s => s.is_active !== false)
    .sort((a, b) => String(a.sku_code).localeCompare(String(b.sku_code), undefined, { numeric: true }))

  const handleTemplate = async () => {
    setBusy('template')
    try {
      await downloadStockTemplate(activeSkus, stockBySku)
    } catch (err) {
      toast.error(`Could not create the template: ${err.message}`)
    } finally {
      setBusy('')
    }
  }

  const handleFile = async (e) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setBusy('reading')
    setFileError('')
    setPlan(null)
    try {
      const rows = await readStockSheet(file)
      const result = planStockUpload(rows, skus, stockBySku, { canReduce: isAdmin })
      setFileName(file.name)
      setPlan(result)
    } catch (err) {
      setFileError(err.message)
    } finally {
      setBusy('')
    }
  }

  const handleConfirm = async () => {
    setBusy('saving')
    try {
      const { updated } = await setStockLevels(plan.changes.map(c => ({ skuId: c.sku.id, newStock: c.newStock })), user?.id)
      toast.success(`Stock updated for ${updated} SKU${updated === 1 ? '' : 's'}`)
      onDone()
    } catch (err) {
      toast.error(`Could not update stock: ${err.message}`)
    } finally {
      setBusy('')
    }
  }

  if (loadError) return <p className="text-sm text-red-600">Could not load the current stock: {loadError}</p>
  if (!stockBySku) return <div className="flex justify-center py-10"><Spinner size="lg" /></div>

  const fileInput = (
    <input ref={fileRef} type="file" accept=".xlsx,.xls,.csv" className="hidden" onChange={handleFile} />
  )

  if (!plan) {
    return (
      <div className="space-y-5">
        {fileInput}
        <ol className="space-y-4 text-sm text-gray-700">
          <li className="flex gap-3">
            <span className="flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full bg-primary-100 text-xs font-semibold text-primary-700">1</span>
            <div className="flex-1">
              <p>Download the template. It lists all {activeSkus.length} active SKUs with their current stock.</p>
              <Button variant="outline" size="sm" className="mt-2" onClick={handleTemplate} loading={busy === 'template'}>
                <Download className="h-4 w-4 mr-1.5" />Download template
              </Button>
            </div>
          </li>
          <li className="flex gap-3">
            <span className="flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full bg-primary-100 text-xs font-semibold text-primary-700">2</span>
            <p className="flex-1">
              In the <b>Stock</b> column, change the number for the items you counted, in the unit shown. The number you
              type <b>replaces</b> the stock (10 → 20 makes it 20). Leave the other rows as they are; they won't be touched.
              {!isAdmin && <span className="block mt-1 text-xs text-gray-500">Only an admin can lower stock; rows that lower stock will be skipped.</span>}
            </p>
          </li>
          <li className="flex gap-3">
            <span className="flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full bg-primary-100 text-xs font-semibold text-primary-700">3</span>
            <div className="flex-1">
              <p>Upload the filled sheet. You'll see every change before it's saved.</p>
              <Button size="sm" className="mt-2" onClick={() => fileRef.current?.click()} loading={busy === 'reading'}>
                <Upload className="h-4 w-4 mr-1.5" />Upload filled sheet
              </Button>
              <p className="mt-1 text-xs text-gray-500">Excel (.xlsx) or CSV</p>
            </div>
          </li>
        </ol>
        {fileError && (
          <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{fileError}</div>
        )}
        <div className="flex justify-end pt-3 border-t">
          <Button variant="outline" onClick={onClose}>Close</Button>
        </div>
      </div>
    )
  }

  const { changes, unchangedCount, blankCount, problems, hint } = plan
  return (
    <div className="space-y-4">
      {fileInput}
      <p className="text-sm text-gray-600">From <span className="font-medium break-all">{fileName}</span></p>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center">
        {[
          ['Will change', changes.length, 'text-primary-700 bg-primary-50'],
          ['Not changed', unchangedCount, 'text-gray-700 bg-gray-50'],
          ['Left empty', blankCount, 'text-gray-700 bg-gray-50'],
          ['Skipped', problems.length, problems.length ? 'text-amber-800 bg-amber-50' : 'text-gray-700 bg-gray-50']
        ].map(([label, n, cls]) => (
          <div key={label} className={`rounded-lg p-2 ${cls}`}>
            <div className="text-xl font-semibold">{n}</div>
            <div className="text-xs">{label}</div>
          </div>
        ))}
      </div>

      {problems.length > 0 && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 p-3">
          <p className="flex items-center gap-1.5 text-sm font-medium text-amber-900">
            <AlertTriangle className="h-4 w-4" />These rows will be skipped
          </p>
          <ul className="mt-2 max-h-40 overflow-y-auto space-y-1 text-sm text-amber-900">
            {problems.map((p, i) => (
              <li key={i}>Row {p.row}{p.code ? ` (${p.code})` : ''}: {p.message}</li>
            ))}
          </ul>
        </div>
      )}

      {changes.length > 0 ? (
        <div className="max-h-72 overflow-y-auto rounded-lg border border-gray-200">
          <table className="w-full text-sm">
            <thead className="sticky top-0 bg-gray-50 text-left text-xs uppercase text-gray-500">
              <tr>
                <th className="px-3 py-2">SKU</th>
                <th className="px-3 py-2 text-right">Now</th>
                <th className="px-3 py-2 text-right">New</th>
                <th className="px-3 py-2 text-right">Change</th>
              </tr>
            </thead>
            <tbody>
              {changes.map(c => {
                const diff = Math.round((c.newStock - c.oldStock) * 1000) / 1000
                return (
                  <tr key={c.sku.id} className="border-t border-gray-100">
                    <td className="px-3 py-2">
                      <div className="font-medium text-gray-900">{c.sku.sku_name}</div>
                      <div className="text-xs text-gray-500">{c.sku.sku_code}</div>
                    </td>
                    <td className="px-3 py-2 text-right text-gray-600">{c.oldStock}</td>
                    <td className="px-3 py-2 text-right font-semibold">{c.newStock} <span className="font-normal text-gray-500">{c.sku.unit_of_measure}</span></td>
                    <td className={`px-3 py-2 text-right ${diff < 0 ? 'text-red-600' : 'text-green-700'}`}>{diff > 0 ? '+' : ''}{diff}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="flex items-start gap-1.5 rounded-lg bg-gray-50 p-3 text-sm text-gray-700">
          <CheckCircle className="h-4 w-4 mt-0.5 flex-shrink-0 text-gray-400" />
          <p>
            {hint || (problems.length
              ? 'Nothing can be saved from this file: see the skipped rows above.'
              : 'No stock was changed in this file. Change the number in the Stock column for the items you counted, save the file, and upload it again.')}
          </p>
        </div>
      )}

      <div className="flex flex-col-reverse sm:flex-row justify-end gap-2 pt-3 border-t">
        <Button variant="outline" onClick={() => fileRef.current?.click()} disabled={!!busy} className="w-full sm:w-auto">
          Choose another file
        </Button>
        <Button onClick={handleConfirm} loading={busy === 'saving'} disabled={changes.length === 0} className="w-full sm:w-auto">
          Update stock for {changes.length} SKU{changes.length === 1 ? '' : 's'}
        </Button>
      </div>
    </div>
  )
}
