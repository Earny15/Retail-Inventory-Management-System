import React from 'react'
import { View, Text, StyleSheet } from '@react-pdf/renderer'

const PRIMARY = '#1a365d'
const BORDER = '#333333'

const styles = StyleSheet.create({
  wrap: { marginTop: 16, alignItems: 'flex-end' },
  table: { width: '45%', border: `1pt solid ${BORDER}` },
  head: { backgroundColor: PRIMARY, paddingVertical: 4, paddingHorizontal: 8 },
  headText: { fontSize: 8.5, fontFamily: 'Helvetica-Bold', color: '#ffffff', letterSpacing: 0.5 },
  line: { flexDirection: 'row', paddingVertical: 4, paddingHorizontal: 8, borderTop: `0.5pt solid ${BORDER}` },
  label: { flex: 1, fontSize: 8.5 },
  value: { fontSize: 8.5, textAlign: 'right' },
  totalLine: { backgroundColor: '#e8edf3', borderTop: `1pt solid ${BORDER}` },
  bold: { fontFamily: 'Helvetica-Bold', color: PRIMARY }
})

const fmt = (n) => (Number(n) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

/**
 * Separate "Balance Summary" table printed below the invoice / note keeping
 * body. Renders nothing unless show_balance is set on the record.
 */
export default function BalanceSummaryPDF({ record, billTotal }) {
  if (!record?.show_balance) return null
  return (
    <View style={styles.wrap} wrap={false}>
      <View style={styles.table}>
        <View style={styles.head}><Text style={styles.headText}>BALANCE SUMMARY</Text></View>
        <View style={[styles.line, { borderTop: 0 }]}>
          <Text style={styles.label}>Current Bill Value</Text>
          <Text style={styles.value}>Rs. {fmt(record.balance_current_bill ?? billTotal)}</Text>
        </View>
        <View style={styles.line}>
          <Text style={styles.label}>Old Balance</Text>
          <Text style={styles.value}>Rs. {fmt(record.balance_old)}</Text>
        </View>
        <View style={[styles.line, styles.totalLine]}>
          <Text style={[styles.label, styles.bold]}>Total Balance</Text>
          <Text style={[styles.value, styles.bold]}>Rs. {fmt(record.balance_total)}</Text>
        </View>
      </View>
    </View>
  )
}
