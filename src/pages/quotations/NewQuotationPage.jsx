import React, { useState, useMemo, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { supabase } from '../../services/supabase'
import { useQuotations } from '../../hooks/useQuotations'
import { useCustomerLocations } from '../../hooks/useCustomerLocations'
import BillShipToSection from '../../components/shared/BillShipToSection'
import { extractQuotationItems, prepareFilesForAI, MAX_AI_FILES } from '../../services/anthropic'
import { currencyToWords } from '../../utils/numberToWords'
import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/Card'
import Button from '../../components/ui/Button'
import Input from '../../components/ui/Input'
import Select from '../../components/ui/Select'
import { Spinner } from '../../components/ui/Spinner'
import { Table, TableHead, TableBody, TableRow, TableHeader, TableCell } from '../../components/ui/Table'
import { Plus, Trash2, CheckCircle, Sparkles, Loader2, Undo2 } from 'lucide-react'
import toast from 'react-hot-toast'

const formatCurrency = (amount) => {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: 2
  }).format(amount || 0)
}

const todayISO = () => new Date().toISOString().split('T')[0]

// Items whose best match is at least this confident are picked automatically
const AUTO_MATCH_THRESHOLD = 85

// A row needs a rate when it has an item (or AI text) but no positive price
const needsRate = (item) => Boolean(item.sku_id || item.aiText) && !(Number(item.sellingPrice) > 0)

// Under an AI-filled row: what the AI read, and, until an item is chosen,
// its best guesses as one-tap buttons.
function AiRowNote({ item, onPick }) {
  if (!item.aiText) return null
  return (
    <div className="mt-1 text-xs text-gray-500">
      <span>Read as “{item.aiText}”</span>
      {!item.sku_id && (item.aiCandidates?.length > 0 ? (
        <div className="mt-1 flex flex-wrap gap-1">
          <span className="text-amber-700 py-0.5">Pick:</span>
          {item.aiCandidates.map(c => (
            <button
              key={c.sku.id}
              type="button"
              onClick={() => onPick(c.sku.id)}
              className="px-2 py-0.5 rounded-full border border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100"
            >
              {c.sku.sku_name}
            </button>
          ))}
        </div>
      ) : (
        <span className="text-amber-700"> · no match found, choose the item above</span>
      ))}
    </div>
  )
}

export default function NewQuotationPage() {
  const navigate = useNavigate()
  const { createQuotation, isCreating } = useQuotations()

  const [selectedCustomerId, setSelectedCustomerId] = useState(null)
  const [shipToLocationId, setShipToLocationId] = useState(null) // null = customer's own address
  const [quotationDate, setQuotationDate] = useState(todayISO())
  const [validityDate, setValidityDate] = useState('')
  const [notes, setNotes] = useState('')
  const [lineItems, setLineItems] = useState([
    { id: Date.now(), sku_id: null, qty: '', unit: '', sellingPrice: 0 }
  ])

  // Fill with AI: how many files are being read (0 = idle), a summary of the
  // last fill (drives the review banner) and a snapshot of the form before it,
  // so the user can undo.
  const [aiReadingCount, setAiReadingCount] = useState(0)
  const [aiFill, setAiFill] = useState(null)
  const aiFileInputRef = useRef(null)
  const preAiSnapshotRef = useRef(null)

  // Fetch customers (full rows: the Bill To panel shows the whole billing address)
  const { data: customers = [] } = useQuery({
    queryKey: ['customers'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('customers')
        .select('*')
        .order('customer_name')
      if (error) throw error
      return data
    }
  })

  // Fetch SKUs
  const { data: skus = [] } = useQuery({
    queryKey: ['skus'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('skus')
        .select('id, sku_code, sku_name, unit_of_measure, selling_price')
        .order('sku_name')
      if (error) {
        const { data: fallback, error: err2 } = await supabase
          .from('skus')
          .select('id, sku_code, sku_name, unit_of_measure')
          .order('sku_name')
        if (err2) throw err2
        return fallback
      }
      return data
    }
  })

  const selectedCustomer = useMemo(
    () => customers.find(c => c.id === selectedCustomerId),
    [customers, selectedCustomerId]
  )

  const { locations: customerLocations, defaultLocationId } = useCustomerLocations(selectedCustomerId)
  // Ship To actually used: the user's pick, else the customer's Main Address
  const shipToId = shipToLocationId || defaultLocationId

  // A new customer means a new set of locations: back to their Main Address
  const selectCustomer = (customerId) => {
    setSelectedCustomerId(customerId)
    setShipToLocationId(null)
  }

  // Sorted here: the shared customers cache may arrive in any order
  const customerOptions = useMemo(() =>
    customers
      .map(c => ({
        value: c.id,
        label: `${c.customer_name} - ${c.billing_city || ''}`
      }))
      .sort((a, b) => a.label.localeCompare(b.label)),
    [customers]
  )

  const skuOptions = useMemo(() =>
    skus.map(s => ({
      value: s.id,
      label: `${s.sku_code} - ${s.sku_name}`
    })),
    [skus]
  )

  const addLineItem = () => {
    setLineItems(prev => [...prev, {
      id: Date.now(),
      sku_id: null,
      qty: '',
      unit: '',
      sellingPrice: 0
    }])
  }

  const removeLineItem = (index) => {
    if (lineItems.length <= 1) return
    setLineItems(prev => prev.filter((_, i) => i !== index))
  }

  const updateLineItem = (index, field, value) => {
    setLineItems(prev => {
      const updated = [...prev]
      updated[index] = { ...updated[index], [field]: value }
      return updated
    })
  }

  const handleSkuSelect = (index, skuId) => {
    const sku = skus.find(s => s.id === skuId)
    if (sku) {
      setLineItems(prev => {
        const updated = [...prev]
        updated[index] = {
          ...updated[index],
          sku_id: skuId,
          unit: sku.unit_of_measure || '',
          // AI-filled rows keep the rate from the file, or stay blank for the user
          sellingPrice: updated[index].fromAi ? updated[index].sellingPrice : (sku.selling_price || 0)
        }
        return updated
      })
    }
  }

  // Fill with AI: read a customer's enquiry (one or more photos or PDFs, read
  // together as one list) and fill the items. Lines that give only an item and
  // a quantity are kept, with the rate left blank for the user to enter.
  const handleAiFileSelected = async (e) => {
    const files = Array.from(e.target.files || [])
    e.target.value = ''
    if (files.length === 0) return
    if (files.length > MAX_AI_FILES) {
      toast.error(`Pick up to ${MAX_AI_FILES} files at a time`)
      return
    }
    const sourceLabel = files.length === 1 ? files[0].name : `${files.length} files`
    if (skus.length === 0) {
      toast.error('The item list is still loading — try again in a second.')
      return
    }

    setAiReadingCount(files.length)
    try {
      const prepared = await prepareFilesForAI(files)
      const result = await extractQuotationItems(prepared, skus, customers)
      const lines = result.items || []
      if (lines.length === 0) {
        toast.error(`No items found in ${sourceLabel}`)
        return
      }

      preAiSnapshotRef.current = { selectedCustomerId, shipToLocationId, lineItems }
      const warnings = []

      // Customer: an exact GSTIN match wins; otherwise trust the AI only when
      // confident. Enquiry lists often name nobody: then keep the current pick.
      const ext = result.customer || {}
      const normGstin = (g) => (g || '').replace(/\s/g, '').toUpperCase()
      let customer = ext.gstin ? customers.find(c => c.gstin && normGstin(c.gstin) === normGstin(ext.gstin)) : null
      if (!customer && ext.match_confidence >= 80) {
        customer = customers.find(c => c.id === ext.matched_customer_id) || null
      }
      if (customer) {
        if (customer.id !== selectedCustomerId) selectCustomer(customer.id)
      } else if (ext.name || ext.gstin) {
        warnings.push(`Customer "${ext.name || ext.gstin}" not found — select or add them.`)
      }

      const now = Date.now()
      const filled = lines.map((line, idx) => {
        const candidates = (line.candidates || [])
          .map(c => ({ ...c, sku: skus.find(s => s.id === c.sku_id) }))
          .filter(c => c.sku)
          .sort((a, b) => b.confidence - a.confidence)
          .slice(0, 3)
        const top = candidates[0]
        const sku = top && top.confidence >= AUTO_MATCH_THRESHOLD ? top.sku : null
        const rate = Number(line.rate) > 0 ? Number(line.rate) : null
        return {
          id: now + idx,
          sku_id: sku?.id || null,
          qty: Number(line.quantity) > 0 ? Number(line.quantity) : 1,
          unit: sku?.unit_of_measure || line.unit || '',
          sellingPrice: rate ?? '',
          fromAi: true,
          aiText: line.description,
          aiCandidates: sku ? [] : candidates
        }
      })
      setLineItems(filled)
      setAiFill({ fileName: sourceLabel, fileNames: files.map(f => f.name), warnings })
      toast.success(`Filled ${filled.length} item${filled.length > 1 ? 's' : ''} from ${sourceLabel} — review before generating`)
    } catch (err) {
      console.error('AI fill failed:', err)
      toast.error(`AI fill failed: ${err.message}`)
    } finally {
      setAiReadingCount(0)
    }
  }

  const undoAiFill = () => {
    const s = preAiSnapshotRef.current
    if (s) {
      setSelectedCustomerId(s.selectedCustomerId)
      setShipToLocationId(s.shipToLocationId)
      setLineItems(s.lineItems)
    }
    preAiSnapshotRef.current = null
    setAiFill(null)
  }

  const summary = useMemo(() => {
    let total = 0
    lineItems.forEach(item => {
      total += (Number(item.sellingPrice) || 0) * (Number(item.qty) || 0)
    })
    return { total }
  }, [lineItems])

  const handleSubmit = async () => {
    if (!selectedCustomerId) { toast.error('Please select a customer'); return }
    if (!quotationDate) { toast.error('Please select a date'); return }

    const unpicked = lineItems.filter(item => !item.sku_id && item.aiText)
    if (unpicked.length) {
      toast.error(`Choose the item for ${unpicked.length} row${unpicked.length > 1 ? 's' : ''} the AI couldn't match, or remove ${unpicked.length > 1 ? 'them' : 'it'}`)
      return
    }
    const noRate = lineItems.filter(item => item.sku_id && Number(item.qty) > 0 && !(Number(item.sellingPrice) > 0))
    if (noRate.length) {
      toast.error(`Enter the rate for ${noRate.length} item${noRate.length > 1 ? 's' : ''} (highlighted)`)
      return
    }

    const validItems = lineItems.filter(item => item.sku_id && item.qty > 0 && item.sellingPrice > 0)
    if (validItems.length === 0) {
      toast.error('Add at least one valid item')
      return
    }

    try {
      const quotation = await createQuotation({
        customerId: selectedCustomerId,
        shipToLocationId: shipToId,
        quotationDate,
        validityDate: validityDate || null,
        notes,
        items: validItems.map(item => ({
          sku_id: item.sku_id,
          quantity: item.qty,
          rate: item.sellingPrice
        }))
      })
      navigate(`/quotations/${quotation.id}`)
    } catch (err) {
      // error handled in hook
    }
  }

  return (
    <div>
      <div className="mb-3 sm:mb-6 flex items-center justify-between gap-2">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-gray-900">Create Sales Quotation</h1>
          <p className="text-xs sm:text-sm text-gray-500 mt-0.5 hidden sm:block">Generate a sales quote for your customer</p>
        </div>
        <div className="flex items-center gap-2 flex-shrink-0">
          <input
            ref={aiFileInputRef}
            type="file"
            accept="application/pdf,image/*"
            multiple
            className="hidden"
            onChange={handleAiFileSelected}
          />
          <Button
            size="sm"
            onClick={() => aiFileInputRef.current?.click()}
            disabled={aiReadingCount > 0}
            className="whitespace-nowrap"
            title="Upload the customer's enquiry to fill the items: photos, screenshots or PDF (you can pick several)"
          >
            {aiReadingCount > 0
              ? <><Loader2 className="h-4 w-4 mr-1.5 animate-spin" />{aiReadingCount > 1 ? `Reading ${aiReadingCount} files…` : 'Reading list…'}</>
              : <><Sparkles className="h-4 w-4 mr-1.5" />Fill with AI</>}
          </Button>
          <Button variant="outline" size="sm" onClick={() => navigate('/quotations')}>
            Back
          </Button>
        </div>
      </div>

      {aiFill && (() => {
        const toPick = lineItems.filter(item => !item.sku_id && item.aiText).length
        const toPrice = lineItems.filter(needsRate).length
        const issues = [...aiFill.warnings]
        if (toPick) issues.push(`${toPick} item${toPick > 1 ? 's' : ''} need the matching item chosen — tap a suggestion under the row, or choose from the list.`)
        if (toPrice) issues.push(`${toPrice} item${toPrice > 1 ? 's have' : ' has'} no rate — enter the Per Unit Cost (highlighted).`)
        return (
          <div className={`mb-4 rounded-xl border p-4 ${issues.length ? 'border-amber-300 bg-amber-50' : 'border-green-300 bg-green-50'}`}>
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-2 min-w-0">
                <Sparkles className={`h-5 w-5 mt-0.5 flex-shrink-0 ${issues.length ? 'text-amber-600' : 'text-green-600'}`} />
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-gray-900">
                    Filled from <span className="break-all" title={aiFill.fileNames.join(', ')}>{aiFill.fileName}</span>
                  </p>
                  <p className="text-xs text-gray-600 mt-0.5">
                    Review everything below — you can edit any field. Click Generate Quotation when it looks right.
                  </p>
                  {issues.length > 0 ? (
                    <ul className="mt-2 space-y-1 text-sm text-amber-900 list-disc pl-4">
                      {issues.map((w, i) => <li key={i}>{w}</li>)}
                    </ul>
                  ) : (
                    <p className="mt-2 text-sm text-green-800 flex items-center gap-1">
                      <CheckCircle className="h-4 w-4" />
                      All items matched and priced.
                    </p>
                  )}
                </div>
              </div>
              <Button variant="outline" size="sm" onClick={undoAiFill} title="Restore the form to how it was before">
                <Undo2 className="h-4 w-4 mr-1" />Undo
              </Button>
            </div>
          </div>
        )
      })()}

      <div className="space-y-6">
        {/* Customer Details */}
        <Card>
          <CardHeader><CardTitle>Customer Details</CardTitle></CardHeader>
          <CardContent>
            <div className="space-y-4">
              <Select
                label="Customer"
                required
                options={customerOptions}
                value={customerOptions.find(o => o.value === selectedCustomerId) || null}
                onChange={(selected) => selectCustomer(selected?.value || null)}
                placeholder="Search customer..."
              />
              <div className="grid grid-cols-2 gap-4">
                <Input
                  label="Quotation Date"
                  type="date"
                  value={quotationDate}
                  onChange={(e) => setQuotationDate(e.target.value)}
                  required
                />
                <Input
                  label="Valid Until (optional)"
                  type="date"
                  value={validityDate}
                  onChange={(e) => setValidityDate(e.target.value)}
                />
              </div>
            </div>

            <BillShipToSection
              customer={selectedCustomer}
              locations={customerLocations}
              shipToLocationId={shipToId}
              onShipToChange={setShipToLocationId}
            />
          </CardContent>
        </Card>

        {/* Line Items */}
        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <CardTitle>Items</CardTitle>
            <Button type="button" onClick={addLineItem}>
              <Plus className="h-4 w-4 mr-2" />
              Add Item
            </Button>
          </CardHeader>
          <CardContent>
            {/* Desktop Table */}
            <div className="hidden lg:block overflow-x-auto -mx-6">
              <Table>
                <TableHead>
                  <TableRow>
                    <TableHeader>#</TableHeader>
                    <TableHeader>Item Name</TableHeader>
                    <TableHeader>Qty</TableHeader>
                    <TableHeader>Unit</TableHeader>
                    <TableHeader>Per Unit Cost</TableHeader>
                    <TableHeader>Total</TableHeader>
                    <TableHeader></TableHeader>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {lineItems.map((item, index) => {
                    const total = (Number(item.sellingPrice) || 0) * (Number(item.qty) || 0)
                    return (
                      <TableRow key={item.id}>
                        <TableCell>{index + 1}</TableCell>
                        <TableCell className="min-w-[250px]">
                          <Select
                            options={skuOptions}
                            value={skuOptions.find(o => o.value === item.sku_id) || null}
                            onChange={(selected) => handleSkuSelect(index, selected?.value)}
                            placeholder="Select item..."
                          />
                          <AiRowNote item={item} onPick={(skuId) => handleSkuSelect(index, skuId)} />
                        </TableCell>
                        <TableCell className="min-w-[90px]">
                          <input
                            type="number"
                            min="0"
                            step="0.01"
                            value={item.qty}
                            onChange={(e) => updateLineItem(index, 'qty', e.target.value === '' ? '' : (parseFloat(e.target.value) || 0))}
                            className="w-20 px-2 py-1 border border-gray-300 rounded text-sm focus:ring-2 focus:ring-primary-400 focus:border-primary-400"
                          />
                        </TableCell>
                        <TableCell>
                          <span className="text-sm">{item.unit || '-'}</span>
                        </TableCell>
                        <TableCell className="min-w-[110px]">
                          <input
                            type="number"
                            min="0"
                            step="0.01"
                            value={item.sellingPrice}
                            onChange={(e) => updateLineItem(index, 'sellingPrice', e.target.value === '' ? '' : (parseFloat(e.target.value) || 0))}
                            placeholder={needsRate(item) ? 'Enter rate' : undefined}
                            className={`w-24 px-2 py-1 border rounded text-sm focus:ring-2 focus:ring-primary-400 focus:border-primary-400 ${needsRate(item) ? 'border-amber-400 bg-amber-50' : 'border-gray-300'}`}
                          />
                        </TableCell>
                        <TableCell className="text-sm font-semibold">{formatCurrency(total)}</TableCell>
                        <TableCell>
                          {lineItems.length > 1 && (
                            <button
                              onClick={() => removeLineItem(index)}
                              className="p-1 text-red-500 hover:text-red-700 hover:bg-red-50 rounded"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          )}
                        </TableCell>
                      </TableRow>
                    )
                  })}
                </TableBody>
              </Table>
            </div>

            {/* Mobile Cards */}
            <div className="lg:hidden space-y-4">
              {lineItems.map((item, index) => {
                const total = (Number(item.sellingPrice) || 0) * (Number(item.qty) || 0)
                return (
                  <div
                    key={item.id}
                    className={`border rounded-xl p-4 space-y-3 ${index % 2 === 0 ? 'bg-white border-gray-200 shadow-sm' : 'bg-blue-50/40 border-blue-100 shadow-sm'}`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-semibold text-gray-500">Item #{index + 1}</span>
                      {lineItems.length > 1 && (
                        <button
                          onClick={() => removeLineItem(index)}
                          className="p-1.5 text-red-500 hover:text-red-700 hover:bg-red-50 rounded-lg"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      )}
                    </div>

                    <Select
                      label="Item"
                      options={skuOptions}
                      value={skuOptions.find(o => o.value === item.sku_id) || null}
                      onChange={(selected) => handleSkuSelect(index, selected?.value)}
                      placeholder="Select item..."
                    />
                    <AiRowNote item={item} onPick={(skuId) => handleSkuSelect(index, skuId)} />

                    {item.unit && (
                      <div className="text-sm text-gray-500">Unit: {item.unit}</div>
                    )}

                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-medium text-gray-500 mb-1">Qty</label>
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          value={item.qty}
                          onChange={(e) => updateLineItem(index, 'qty', e.target.value === '' ? '' : (parseFloat(e.target.value) || 0))}
                          className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-primary-400 focus:border-primary-400"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-gray-500 mb-1">Per Unit Cost</label>
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          value={item.sellingPrice}
                          onChange={(e) => updateLineItem(index, 'sellingPrice', e.target.value === '' ? '' : (parseFloat(e.target.value) || 0))}
                          placeholder={needsRate(item) ? 'Enter rate' : undefined}
                          className={`w-full px-3 py-2 border rounded-lg text-sm focus:ring-2 focus:ring-primary-400 focus:border-primary-400 ${needsRate(item) ? 'border-amber-400 bg-amber-50' : 'border-gray-300'}`}
                        />
                      </div>
                    </div>

                    <div className="bg-gray-50 rounded-lg p-3">
                      <div className="flex justify-between text-sm font-bold">
                        <span>Total</span>
                        <span className="text-navy-600">{formatCurrency(total)}</span>
                      </div>
                    </div>
                  </div>
                )
              })}
            </div>
          </CardContent>
        </Card>

        {/* Notes */}
        <Card>
          <CardHeader><CardTitle>Notes (optional)</CardTitle></CardHeader>
          <CardContent>
            <textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Any additional notes for the quotation..."
              rows={3}
              className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-primary-400 focus:border-primary-400"
            />
          </CardContent>
        </Card>

        {/* Summary */}
        <Card>
          <CardHeader><CardTitle>Quotation Summary</CardTitle></CardHeader>
          <CardContent>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <div className="bg-gray-50 rounded-lg p-4">
                <p className="text-sm text-gray-500 mb-1">Amount in Words</p>
                <p className="text-sm font-medium">{currencyToWords(Math.round(summary.total))}</p>
              </div>
              <div className="bg-gray-50 rounded-lg p-6">
                <div className="flex justify-between text-lg font-bold">
                  <span>Total Amount:</span>
                  <span className="text-navy-600">{formatCurrency(summary.total)}</span>
                </div>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Actions */}
        <div className="flex justify-end gap-4">
          <Button variant="outline" onClick={() => navigate('/quotations')}>
            Cancel
          </Button>
          <Button onClick={handleSubmit} disabled={isCreating}>
            {isCreating ? (
              <Spinner size="sm" className="mr-2" />
            ) : (
              <CheckCircle className="h-4 w-4 mr-2" />
            )}
            Generate Quotation
          </Button>
        </div>
      </div>
    </div>
  )
}
