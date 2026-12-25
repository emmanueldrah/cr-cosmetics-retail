import { useEffect, useState } from 'react'
import { useLocation, useNavigate, useParams } from 'react-router-dom'
import {
  ArrowUpRight,
  Banknote,
  CalendarDays,
  CheckCircle2,
  ChevronLeft,
  CircleDollarSign,
  Clock3,
  CreditCard,
  Download,
  Plus,
  Printer,
  ReceiptText,
  RotateCcw,
  Search,
  ShoppingBag,
  Sparkles,
} from 'lucide-react'
import { closeShiftRemote, loadState, refundSaleRemote } from '../services/storage'
import type { PosShift } from '../types/domain'
import { exportCsv } from '../utils/exportCsv'
import ProductThumb from '../components/ProductThumb'
import { canAccessPath } from '../access'
import { currentCurrencySymbol } from '../utils/currency'

function initials(name: string) {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((s) => s[0]?.toUpperCase() || '').join('') || 'CR'
}

export default function SalesShiftPage() {
  const location = useLocation()
  const params = useParams()
  const navigate = useNavigate()
  const [state] = useState(loadState)
  const currency = currentCurrencySymbol()
  const canViewHeldSales = canAccessPath(state.user?.role, '/pos/held-sales')
  const canProcessReturns = canAccessPath(state.user?.role, '/pos/returns')
  const canCloseShift = canAccessPath(state.user?.role, '/pos/shift-close')
  const [query, setQuery] = useState('')
  const [paymentFilter, setPaymentFilter] = useState('All payments')
  const [statusFilter, setStatusFilter] = useState('All statuses')

  if (location.pathname.includes('/shift-close')) return <ShiftClosePage />
  if (params.saleId) return <SaleDetailPage saleId={params.saleId} />

  const allSales = state.sales.map((s) => ({
    receipt: s.receiptNumber,
    time: new Date(s.createdAt).toLocaleString('en-GH', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }),
    cashier: s.cashier,
    customer: s.customerName || 'Guest customer',
    total: s.total,
    refundAmount: Number(s.refundAmount) || 0,
    payment: s.payment.method,
    status: s.status,
  }))

  const sales = allSales.filter((s) => {
    const matchesQuery = `${s.receipt} ${s.customer} ${s.cashier} ${s.payment}`.toLowerCase().includes(query.toLowerCase())
    const matchesPay = paymentFilter === 'All payments' || s.payment === paymentFilter
    const matchesStatus = statusFilter === 'All statuses' || s.status === statusFilter
    return matchesQuery && matchesPay && matchesStatus
  })

  const activeSales = allSales.filter((s) => s.status === 'Completed' || s.status === 'Partially refunded')
  const totalValue = activeSales.reduce((sum, s) => sum + Math.max(0, s.total - s.refundAmount), 0)
  const completedCount = activeSales.length
  const refundedCount = allSales.filter((s) => s.status === 'Refunded' || s.status === 'Partially refunded').length
  const avgBasket = completedCount ? totalValue / completedCount : 0

  return (
    <div className="u-page">
      <section className="u-hero is-rose">
        <div className="u-hero-body">
          <span className="u-eyebrow"><Sparkles size={12} /> Sales journal</span>
          <h2>Receipts & daily transactions</h2>
          <p>Review completed checkouts, inspect receipts, issue refunds, and reconcile the register shift.</p>
        </div>
        <div className="u-hero-actions">
          <button
            type="button"
            className="u-btn u-btn-glass"
            onClick={() =>
              exportCsv(
                'cr-cosmetics-sales',
                ['Receipt', 'Date', 'Cashier', 'Customer', 'Total', 'Payment', 'Status'],
                sales.map((s) => [s.receipt, s.time, s.cashier, s.customer, s.total, s.payment, s.status]),
              )
            }
          >
            <Download size={15} /> Export CSV
          </button>
          <button type="button" className="u-btn u-btn-primary" onClick={() => navigate('/pos')}>
            <Plus size={15} /> New sale
          </button>
        </div>
      </section>

      <div className="u-toolbar">
        <div className="u-subtabs" role="tablist" aria-label="Sales views">
          <button type="button" className="u-subtab active" onClick={() => navigate('/app/sales')}>
            <ReceiptText size={14} /> All receipts
          </button>
          {canViewHeldSales && <button type="button" className="u-subtab" onClick={() => navigate('/pos/held-sales')}>
            <Clock3 size={14} /> Held sales {state.heldSales.length > 0 ? `(${state.heldSales.length})` : ''}
          </button>}
          {canProcessReturns && <button type="button" className="u-subtab" onClick={() => navigate('/pos/returns')}>
            <RotateCcw size={14} /> Returns
          </button>}
          {canCloseShift && <button type="button" className="u-subtab" onClick={() => navigate('/pos/shift-close')}>
            <Banknote size={14} /> Shift close
          </button>}
        </div>
        <div className="u-toolbar-actions">
          <span className="u-chip-btn"><CalendarDays size={13} /> Today · Recent</span>
        </div>
      </div>

      <section className="u-metrics" aria-label="Sales summary">
        <article className="u-metric tone-lilac">
          <span className="u-metric-icon"><CircleDollarSign size={19} /></span>
          <small>Completed revenue</small>
          <strong>GH₵ {totalValue.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>
          <span className="u-metric-foot">↗ Active period</span>
        </article>
        <article className="u-metric tone-sage">
          <span className="u-metric-icon"><ShoppingBag size={19} /></span>
          <small>Completed sales</small>
          <strong>{completedCount}</strong>
          <span className="u-metric-foot neutral">Verified receipts</span>
        </article>
        <article className="u-metric tone-amber">
          <span className="u-metric-icon"><CreditCard size={19} /></span>
          <small>Average basket</small>
          <strong>GH₵ {avgBasket.toFixed(2)}</strong>
          <span className="u-metric-foot">Per transaction</span>
        </article>
        <article className="u-metric tone-rose">
          <span className="u-metric-icon"><RotateCcw size={19} /></span>
          <small>Refunded sales</small>
          <strong>{refundedCount}</strong>
          <span className={`u-metric-foot ${refundedCount > 0 ? 'warn' : 'neutral'}`}>
            {refundedCount > 0 ? 'Check return notes' : 'All clear'}
          </span>
        </article>
      </section>

      <div className="u-filter-bar">
        <label className="u-filter-search">
          <Search size={16} />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search receipt number, cashier, customer..."
          />
        </label>
        <select className="u-select" aria-label="Payment method" value={paymentFilter} onChange={(e) => setPaymentFilter(e.target.value)}>
          <option>All payments</option>
          <option>Cash</option>
          <option>Card</option>
          <option>Mobile Money</option>
          <option>Bank Transfer</option>
        </select>
        <select className="u-select" aria-label="Status" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
          <option>All statuses</option>
          <option>Completed</option>
          <option>Partially refunded</option>
          <option>Refunded</option>
        </select>
      </div>

      <section className="u-table-card">
        <div className="u-table-wrap">
          <table className="u-table">
            <thead>
              <tr>
                <th>Receipt</th>
                <th>Date & time</th>
                <th>Cashier</th>
                <th>Customer</th>
                <th>Total</th>
                <th>Payment</th>
                <th>Status</th>
                <th aria-label="Open" />
              </tr>
            </thead>
            <tbody>
              {sales.length === 0 ? (
                <tr>
                  <td colSpan={8}>
                    <div className="u-empty">
                      <span className="u-empty-icon"><ReceiptText size={24} /></span>
                      <h3>No matching receipts</h3>
                      <p>Try clearing your search or changing the payment and status filters.</p>
                    </div>
                  </td>
                </tr>
              ) : (
                sales.map((s, idx) => (
                  <tr key={s.receipt} className="is-clickable" onClick={() => navigate(`/app/sales/${s.receipt}`)}>
                    <td>
                      <div className="u-cell-main">
                        <span className={`u-mono t${idx % 5}`}>{s.receipt.slice(-2)}</span>
                        <div>
                          <strong>{s.receipt}</strong>
                          <small>Retail checkout</small>
                        </div>
                      </div>
                    </td>
                    <td>{s.time}</td>
                    <td>{s.cashier}</td>
                    <td>
                      <div className="u-cell-main">
                        <span className={`u-mono round t${(idx + 2) % 5}`}>{initials(s.customer)}</span>
                        <strong>{s.customer}</strong>
                      </div>
                    </td>
                    <td className="u-money">GH₵ {s.total.toFixed(2)}</td>
                    <td>
                      <span className={`u-badge ${s.payment === 'Mobile Money' ? 'sky' : s.payment === 'Card' ? 'lilac' : 'neutral'}`}>
                        {s.payment}
                      </span>
                    </td>
                    <td>
                      <span className={`u-badge ${s.status === 'Completed' ? 'green' : s.status === 'Partially refunded' ? 'lilac' : 'amber'}`}>
                        {s.status}
                      </span>
                    </td>
                    <td>
                      <button
                        type="button"
                        className="u-row-arrow"
                        aria-label={`Open ${s.receipt}`}
                        onClick={(e) => {
                          e.stopPropagation()
                          navigate(`/app/sales/${s.receipt}`)
                        }}
                      >
                        <ArrowUpRight size={14} />
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        <div className="u-table-footer">
          <span>Showing 1–{sales.length} of {sales.length} receipts</span>
          <div className="u-pager">
            <button type="button" disabled>Previous</button>
            <button type="button" className="active">1</button>
            <button type="button" disabled>Next</button>
          </div>
        </div>
      </section>
    </div>
  )
}

function SaleDetailPage({ saleId }: { saleId: string }) {
  const navigate = useNavigate()
  const currency = currentCurrencySymbol()
  const [state, setState] = useState(loadState)
  const sale = state.sales.find((s) => s.receiptNumber === saleId)
  const [refunding, setRefunding] = useState(false)
  const [refundError, setRefundError] = useState('')
  const canRefund = ['Owner', 'Super Admin', 'Administrator', 'Manager'].includes(state.user?.role || '')

  if (!sale) {
    return (
      <div className="u-page">
        <div className="u-toolbar">
          <button type="button" className="u-back-link" onClick={() => navigate('/app/sales')}>
            <ChevronLeft size={16} /> Back to sales
          </button>
        </div>
        <section className="u-panel">
          <div className="u-empty">
            <span className="u-empty-icon"><ReceiptText size={24} /></span>
            <h3>Receipt not found</h3>
            <p>No live order matches “{saleId}”.</p>
          </div>
        </section>
      </div>
    )
  }

  const items = sale.items
  const total = sale.total
  const refunded = sale.status === 'Refunded'
  const partiallyRefunded = sale.status === 'Partially refunded'
  const canRefundMore = sale.status === 'Completed' || partiallyRefunded

  const refund = async () => {
    if (!canRefundMore || refunding) return
    setRefunding(true)
    setRefundError('')
    try {
      await refundSaleRemote({
        saleId: sale.id,
        receiptNumber: sale.receiptNumber,
        restock: true,
        reason: 'Refund from receipt',
        refundMethod: 'Original payment',
      })
      setState(loadState())
    } catch (error) {
      setRefundError(error instanceof Error ? error.message : 'The refund could not be completed.')
    } finally {
      setRefunding(false)
    }
  }

  return (
    <div className="u-page">
      <div className="u-toolbar">
        <button type="button" className="u-back-link" onClick={() => navigate('/app/sales')}>
          <ChevronLeft size={16} /> Back to sales
        </button>
        <div className="u-toolbar-actions">
          <button type="button" className="u-btn u-btn-soft" onClick={() => window.print()}>
            <Printer size={15} /> Reprint receipt
          </button>
          {canRefund && (
            <button type="button" className="u-btn u-btn-danger" disabled={!canRefundMore || refunding} onClick={() => void refund()}>
              <RotateCcw size={15} /> {refunded ? 'Refunded' : refunding ? 'Refunding…' : partiallyRefunded ? 'Refund remaining' : 'Issue refund'}
            </button>
          )}
        </div>
      </div>

      <section className="u-hero">
        <div className="u-hero-body">
          <span className="u-eyebrow">Live order receipt</span>
          <h2>{sale.receiptNumber}</h2>
          <p>{new Date(sale.createdAt).toLocaleString('en-GH')} · {state.store.name}</p>
        </div>
        <div className="u-hero-chip">
          <span>Status</span>
          <strong>{refunded ? 'Refunded' : partiallyRefunded ? 'Partially refunded' : 'Paid in full'}</strong>
          <small>{sale.payment.method}</small>
        </div>
      </section>

      {(refunded || partiallyRefunded) && (
        <div className="u-alert success">
          <CheckCircle2 size={17} /> {refunded ? 'Refund completed.' : 'Partial refund recorded.'} The receipt was updated and stock levels were reconciled.
        </div>
      )}
      {refundError && (
        <div className="u-alert warn" role="alert">{refundError}</div>
      )}

      <div className="u-detail-grid">
        <section className="u-panel">
          <div className="u-panel-head">
            <div>
              <h2>Items sold</h2>
              <p>{items.length} line items on this receipt</p>
            </div>
          </div>
          {items.map((item, i) => {
            const productImage = state.products.find((product) => product.id === item.productId)?.image
            return (
            <div className="u-kv-row" key={i}>
              <div className="u-cell-main">
                <ProductThumb src={productImage} alt={item.name} fallback={initials(item.name)} tone={i % 5} />
                <div>
                  <strong>{item.name}</strong>
                  <small>{item.variant} · Qty {item.quantity} × GH₵ {item.price.toFixed(2)}</small>
                </div>
              </div>
              <strong className="u-money">GH₵ {item.lineTotal.toFixed(2)}</strong>
            </div>
            )
          })}
        </section>

        <aside className="u-panel">
          <div className="u-panel-head">
            <div>
              <h2>Payment summary</h2>
              <p>Receipt breakdown</p>
            </div>
            <span className={`u-badge ${refunded ? 'amber' : partiallyRefunded ? 'lilac' : 'green'}`}>{sale.status}</span>
          </div>
          <div className="u-kv-row"><span>Payment method</span><b>{sale.payment.method}</b></div>
          <div className="u-kv-row"><span>Customer</span><b>{sale.customerName || 'Guest customer'}</b></div>
          <div className="u-kv-row"><span>Cashier</span><b>{sale.cashier}</b></div>
          <div className="u-kv-row total"><span>Total paid</span><strong>{currency} {total.toFixed(2)}</strong></div>
          {Number(sale.refundAmount) > 0 && (
            <div className="u-kv-row"><span>Refunded</span><b>{currency} {Number(sale.refundAmount).toFixed(2)}</b></div>
          )}
        </aside>
      </div>
    </div>
  )
}

function ShiftClosePage() {
  const navigate = useNavigate()
  const [state, setState] = useState(loadState)
  const [closedShift, setClosedShift] = useState<PosShift | null>(null)
  const [now] = useState(() => new Date())
  const [closing, setClosing] = useState(false)
  const [closeError, setCloseError] = useState('')
  const [notes, setNotes] = useState('')

  useEffect(() => {
    const sync = () => setState(loadState())
    window.addEventListener('cr-state-change', sync)
    return () => window.removeEventListener('cr-state-change', sync)
  }, [])

  const openShift = state.shifts.find((entry) => entry.status === 'OPEN')
  const lastClosed = state.shifts
    .filter((entry) => entry.status !== 'OPEN' && entry.closedAt)
    .map((entry) => new Date(entry.closedAt as string))
    .filter((date) => !Number.isNaN(date.getTime()) && date.getTime() <= now.getTime())
    .sort((a, b) => b.getTime() - a.getTime())[0]
  const startOfDay = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()))
  const openedAtDate = openShift?.openedAt ? new Date(openShift.openedAt) : null
  const periodStart = openedAtDate && !Number.isNaN(openedAtDate.getTime()) && openedAtDate <= now
    ? openedAtDate
    : lastClosed && lastClosed > startOfDay
      ? lastClosed
      : startOfDay
  const periodSales = state.sales.filter((sale) => (
    sale.status === 'Completed' && new Date(sale.createdAt).getTime() >= periodStart.getTime() && new Date(sale.createdAt).getTime() <= now.getTime()
  ))
  const totalBy = (method: string) => periodSales.filter((sale) => sale.payment.method === method).reduce((sum, sale) => sum + sale.total, 0)
  const openingCash = openShift ? Number(openShift.openingCash) || 0 : 0
  const expectedCash = closedShift ? closedShift.expectedCash : openingCash + totalBy('Cash')
  const gross = closedShift?.grossSales ?? periodSales.reduce((sum, sale) => sum + sale.total, 0)
  const completedCount = closedShift?.completedSales ?? periodSales.length
  const [counted, setCounted] = useState(() => (openingCash + totalBy('Cash')).toFixed(2))
  const countedNumber = Number(counted)
  const variance = (closedShift ? closedShift.actualCash : Number.isFinite(countedNumber) ? countedNumber : 0) - expectedCash
  const cashier = closedShift?.cashier || openShift?.cashier || state.user?.name || 'CR Admin'
  const openedAt = new Date(openShift?.openedAt || periodStart).toLocaleString('en-GH')
  const closed = Boolean(closedShift)

  const closeShift = async (event: React.FormEvent) => {
    event.preventDefault()
    if (closing || closed) return
    if (!Number.isFinite(countedNumber) || countedNumber < 0) {
      setCloseError('Enter the physical cash counted in the drawer.')
      return
    }
    setClosing(true)
    setCloseError('')
    try {
      const result = await closeShiftRemote({ countedCash: countedNumber, notes: notes.trim() || undefined })
      setClosedShift(result.shift)
      setState(loadState())
    } catch (error) {
      setCloseError(error instanceof Error ? error.message : 'The shift could not be closed.')
    } finally {
      setClosing(false)
    }
  }

  const methodTotal = (method: string) => {
    if (!closedShift) return totalBy(method)
    if (method === 'Cash') return closedShift.cashSales ?? 0
    if (method === 'Mobile Money') return closedShift.mobileMoneySales ?? 0
    if (method === 'Card') return closedShift.cardSales ?? 0
    return closedShift.bankTransferSales ?? 0
  }

  return (
    <div className="u-page">
      <div className="u-toolbar">
        <div className="u-subtabs">
          <button type="button" className="u-subtab" onClick={() => navigate('/app/sales')}>
            <ReceiptText size={14} /> All receipts
          </button>
          <button type="button" className="u-subtab" onClick={() => navigate('/pos/held-sales')}>
            <Clock3 size={14} /> Held sales
          </button>
          <button type="button" className="u-subtab" onClick={() => navigate('/pos/returns')}>
            <RotateCcw size={14} /> Returns
          </button>
          <button type="button" className="u-subtab active" onClick={() => navigate('/pos/shift-close')}>
            <Banknote size={14} /> Shift close
          </button>
        </div>
      </div>

      <section className="u-hero is-amber">
        <div className="u-hero-body">
          <span className="u-eyebrow">{closed ? 'Z-report generated' : 'End of day register'}</span>
          <h2>{closed ? `Z-report ${closedShift?.reportNumber || ''}` : 'Close shift & reconcile drawer'}</h2>
          <p>
            {cashier} · Period from {openedAt} · {closed ? `Closed ${closedShift?.closedAt ? new Date(closedShift.closedAt).toLocaleString('en-GH') : 'just now'}` : `Status ${openShift?.status || 'period since last close'}`} · Confirm cash count before generating Z-report.
          </p>
        </div>
        <div className="u-hero-chip">
          <span>Expected cash</span>
          <strong>GH₵ {expectedCash.toFixed(2)}</strong>
          <small>Variance: GH₵ {variance.toFixed(2)}</small>
        </div>
      </section>

      {closeError && (
        <div className="u-alert warn" role="alert">{closeError}</div>
      )}

      <form className="u-detail-grid" onSubmit={closeShift}>
        <section className="u-panel">
          <div className="u-section-title">
            <span className="u-section-icon amber"><Banknote size={19} /></span>
            <div>
              <h2>Cash drawer count</h2>
              <p>{closed ? 'Counted cash recorded on the closed shift' : 'Enter the physical cash counted in the register'}</p>
            </div>
          </div>
          <div className="u-form-grid">
            <label className="u-field">
              Opening cash (GH₵)
              <input className="u-input" value={`GH₵ ${openingCash.toFixed(2)}`} readOnly />
            </label>
            <label className="u-field">
              Expected cash (GH₵)
              <input className="u-input" value={`GH₵ ${expectedCash.toFixed(2)}`} readOnly />
            </label>
            <label className="u-field">
              Counted cash (GH₵)
              <input
                className="u-input"
                required
                type="number"
                min="0"
                step="0.01"
                value={closed ? Number(closedShift?.actualCash || 0).toFixed(2) : counted}
                onChange={(e) => setCounted(e.target.value)}
                readOnly={closed}
              />
            </label>
            <label className="u-field">
              Cash variance
              <input
                className="u-input"
                value={`${variance >= 0 ? '+' : ''}GH₵ ${variance.toFixed(2)} ${variance === 0 ? '(Balanced)' : variance > 0 ? '(Over)' : '(Short)'}`}
                readOnly
              />
            </label>
            <label className="u-field full">
              Shift notes (optional)
              <textarea
                className="u-textarea"
                rows={3}
                maxLength={240}
                value={closed ? closedShift?.notes || '' : notes}
                onChange={(e) => setNotes(e.target.value)}
                readOnly={closed}
                placeholder="Handover notes, till float details, or variance explanation"
              />
            </label>
          </div>
        </section>

        <aside className="u-panel">
          <div className="u-panel-head">
            <div>
              <h2>{closed ? 'Z-report totals' : 'Shift totals'}</h2>
              <p>{closed ? `Report ${closedShift?.reportNumber || ''}` : 'Current period summary'}</p>
            </div>
            {closed && <span className="u-badge green">CLOSED</span>}
          </div>
          <div className="u-kv-row"><span>Completed sales</span><b>{completedCount}</b></div>
          <div className="u-kv-row"><span>Gross sales</span><b>GH₵ {gross.toFixed(2)}</b></div>
          <div className="u-kv-row"><span>Cash</span><b>GH₵ {methodTotal('Cash').toFixed(2)}</b></div>
          <div className="u-kv-row"><span>Mobile Money</span><b>GH₵ {methodTotal('Mobile Money').toFixed(2)}</b></div>
          <div className="u-kv-row"><span>Card</span><b>GH₵ {methodTotal('Card').toFixed(2)}</b></div>
          <div className="u-kv-row"><span>Bank transfer</span><b>GH₵ {methodTotal('Bank Transfer').toFixed(2)}</b></div>
          <div className="u-kv-row total"><span>{closed ? 'Recorded cash' : 'Expected in drawer'}</span><strong>GH₵ {(closed ? closedShift?.actualCash || 0 : expectedCash).toFixed(2)}</strong></div>
        </aside>

        {!closed && (
          <div className="u-panel" style={{ gridColumn: '1 / -1' }}>
            <button type="submit" className="u-btn u-btn-primary" disabled={closing}>
              <Banknote size={16} /> {closing ? 'Closing shift…' : 'Close register and generate Z-report'}
            </button>
          </div>
        )}
      </form>

      {closed && closedShift && (
        <section className="u-panel" style={{ marginTop: 18 }}>
          <div className="u-alert success" style={{ marginBottom: 14 }}>
            <CheckCircle2 size={18} /> Shift closed successfully. Z-report {closedShift.reportNumber} was saved to Neon and the audit trail.
          </div>
          <div className="u-panel-head">
            <div>
              <h2>Z-report {closedShift.reportNumber}</h2>
              <p>{state.store.name} · Cashier {closedShift.cashier} · Closed {closedShift.closedAt ? new Date(closedShift.closedAt).toLocaleString('en-GH') : ''}</p>
            </div>
            <button type="button" className="u-btn u-btn-soft" onClick={() => window.print()}>
              <Printer size={15} /> Print Z-report
            </button>
          </div>
          <div className="u-kv-row"><span>Opening cash</span><b>GH₵ {closedShift.openingCash.toFixed(2)}</b></div>
          <div className="u-kv-row"><span>Expected cash</span><b>GH₵ {closedShift.expectedCash.toFixed(2)}</b></div>
          <div className="u-kv-row"><span>Counted cash</span><b>GH₵ {closedShift.actualCash.toFixed(2)}</b></div>
          <div className="u-kv-row total"><span>Cash variance</span><strong>GH₵ {closedShift.difference.toFixed(2)}</strong></div>
          {closedShift.notes && <div className="u-kv-row"><span>Notes</span><b>{closedShift.notes}</b></div>}
        </section>
      )}
    </div>
  )
}
