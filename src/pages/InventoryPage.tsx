import { useMemo, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import {
  Activity,
  Boxes,
  CheckCircle2,
  Clock3,
  Download,
  PackageCheck,
  Search,
  Sparkles,
  TrendingUp,
  TriangleAlert,
  X,
} from 'lucide-react'
import { loadState, addInventoryMovement, submitStockCount } from '../services/storage'
import { exportCsv } from '../utils/exportCsv'
import ProductThumb from '../components/ProductThumb'

const PAGE_SIZE = 20

export default function InventoryPage() {
  const [state, setState] = useState(loadState)
  const location = useLocation()
  const navigate = useNavigate()
  const [query, setQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState('All stock')
  const [page, setPage] = useState(1)
  const [adjust, setAdjust] = useState<{ productId: string; variantId: string; label: string } | null>(null)
  const [changed, setChanged] = useState('1')
  const [countMap, setCountMap] = useState<Record<string, number>>({})
  const [savedNotice, setSavedNotice] = useState('')

  const mode = location.pathname.includes('/movements')
    ? 'movements'
    : location.pathname.includes('/stock-count')
      ? 'count'
      : location.pathname.includes('/expiry')
        ? 'expiry'
        : 'overview'

  const allRows = useMemo(
    () => state.products.flatMap((p) => p.variants.map((v) => ({ p, v }))),
    [state.products],
  )

  const filtered = useMemo(
    () =>
      allRows.filter(({ p, v }) => {
        const matchesQuery = `${p.name} ${p.brand} ${v.sku} ${v.name}`.toLowerCase().includes(query.toLowerCase())
        const status = v.stock === 0 ? 'Out of stock' : v.stock <= p.minStock ? 'Low stock' : 'Available'
        const matchesStatus = statusFilter === 'All stock' || status === statusFilter
        return matchesQuery && matchesStatus
      }),
    [allRows, query, statusFilter],
  )

  const totalStock = allRows.reduce((n, x) => n + x.v.stock, 0)
  const low = allRows.filter((x) => x.v.stock > 0 && x.v.stock <= x.p.minStock).length
  const out = allRows.filter((x) => x.v.stock === 0).length
  const stockValue = allRows.reduce((n, x) => n + x.v.stock * x.v.retailPrice, 0)

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE))
  const currentPage = Math.min(page, totalPages)
  const pageRows = filtered.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE)
  const startIdx = filtered.length ? (currentPage - 1) * PAGE_SIZE + 1 : 0
  const endIdx = Math.min(currentPage * PAGE_SIZE, filtered.length)

  const apply = () => {
    if (!adjust) return
    addInventoryMovement(adjust.productId, adjust.variantId, Number(changed) || 0, state.user?.name || 'CR Admin', `ADJ-${Date.now().toString().slice(-5)}`)
    setSavedNotice(`Stock adjusted for ${adjust.label}.`)
    setAdjust(null)
    setChanged('1')
    setState(loadState())
  }

  return (
    <div className="u-page">
      <section className="u-hero is-sage">
        <div className="u-hero-body">
          <span className="u-eyebrow"><Sparkles size={12} /> Stock control</span>
          <h2>
            {mode === 'movements'
              ? 'Inventory movement log'
              : mode === 'count'
                ? 'Physical stock count'
                : mode === 'expiry'
                  ? 'Batch expiry tracking'
                  : 'Keep every shelf balanced'}
          </h2>
          <p>
            {mode === 'movements'
              ? 'Audit every receipt, adjustment, return, and correction in real time.'
              : mode === 'count'
                ? 'Verify shelf counts against recorded stock and submit updates.'
                : mode === 'expiry'
                  ? 'Spot short-dated cosmetics early so nothing goes to waste.'
                  : `${state.products.length} products and ${allRows.length} variants tracked across your store.`}
          </p>
        </div>
        <div className="u-hero-actions">
          <button
            type="button"
            className="u-btn u-btn-glass"
            onClick={() =>
              exportCsv(
                'cr-cosmetics-inventory',
                ['Product', 'Variant', 'SKU', 'Stock', 'Minimum'],
                filtered.map(({ p, v }) => [p.name, v.name, v.sku, v.stock, p.minStock]),
              )
            }
          >
            <Download size={15} /> Export
          </button>
          {mode !== 'count' && (
            <button type="button" className="u-btn u-btn-primary" onClick={() => navigate('/app/inventory/stock-count')}>
              <PackageCheck size={15} /> Start stock count
            </button>
          )}
        </div>
      </section>

      <div className="u-toolbar">
        <div className="u-subtabs" role="tablist" aria-label="Inventory sections">
          <button type="button" className={`u-subtab ${mode === 'overview' ? 'active' : ''}`} onClick={() => navigate('/app/inventory')}>
            <Boxes size={14} /> Overview
          </button>
          <button type="button" className={`u-subtab ${mode === 'movements' ? 'active' : ''}`} onClick={() => navigate('/app/inventory/movements')}>
            <Activity size={14} /> Movements ({state.inventoryMovements.length})
          </button>
          <button type="button" className={`u-subtab ${mode === 'count' ? 'active' : ''}`} onClick={() => navigate('/app/inventory/stock-count')}>
            <PackageCheck size={14} /> Stock count
          </button>
          <button type="button" className={`u-subtab ${mode === 'expiry' ? 'active' : ''}`} onClick={() => navigate('/app/inventory/expiry')}>
            <Clock3 size={14} /> Expiry tracking
          </button>
        </div>
      </div>

      {savedNotice && (
        <div className="u-alert success">
          <CheckCircle2 size={16} /> {savedNotice}
        </div>
      )}

      {mode === 'overview' && (
        <section className="u-metrics" aria-label="Stock metrics">
          <article className="u-metric tone-lilac">
            <span className="u-metric-icon"><Boxes size={19} /></span>
            <small>Total units on hand</small>
            <strong>{totalStock.toLocaleString()}</strong>
            <span className="u-metric-foot neutral">Across {allRows.length} variants</span>
          </article>
          <article className="u-metric tone-amber">
            <span className="u-metric-icon"><TriangleAlert size={19} /></span>
            <small>Low stock alerts</small>
            <strong>{low}</strong>
            <span className="u-metric-foot warn">At or below minimum</span>
          </article>
          <article className="u-metric tone-rose">
            <span className="u-metric-icon"><Clock3 size={19} /></span>
            <small>Out of stock</small>
            <strong>{out}</strong>
            <span className={`u-metric-foot ${out > 0 ? 'danger' : ''}`}>Needs reorder</span>
          </article>
          <article className="u-metric tone-sage">
            <span className="u-metric-icon"><TrendingUp size={19} /></span>
            <small>Inventory value</small>
            <strong>GH₵ {Math.round(stockValue).toLocaleString()}</strong>
            <span className="u-metric-foot">At retail price</span>
          </article>
        </section>
      )}

      {mode === 'movements' && (
        <section className="u-metrics" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))' }}>
          <article className="u-metric tone-lilac">
            <span className="u-metric-icon"><Clock3 size={19} /></span>
            <small>Recorded movements</small>
            <strong>{state.inventoryMovements.length}</strong>
            <span className="u-metric-foot neutral">Local audit history</span>
          </article>
          <article className="u-metric tone-sage">
            <span className="u-metric-icon"><PackageCheck size={19} /></span>
            <small>Units received</small>
            <strong>{state.inventoryMovements.filter((m) => m.changed > 0).reduce((s, m) => s + m.changed, 0)}</strong>
            <span className="u-metric-foot">Additions</span>
          </article>
          <article className="u-metric tone-amber">
            <span className="u-metric-icon"><TriangleAlert size={19} /></span>
            <small>Reductions</small>
            <strong>{Math.abs(state.inventoryMovements.filter((m) => m.changed < 0).reduce((s, m) => s + m.changed, 0))}</strong>
            <span className="u-metric-foot warn">Manual deductions</span>
          </article>
        </section>
      )}

      {mode !== 'expiry' && (
        <div className="u-filter-bar">
          <label className="u-filter-search">
            <Search size={16} />
            <input
              value={query}
              onChange={(e) => {
                setQuery(e.target.value)
                setPage(1)
              }}
              placeholder="Search product, brand, variant, or SKU..."
            />
          </label>
          {mode !== 'movements' && (
            <select
              className="u-select"
              aria-label="Inventory status"
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value)
                setPage(1)
              }}
            >
              <option>All stock</option>
              <option>Available</option>
              <option>Low stock</option>
              <option>Out of stock</option>
            </select>
          )}
        </div>
      )}

      {mode === 'movements' ? (
        <section className="u-table-card">
          <div className="u-table-wrap">
            <table className="u-table">
              <thead>
                <tr>
                  <th>Date & time</th>
                  <th>Product</th>
                  <th>Type</th>
                  <th>Before</th>
                  <th>Changed</th>
                  <th>After</th>
                  <th>User</th>
                  <th>Reference</th>
                </tr>
              </thead>
              <tbody>
                {state.inventoryMovements.length ? (
                  state.inventoryMovements.map((m) => (
                    <tr key={m.id}>
                      <td>{new Date(m.createdAt).toLocaleString('en-GH')}</td>
                      <td>
                        <strong>{m.product}</strong>
                        <div style={{ fontSize: 10.5, color: 'var(--muted)' }}>{m.variant}</div>
                      </td>
                      <td><span className="u-badge lilac">{m.type}</span></td>
                      <td>{m.before}</td>
                      <td>
                        <span className={`u-badge ${m.changed >= 0 ? 'green' : 'rose'}`}>
                          {m.changed >= 0 ? `+${m.changed}` : m.changed}
                        </span>
                      </td>
                      <td><strong>{m.after}</strong></td>
                      <td>{m.user}</td>
                      <td>{m.reference}</td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan={8}>
                      <div className="u-empty">
                        <span className="u-empty-icon"><Clock3 size={24} /></span>
                        <h3>No movement activity yet</h3>
                        <p>Adjust any product in Stock Overview to see receipts, counts, and corrections logged here.</p>
                      </div>
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      ) : mode === 'expiry' ? (
        <section className="u-table-card">
          <div className="u-empty">
            <span className="u-empty-icon"><Clock3 size={24} /></span>
            <h3>No batch expiry data in the live database</h3>
            <p>Expiry dates are not stored against live products, so there are no expiry batches to list.</p>
          </div>
        </section>
      ) : (
        <section className="u-table-card">
          <div className="u-table-wrap">
            <table className="u-table">
              <thead>
                <tr>
                  <th>Product</th>
                  <th>Variant</th>
                  <th>SKU</th>
                  <th>On hand</th>
                  <th>Minimum</th>
                  {mode === 'count' && <th>Counted qty</th>}
                  {mode === 'count' && <th>Variance</th>}
                  <th>Status</th>
                  {mode === 'overview' && <th aria-label="Adjust" />}
                </tr>
              </thead>
              <tbody>
                {pageRows.map(({ p, v }, idx) => {
                  const status = v.stock === 0 ? 'Out of stock' : v.stock <= p.minStock ? 'Low stock' : 'Available'
                  const tone = status === 'Available' ? 'green' : status === 'Low stock' ? 'amber' : 'rose'
                  return (
                    <tr key={v.id}>
                      <td>
                        <div className="u-cell-main">
                          <ProductThumb src={p.image} alt={p.name} fallback={p.brand.slice(0, 2).toUpperCase()} tone={idx % 5} />
                          <div>
                            <strong>{p.name}</strong>
                            <small>{p.brand}</small>
                          </div>
                        </div>
                      </td>
                      <td>{v.name}</td>
                      <td>{v.sku}</td>
                      <td className="u-money">{v.stock}</td>
                      <td>{p.minStock}</td>
                      {mode === 'count' && (() => {
                        const entered = v.id in countMap ? countMap[v.id] : v.stock
                        const variance = entered - v.stock
                        return (
                          <>
                            <td>
                              <input
                                className="u-input"
                                style={{ width: 92, height: 34 }}
                                type="number"
                                min={0}
                                value={entered}
                                onChange={(e) => setCountMap((prev) => ({ ...prev, [v.id]: Math.max(0, Math.floor(Number(e.target.value) || 0)) }))}
                              />
                            </td>
                            <td>
                              <span className={`u-badge ${variance === 0 ? 'neutral' : variance > 0 ? 'green' : 'rose'}`}>
                                {variance === 0 ? 'Match' : variance > 0 ? `+${variance}` : variance}
                              </span>
                            </td>
                          </>
                        )
                      })()}
                      <td><span className={`u-badge ${tone}`}>{status}</span></td>
                      {mode === 'overview' && (
                        <td>
                          <button
                            type="button"
                            className="u-btn u-btn-soft u-btn-sm"
                            onClick={() => setAdjust({ productId: p.id, variantId: v.id, label: `${p.name} (${v.name})` })}
                          >
                            Adjust
                          </button>
                        </td>
                      )}
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          <div className="u-table-footer">
            <span>Showing {startIdx}–{endIdx} of {filtered.length} variants</span>
            <div className="u-pager">
              <button type="button" disabled={currentPage <= 1} onClick={() => setPage((x) => x - 1)}>Previous</button>
              <button type="button" className="active">{currentPage} / {totalPages}</button>
              <button type="button" disabled={currentPage >= totalPages} onClick={() => setPage((x) => x + 1)}>Next</button>
              {mode === 'count' && (
                <button
                  type="button"
                  className="u-btn u-btn-primary u-btn-sm"
                  style={{ marginLeft: 8 }}
                  onClick={() => {
                    const updated = submitStockCount(countMap, state.user?.name || 'CR Admin')
                    setCountMap({})
                    setState(loadState())
                    setSavedNotice(
                      updated > 0
                        ? `Stock count submitted — ${updated} variant${updated === 1 ? '' : 's'} adjusted and logged.`
                        : 'Stock count verified — all counted quantities matched on-hand stock.',
                    )
                    navigate('/app/inventory')
                  }}
                >
                  Submit count
                </button>
              )}
            </div>
          </div>
        </section>
      )}

      {adjust && (
        <div className="u-modal-backdrop">
          <section className="u-modal">
            <div className="u-modal-head">
              <div>
                <span className="u-eyebrow">Manual adjustment</span>
                <h2>Adjust stock</h2>
              </div>
              <button type="button" className="u-icon-circle" onClick={() => setAdjust(null)} aria-label="Close">
                <X size={17} />
              </button>
            </div>
            <p style={{ margin: 0, color: 'var(--muted)', fontSize: 12.5 }}>
              Updating <strong>{adjust.label}</strong>. Positive values add stock; negative values deduct units.
            </p>
            <label className="u-field">
              Quantity change
              <input className="u-input" type="number" value={changed} onChange={(e) => setChanged(e.target.value)} />
            </label>
            <div className="u-modal-actions">
              <button type="button" className="u-btn u-btn-soft" onClick={() => setAdjust(null)}>Cancel</button>
              <button type="button" className="u-btn u-btn-primary" onClick={apply}>Apply adjustment</button>
            </div>
          </section>
        </div>
      )}
    </div>
  )
}
