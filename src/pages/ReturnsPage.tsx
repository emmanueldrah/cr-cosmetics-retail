import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { CheckCircle2, Pause, RotateCcw, Search, Sparkles } from 'lucide-react'
import { loadState, updateState } from '../services/storage'
import ProductThumb from '../components/ProductThumb'

export default function ReturnsPage() {
  const navigate = useNavigate()
  const [state, setState] = useState(loadState)
  const [query, setQuery] = useState(state.sales[0]?.receiptNumber || '')
  const [reason, setReason] = useState('Changed my mind')
  const [refundMethod, setRefundMethod] = useState('Original payment')
  const [restockItems, setRestockItems] = useState(true)
  const [returnQtyMap, setReturnQtyMap] = useState<Record<string, number>>({})
  const [completed, setCompleted] = useState<{ receipt: string; amount: number; units: number } | null>(null)

  const sale = state.sales.find((s) => s.receiptNumber.toLowerCase().includes(query.trim().toLowerCase()))

  const selectedUnits = useMemo(() => {
    if (!sale) return 0
    return sale.items.reduce((sum, item) => sum + Math.min(item.quantity, Math.max(0, returnQtyMap[item.variantId] ?? 0)), 0)
  }, [sale, returnQtyMap])

  const refundAmount = useMemo(() => {
    if (!sale) return 0
    if (selectedUnits === 0) return sale.total
    return sale.items.reduce((sum, item) => {
      const qty = Math.min(item.quantity, Math.max(0, returnQtyMap[item.variantId] ?? 0))
      return sum + qty * item.price
    }, 0)
  }, [sale, returnQtyMap, selectedUnits])

  const refund = () => {
    if (!sale) return
    const isFullDefault = selectedUnits === 0
    const returnItems = sale.items
      .map((item) => ({
        ...item,
        retQty: isFullDefault ? item.quantity : Math.min(item.quantity, Math.max(0, returnQtyMap[item.variantId] ?? 0)),
      }))
      .filter((item) => item.retQty > 0)

    const unitsReturned = returnItems.reduce((sum, item) => sum + item.retQty, 0)
    const now = new Date().toISOString()

    updateState((s) => {
      const nextMovements = [...s.inventoryMovements]
      const nextProducts = restockItems
        ? s.products.map((product) => {
            let modified = false
            const variants = product.variants.map((variant) => {
              const matched = returnItems.find((r) => r.variantId === variant.id)
              if (!matched) return variant
              modified = true
              nextMovements.unshift({
                id: `mov-ret-${Date.now()}-${variant.id}`,
                createdAt: now,
                product: product.name,
                variant: variant.name,
                type: 'Return',
                before: variant.stock,
                changed: matched.retQty,
                after: variant.stock + matched.retQty,
                user: s.user?.name || 'CR Admin',
                reference: sale.receiptNumber,
              })
              return { ...variant, stock: variant.stock + matched.retQty }
            })
            return modified ? { ...product, variants } : product
          })
        : s.products

      return {
        ...s,
        products: nextProducts,
        inventoryMovements: nextMovements,
        sales: s.sales.map((x) => (x.id === sale.id ? { ...x, status: 'Refunded' } : x)),
        auditLogs: [
          {
            id: `aud-${Date.now()}`,
            createdAt: now,
            actor: s.user?.name || 'CR Admin',
            action: `Refund issued (${unitsReturned} unit${unitsReturned === 1 ? '' : 's'} · ${reason})`,
            module: 'Sales',
            entity: sale.receiptNumber,
            device: 'Store terminal',
          },
          ...s.auditLogs,
        ],
      }
    })
    setCompleted({ receipt: sale.receiptNumber, amount: refundAmount, units: unitsReturned })
    setReturnQtyMap({})
    setState(loadState())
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
              {completed.receipt} · GH₵ {completed.amount.toFixed(2)} refunded ({completed.units} unit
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
              <span className={`u-badge ${sale.status === 'Refunded' ? 'amber' : 'green'}`}>{sale.status}</span>
            </div>
            {sale.items.map((item, i) => {
              const productImage = state.products.find((product) => product.id === item.productId)?.image
              const qty = returnQtyMap[item.variantId] ?? 0
              return (
                <div className="u-kv-row" key={item.variantId}>
                  <div className="u-cell-main">
                    <ProductThumb src={productImage} alt={item.name} fallback={item.brand.slice(0, 2).toUpperCase()} tone={i % 5} />
                    <div>
                      <strong>{item.name}</strong>
                      <small>{item.variant} · {item.quantity} purchased · GH₵ {item.price.toFixed(2)} ea</small>
                    </div>
                  </div>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 11.5, fontWeight: 700, color: 'var(--muted)' }}>
                    Return qty
                    <input
                      className="u-input"
                      style={{ width: 68, height: 34 }}
                      type="number"
                      min={0}
                      max={item.quantity}
                      value={qty}
                      onChange={(e) => {
                        const next = Math.min(item.quantity, Math.max(0, Math.floor(Number(e.target.value) || 0)))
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
              <strong>GH₵ {refundAmount.toFixed(2)}</strong>
            </div>
            <button type="button" className="u-btn u-btn-primary" onClick={refund} disabled={sale.status === 'Refunded'}>
              {sale.status === 'Refunded' ? 'Already refunded' : 'Confirm refund'}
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
