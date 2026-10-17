// Helpers for the optional balance section (Current Bill Value + Old Balance
// = Total Balance) on invoices and note keeping entries.

export const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100

/**
 * Form state for the balance section.
 * currentBill is null while it should follow the bill total; it becomes a
 * value once the user overrides it.
 */
export function initBalance(record) {
  if (!record?.show_balance) {
    return { enabled: false, currentBill: null, oldBalance: '' }
  }
  const stored = record.balance_current_bill
  const followsTotal = stored == null || round2(stored) === round2(record.total_amount)
  return {
    enabled: true,
    currentBill: followsTotal ? null : Number(stored),
    oldBalance: record.balance_old ?? ''
  }
}

/** Resolved numbers for display / saving. */
export function resolveBalance(balance, billTotal) {
  const currentBill = round2(balance.currentBill ?? billTotal)
  const oldBalance = round2(balance.oldBalance)
  return { currentBill, oldBalance, total: round2(currentBill + oldBalance) }
}

/**
 * Columns to write on insert/update. Returns {} when the section is off and
 * the record never had it, so saves keep working even before
 * ADD-BALANCE-SECTION.sql has been run.
 */
export function balanceDbFields(balance, billTotal, existing) {
  if (!balance.enabled) {
    return existing?.show_balance ? { show_balance: false } : {}
  }
  const { currentBill, oldBalance, total } = resolveBalance(balance, billTotal)
  return {
    show_balance: true,
    balance_current_bill: currentBill,
    balance_old: oldBalance,
    balance_total: total
  }
}
