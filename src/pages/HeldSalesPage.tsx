import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Pause, Play, RotateCcw, Sparkles, Trash2, X } from 'lucide-react'
import { loadState, resumeHeldSale, deleteHeldSale } from '../services/storage'
import { canAccessPath } from '../access'

export default function HeldSalesPage() {
  const navigate = useNavigate()
  const [state, setState] = useState(loadState)
  const [removeId, setRemoveId] = useState<string | null>(null)
  const canViewReturns = canAccessPath(state.user?.role, '/pos/returns')
  const refresh = () => setState(loadState())

  return (
    <div className="u-page">
      <div className="u-toolbar">
        <div className="u-subtabs">
          <button type="button" className="u-subtab" onClick={() => navigate('/pos')}>Register</button>
          <button type="button" className="u-subtab active" onClick={() => navigate('/pos/held-sales')}>
            <Pause size={13} /> Held ({state.heldSales.length})
          </button>
          {canViewReturns && <button type="button" className="u-subtab" onClick={() => navigate('/pos/returns')}>
            <RotateCcw size={13} /> Returns
          </button>}
        </div>
      </div>

      <section className="u-hero is-amber">
        <div className="u-hero-body">
          <span className="u-eyebrow"><Sparkles size={12} /> Paused carts</span>
          <h2>Held sales waiting to resume</h2>
          <p>{state.heldSales.length} {state.heldSales.length === 1 ? 'transaction is' : 'transactions are'} safely paused without losing any cart items.</p>
        </div>
        <div className="u-hero-actions">
          <button type="button" className="u-btn u-btn-primary" onClick={() => navigate('/pos')}>
            Return to POS
          </button>
        </div>
      </section>

      {state.heldSales.length === 0 ? (
        <section className="u-panel">
          <div className="u-empty">
            <span className="u-empty-icon"><Pause size={24} /></span>
            <h3>No held sales right now</h3>
            <p>Use “Hold” in the Point of Sale register to pause a customer&apos;s basket and resume it anytime.</p>
            <button type="button" className="u-btn u-btn-primary" style={{ marginTop: 8 }} onClick={() => navigate('/pos')}>
              Open Point of Sale
            </button>
          </div>
        </section>
      ) : (
        <div className="u-card-grid">
          {state.heldSales.map((sale) => (
            <article className="u-held-card" key={sale.id}>
              <div className="u-panel-head" style={{ marginBottom: 0 }}>
                <div>
                  <span className="u-eyebrow">Held cart</span>
                  <h2 style={{ marginTop: 2 }}>HLD-{sale.id.slice(-6).toUpperCase()}</h2>
                </div>
                <span className="u-badge amber">Held</span>
              </div>

              <div className="u-held-meta">
                <div><span>Cashier</span><b>{sale.cashier}</b></div>
                <div><span>Customer</span><b>{sale.customerName || 'Guest customer'}</b></div>
                <div><span>Items</span><b>{sale.items.reduce((n, x) => n + x.quantity, 0)}</b></div>
              </div>

              {sale.note && (
                <p style={{ margin: 0, fontSize: 11.5, color: 'var(--muted)', fontStyle: 'italic' }}>
                  “{sale.note}”
                </p>
              )}

              <div className="u-kv-row" style={{ padding: '6px 0 0' }}>
                <span style={{ fontSize: 11 }}>{new Date(sale.heldAt).toLocaleString('en-GH')}</span>
                <strong style={{ fontSize: 16 }}>GH₵ {sale.total.toFixed(2)}</strong>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '0.8fr 1.2fr', gap: 9 }}>
                <button type="button" className="u-btn u-btn-danger" onClick={() => setRemoveId(sale.id)}>
                  <Trash2 size={14} /> Delete
                </button>
                <button
                  type="button"
                  className="u-btn u-btn-primary"
                  onClick={() => {
                    resumeHeldSale(sale.id)
                    refresh()
                    navigate('/pos')
                  }}
                >
                  <Play size={14} /> Resume sale
                </button>
              </div>
            </article>
          ))}
        </div>
      )}

      {removeId && (
        <div className="u-modal-backdrop" onClick={() => setRemoveId(null)}>
          <section className="u-modal" onClick={(e) => e.stopPropagation()}>
            <div className="u-modal-head">
              <div>
                <span className="u-eyebrow">Confirm removal</span>
                <h2>Delete held sale?</h2>
              </div>
              <button type="button" className="u-icon-circle" onClick={() => setRemoveId(null)} aria-label="Close">
                <X size={17} />
              </button>
            </div>
            <p style={{ margin: 0, fontSize: 12.5, color: 'var(--muted)' }}>
              This permanently removes the paused cart and all of its items.
            </p>
            <div className="u-modal-actions">
              <button type="button" className="u-btn u-btn-soft" onClick={() => setRemoveId(null)}>Cancel</button>
              <button
                type="button"
                className="u-btn u-btn-berry"
                onClick={() => {
                  deleteHeldSale(removeId)
                  setRemoveId(null)
                  refresh()
                }}
              >
                Delete sale
              </button>
            </div>
          </section>
        </div>
      )}
    </div>
  )
}
