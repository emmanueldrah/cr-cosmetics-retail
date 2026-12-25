import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { CheckCircle2, Pause, RotateCcw, Search, Sparkles } from 'lucide-react'
import { loadState, refundSaleRemote } from '../services/storage'
import ProductThumb from '../components/ProductThumb'
import { currentCurrencySymbol } from '../utils/currency'

export default function ReturnsPage() {
  const navigate = useNavigate()
  const currency = currentCurrencySymbol()
  const [state, setState] = useState(loadState)
  const [query, setQuery] = useState(state.sales[0]?.receiptNumber || '')
  const [reason, setReason] = useState('Changed my mind')
  const [refundMethod, setRefundMethod] = useState('Original payment')
  const [restockItems, setRestockItems] = useState(true)
  const [returnQtyMap, setReturnQtyMap] = useState<Record<string, number>>({})
  const [completed, setCompleted] = useState<{ receipt: string; amount: number; units: number } | null>(null)
  const [refunding, setRefunding] = useState(false)
  const [refundError, setRefundError] = useState('')

  const sale = state.sales.find((s) => s.receiptNumber.toLowerCase().includes(query.trim().toLowerCase()))
  const remainingFor = (item: { quantity: number; refundedQuantity?: number }) => (
    Math.max(0, item.quantity - (Number(item.refundedQuantity) || 0))
  )
  const hasReturnableUnits = Boolean(sale && sale.status !== 'Refunded' && sale.items.some((item) => remainingFor(item) > 0))

  const selectedUnits = useMemo(() => {
    if (!sale) return 0
    return sale.items.reduce((sum, item) => sum + Math.min(remainingFor(item), Math.max(0, returnQtyMap[item.variantId] ?? 0)), 0)
  }, [sale, returnQtyMap])

  const refundAmount = useMemo(() => {
    if (!sale) return 0
    if (selectedUnits === 0) return Math.max(0, sale.total - (Number(sale.refundAmount) || 0))
    return sale.items.reduce((sum, item) => {
      const qty = Math.min(remainingFor(item), Math.max(0, returnQtyMap[item.variantId] ?? 0))
      return sum + qty * item.price
    }, 0)
  }, [sale, returnQtyMap, selectedUnits])

  const refund = async () => {
    if (!sale || refunding || !hasReturnableUnits) return
    const isFullDefault = selectedUnits === 0
    const returnItems = sale.items
      .map((item) => ({
        ...item,
        retQty: isFullDefault ? remainingFor(item) : Math.min(remainingFor(item), Math.max(0, returnQtyMap[item.variantId] ?? 0)),
      }))
      .filter((item) => item.retQty > 0)
    const unitsReturned = returnItems.reduce((sum, item) => sum + item.retQty, 0)
    if (!unitsReturned) {
      setRefundError('Choose at least one unit to return.')
      return
    }
    setRefunding(true)
    setRefundError('')
    try {
      const result = await refundSaleRemote({
        saleId: sale.id,
        receiptNumber: sale.receiptNumber,
        items: isFullDefault ? [] : returnItems.map((item) => ({ variantId: item.variantId, quantity: item.retQty })),
        restock: restockItems,
        reason,
        refundMethod,
      })
      setCompleted({ receipt: sale.receiptNumber, amount: result.refundAmount, units: result.unitsReturned || unitsReturned })
      setReturnQtyMap({})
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
        <div className="u-subtabs">
          <button type="button" className="u-subtab" onClick={() => navigate('/pos')}>Register</button>
          <button type="button" className="u-subtab" onClick={() => navigate('/pos/held-sales')}>
            <Pause size={13} /> Held ({state.heldSales.length})
          </button>
          <button type="button" className="u-subtab active" onClick={() => navigate('/pos/returns')}>
            <RotateCcw size={13} /> Returns
          </button>
        </div>
      </div>

      <section className="u-hero is-rose">
        <div className="u-hero-body">
          <span className="u-eyebrow"><Sparkles size={12} /> Returns & exchanges</span>
          <h2>Find an original receipt</h2>
          <p>Search by receipt number to process a full or partial refund and optionally restock returned items.</p>
        </div>
      </section>

      <div className="u-filter-bar">
        <label className="u-filter-search">
          <Search size={16} />
          <input
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              setReturnQtyMap({})
              setCompleted(null)
            }}
            placeholder="Enter receipt number (e.g. CR-261202-062BFC)"
          />
        </label>
        <button type="button" className="u-btn u-btn-primary" onClick={() => setQuery(query.trim())}>
          Look up sale
        </button>
      </div>

      {completed ? (
        <section className="u-panel">
          <div className="u-empty">
            <span className="u-empty-icon" style={{ background: 'var(--sage-soft)', color: 'var(--sage)' }}>
              <CheckCircle2 size={26} />
            </span>
            <h3>Refund completed</h3>
            <p>
              {completed.receipt} · {currency} {completed.amount.toFixed(2)} refunded ({completed.units} unit
              {completed.units === 1 ? '' : 's'}) to {refundMethod.toLowerCase()}
              {restockItems ? ' and returned to stock.' : '.'}
            </p>
            <button type="button" className="u-btn u-btn-primary" style={{ marginTop: 8 }} onClick={() => navigate('/pos')}>
              Return to POS
            </button>
          </div>
        </section>
      ) : sale ? (
        <div className="u-detail-grid">
          <section className="u-panel">
            <div className="u-panel-head">
              <div>
                <h2>{sale.receiptNumber}</h2>
                <p>{new Date(sale.createdAt).toLocaleString('en-GH')} · {sale.cashier}</p>
              </div>
              <span className={`u-badge ${sale.status === 'Refunded' ? 'amber' : sale.status === 'Partially refunded' ? 'lilac' : 'green'}`}>{sale.status}</span>
            </div>
            {sale.items.map((item, i) => {
              const productImage = state.products.find((product) => product.id === item.productId)?.image
              const remaining = remainingFor(item)
              const qty = returnQtyMap[item.variantId] ?? 0
              return (
                <div className="u-kv-row" key={item.variantId}>
                  <div className="u-cell-main">
                    <ProductThumb src={productImage} alt={item.name} fallback={item.brand.slice(0, 2).toUpperCase()} tone={i % 5} />
                    <div>
                      <strong>{item.name}</strong>
                      <small>
                        {item.variant} · {item.quantity} purchased
                        {item.refundedQuantity ? ` · ${item.refundedQuantity} returned` : ''} · {currency} {item.price.toFixed(2)} ea
                      </small>
                    </div>
                  </div>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 11.5, fontWeight: 700, color: 'var(--muted)' }}>
                    Return qty
                    <input
                      className="u-input"
                      style={{ width: 68, height: 34 }}
                      type="number"
                      min={0}
                      max={remaining}
                      value={remaining === 0 ? 0 : qty}
                      disabled={remaining === 0}
                      onChange={(e) => {
                        const next = Math.min(remaining, Math.max(0, Math.floor(Number(e.target.value) || 0)))
                        setReturnQtyMap((prev) => ({ ...prev, [item.variantId]: next }))
                      }}
                    />
                  </label>
                </div>
              )
            })}
          </section>

          <aside className="u-panel u-form-stack">
            <div className="u-panel-head" style={{ marginBottom: 0 }}>
              <div>
                <h2>Return details</h2>
                <p>{selectedUnits > 0 ? `Partial return (${selectedUnits} selected)` : 'Leave at 0 for full receipt refund'}</p>
              </div>
            </div>
            <label className="u-field">
              Return reason
              <select value={reason} onChange={(e) => setReason(e.target.value)}>
                <option>Changed my mind</option>
                <option>Wrong shade or size</option>
                <option>Damaged product</option>
                <option>Product not suitable</option>
              </select>
            </label>
            <label className="u-field">
              Refund method
              <select value={refundMethod} onChange={(e) => setRefundMethod(e.target.value)}>
                <option>Original payment</option>
                <option>Cash</option>
                <option>Store credit</option>
              </select>
            </label>
            <div className="u-kv-row" style={{ padding: '6px 0' }}>
              <span>Restock returned items</span>
              <label className="u-toggle">
                <input type="checkbox" checked={restockItems} onChange={(e) => setRestockItems(e.target.checked)} />
                <i />
              </label>
            </div>
            <div className="u-kv-row total">
              <span>Refund amount</span>
              <strong>{currency} {refundAmount.toFixed(2)}</strong>
            </div>
            {refundError && <div className="u-alert warn" role="alert">{refundError}</div>}
            <button type="button" className="u-btn u-btn-primary" onClick={() => void refund()} disabled={!hasReturnableUnits || refunding}>
              {sale.status === 'Refunded' ? 'Already refunded' : !hasReturnableUnits ? 'Nothing left to return' : refunding ? 'Processing refund…' : 'Confirm refund'}
            </button>
          </aside>
        </div>
      ) : (
        <section className="u-panel">
          <div className="u-empty">
            <span className="u-empty-icon"><RotateCcw size={24} /></span>
            <h3>Sale not found</h3>
            <p>Complete a checkout in POS first, or double-check the receipt number above and try again.</p>
          </div>
        </section>
      )}
    </div>
  )
}
