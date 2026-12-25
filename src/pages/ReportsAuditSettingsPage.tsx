import { useState } from 'react'
import { useLocation } from 'react-router-dom'
import {
  Activity,
  Building2,
  CalendarDays,
  CheckCircle2,
  Download,
  Package,
  ReceiptText,
  RefreshCw,
  Save,
  ScrollText,
  Search,
  ShoppingBag,
  Sparkles,
  TrendingUp,
  TriangleAlert,
  Users,
  Wifi,
  X,
} from 'lucide-react'
import { getLastSyncError, loadState, syncPendingTransactions, syncRemoteNow, updateState } from '../services/storage'
import { exportCsv } from '../utils/exportCsv'
import ProductThumb from '../components/ProductThumb'

export default function ReportsAuditSettingsPage() {
  const location = useLocation()
  const mode = location.pathname.includes('/audit-log') ? 'audit' : location.pathname.includes('/settings') ? 'settings' : 'reports'
  if (mode === 'audit') return <AuditPage />
  if (mode === 'settings') return <SettingsPage />
  return <ReportsPage />
}

const dayLabels = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const barColors = ['#9B7ACB', '#EF9BAB', '#F2A04B', '#FFD06E', '#A6C97B', '#77B6DA', '#9B7ACB']
const methodColors = ['#A883D5', '#F18D9B', '#F4C66D', '#77B5D9']

function ReportsPage() {
  const state = loadState()
  const [renderedAt] = useState(() => new Date())
  const completed = state.sales.filter((sale) => sale.status === 'Completed')
  const sold = completed.reduce((n, s) => n + s.total, 0)

  const now = renderedAt
  const trend = Array.from({ length: 7 }, (_, index) => {
    const start = new Date(now)
    start.setHours(0, 0, 0, 0)
    start.setDate(start.getDate() - (6 - index))
    const end = new Date(start)
    end.setDate(end.getDate() + 1)
    const value = completed
      .filter((sale) => {
        const at = new Date(sale.createdAt)
        return at >= start && at < end
      })
      .reduce((sum, sale) => sum + sale.total, 0)
    return { day: dayLabels[start.getDay()], value }
  })
  const trendTotal = trend.reduce((sum, day) => sum + day.value, 0)

  const methodTotals = new Map<string, number>()
  for (const sale of completed) {
    methodTotals.set(sale.payment.method, (methodTotals.get(sale.payment.method) || 0) + sale.total)
  }
  const methodTotalValue = [...methodTotals.values()].reduce((sum, value) => sum + value, 0)
  const methods = [...methodTotals.entries()].map(([name, value], index) => ({
    name,
    value: methodTotalValue ? Math.round((value / methodTotalValue) * 100) : 0,
    color: methodColors[index % methodColors.length],
  }))
  const highestDailySales = Math.max(...trend.map((day) => day.value), 1)
  const paymentGradient = methods.reduce((gradient, method, index) => {
    const start = methods.slice(0, index).reduce((total, item) => total + item.value, 0)
    const end = start + method.value
    return `${gradient}${gradient ? ', ' : ''}${method.color} ${start}% ${end}%`
  }, '')

  const inventoryValue = state.products.reduce(
    (sum, product) => sum + product.variants.reduce((line, variant) => line + variant.stock * variant.retailPrice, 0),
    0,
  )
  const repeatCount = state.customers.filter((customer) => customer.purchases > 0).length
  const repeatPercent = state.customers.length ? Math.round((repeatCount / state.customers.length) * 100) : 0

  const bestSellerMap = new Map<string, { id: string; name: string; brand: string; image?: string; units: number; value: number; stock: number }>()
  for (const sale of completed) {
    for (const item of sale.items) {
      const product = state.products.find((entry) => entry.id === item.productId)
      const current = bestSellerMap.get(item.productId) || {
        id: item.productId,
        name: item.name,
        brand: item.brand,
        image: product?.image,
        units: 0,
        value: 0,
        stock: product ? product.variants.reduce((sum, variant) => sum + variant.stock, 0) : 0,
      }
      current.units += item.quantity
      current.value += item.lineTotal
      bestSellerMap.set(item.productId, current)
    }
  }
  const bestSellers = [...bestSellerMap.values()].sort((a, b) => b.value - a.value).slice(0, 5)

  return (
    <div className="u-page">
      <section className="u-hero">
        <div className="u-hero-body">
          <span className="u-eyebrow"><Sparkles size={12} /> Analytics & insights</span>
          <h2>Weekly performance snapshot</h2>
          <p>Sales velocity, payment distribution, live stock value, and your highest-earning beauty lines.</p>
        </div>
        <div className="u-hero-actions">
          <span className="u-btn u-btn-glass" style={{ cursor: 'default' }}>
            <CalendarDays size={15} /> This week
          </span>
          <button
            type="button"
            className="u-btn u-btn-berry"
            onClick={() =>
              exportCsv(
                'cr-cosmetics-report',
                ['Product', 'Brand', 'Units sold', 'Sales value', 'Stock'],
                bestSellers.map((p) => [p.name, p.brand, p.units, p.value, p.stock]),
              )
            }
          >
            <Download size={15} /> Export report
          </button>
        </div>
      </section>

      <section className="u-metrics">
        <article className="u-metric tone-lilac">
          <span className="u-metric-icon"><TrendingUp size={19} /></span>
          <small>Net sales</small>
          <strong>GH₵ {sold.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>
          <span className="u-metric-foot">{completed.length} completed sale{completed.length === 1 ? '' : 's'}</span>
        </article>
        <article className="u-metric tone-sage">
          <span className="u-metric-icon"><Package size={19} /></span>
          <small>Inventory value</small>
          <strong>GH₵ {Math.round(inventoryValue).toLocaleString()}</strong>
          <span className="u-metric-foot">At retail price</span>
        </article>
        <article className="u-metric tone-rose">
          <span className="u-metric-icon"><ShoppingBag size={19} /></span>
          <small>Transactions</small>
          <strong>{state.sales.length}</strong>
          <span className="u-metric-foot">All live orders</span>
        </article>
        <article className="u-metric tone-sky">
          <span className="u-metric-icon"><Users size={19} /></span>
          <small>Repeat customers</small>
          <strong>{repeatPercent}%</strong>
          <span className="u-metric-foot neutral">{repeatCount} of {state.customers.length} with purchases</span>
        </article>
      </section>

      <section className="u-reports-grid">
        <article className="u-panel">
          <div className="u-panel-head">
            <div>
              <h2>Sales over time</h2>
              <p>Completed sales · last 7 days</p>
            </div>
            <span className="u-badge lilac">GH₵ {trendTotal.toLocaleString()}</span>
          </div>
          <div className="u-chart-box">
            <div className="overview-bars" aria-label="Sales over the last seven days">
              {trend.map((day, index) => (
                <div key={day.day} className="overview-bars__item" title={`${day.day}: GH₵ ${day.value.toLocaleString()}`}>
                  <span className="overview-bars__value">GH₵ {day.value.toLocaleString()}</span>
                  <i style={{ height: `${Math.max((day.value / highestDailySales) * 100, day.value ? 4 : 1)}%`, background: barColors[index] }} />
                  <b>{day.day}</b>
                </div>
              ))}
            </div>
          </div>
        </article>

        <article className="u-panel">
          <div className="u-panel-head">
            <div>
              <h2>Payment mix</h2>
              <p>Share of completed sales</p>
            </div>
            <span className="u-badge rose">{methods.length} method{methods.length === 1 ? '' : 's'}</span>
          </div>
          <div className="category-chart" style={{ height: 220 }}>
            {methods.length === 0 ? (
              <div className="reference-empty" style={{ width: '100%' }}>No completed payments recorded yet.</div>
            ) : (
              <>
                <div className="category-donut overview-donut" style={{ height: 195, background: `conic-gradient(${paymentGradient || '#eee 0% 100%'})` }} role="img" aria-label="Payment method distribution" />
            <div className="category-legend">
              {methods.map((m) => (
                <div key={m.name}>
                  <i style={{ background: m.color }} />
                  <span>{m.name}</span>
                  <strong>{m.value}%</strong>
                </div>
              ))}
            </div>
              </>
            )}
          </div>
        </article>
      </section>

      <section className="u-table-card">
        <div className="u-panel-head" style={{ padding: '16px 18px 10px', marginBottom: 0 }}>
          <div>
            <h2>Best-selling products</h2>
            <p>Ranked by sales value in live orders</p>
          </div>
        </div>
        <div className="u-table-wrap">
          <table className="u-table">
            <thead>
              <tr>
                <th>Rank</th>
                <th>Product</th>
                <th>Brand</th>
                <th>Units sold</th>
                <th>Sales value</th>
                <th>In stock</th>
              </tr>
            </thead>
            <tbody>
              {bestSellers.length === 0 ? (
                <tr>
                  <td colSpan={6}>
                    <div className="u-empty">
                      <span className="u-empty-icon"><ShoppingBag size={24} /></span>
                      <h3>No product sales yet</h3>
                      <p>Best sellers will appear once completed live orders include items.</p>
                    </div>
                  </td>
                </tr>
              ) : (
                bestSellers.map((p, i) => (
                  <tr key={p.id}>
                    <td><span className={`u-mono t${i % 5}`}>#{i + 1}</span></td>
                    <td>
                      <div className="u-cell-main">
                        <ProductThumb src={p.image} alt={p.name} fallback={p.brand.slice(0, 2).toUpperCase()} tone={i % 5} />
                        <strong>{p.name}</strong>
                      </div>
                    </td>
                    <td>{p.brand}</td>
                    <td>{p.units}</td>
                    <td className="u-money">GH₵ {p.value.toLocaleString()}</td>
                    <td><span className="u-badge green">{p.stock}</span></td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  )
}

function AuditPage() {
  const state = loadState()
  const [query, setQuery] = useState('')
  const [moduleFilter, setModuleFilter] = useState('All modules')
  const [selected, setSelected] = useState<string[] | null>(null)

  const events = state.auditLogs.map((entry) => [
    new Date(entry.createdAt).toLocaleString('en-GH', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }),
    entry.actor,
    entry.action,
    entry.module,
    entry.entity || '—',
    entry.device || 'Back office',
  ])
  const activeUsers = new Set(state.auditLogs.map((entry) => entry.actor)).size

  const filtered = events.filter((row) => {
    const matchesQ = row.join(' ').toLowerCase().includes(query.toLowerCase())
    const matchesM = moduleFilter === 'All modules' || row[3] === moduleFilter
    return matchesQ && matchesM
  })

  return (
    <div className="u-page">
      <section className="u-hero is-sky">
        <div className="u-hero-body">
          <span className="u-eyebrow"><Sparkles size={12} /> Security trail</span>
          <h2>Store activity log</h2>
          <p>Review every recorded action across sales, stock adjustments, customer updates, and store settings.</p>
        </div>
        <div className="u-hero-actions">
          <button
            type="button"
            className="u-btn u-btn-glass"
            onClick={() => exportCsv('cr-cosmetics-audit-log', ['Date', 'User', 'Action', 'Module', 'Entity', 'Device'], filtered)}
          >
            <Download size={15} /> Export log
          </button>
        </div>
      </section>

      <section className="u-metrics">
        <article className="u-metric tone-lilac">
          <span className="u-metric-icon"><ScrollText size={19} /></span>
          <small>Logged events</small>
          <strong>{events.length}</strong>
          <span className="u-metric-foot neutral">Live audit trail</span>
        </article>
        <article className="u-metric tone-sky">
          <span className="u-metric-icon"><ShoppingBag size={19} /></span>
          <small>POS actions</small>
          <strong>{events.filter((e) => e[5].includes('POS')).length}</strong>
          <span className="u-metric-foot neutral">Front register</span>
        </article>
        <article className="u-metric tone-sage">
          <span className="u-metric-icon"><Activity size={19} /></span>
          <small>Back office</small>
          <strong>{events.filter((e) => e[5] === 'Back office').length}</strong>
          <span className="u-metric-foot neutral">Management changes</span>
        </article>
        <article className="u-metric tone-amber">
          <span className="u-metric-icon"><Users size={19} /></span>
          <small>Active users</small>
          <strong>{activeUsers}</strong>
          <span className="u-metric-foot neutral">Recorded actors</span>
        </article>
      </section>

      <div className="u-filter-bar">
        <label className="u-filter-search">
          <Search size={16} />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search user, action, or entity..." />
        </label>
        <select className="u-select" aria-label="Module" value={moduleFilter} onChange={(e) => setModuleFilter(e.target.value)}>
          <option>All modules</option>
          <option>Sales</option>
          <option>Inventory</option>
          <option>Customers</option>
          <option>Settings</option>
          <option>General</option>
        </select>
      </div>

      <section className="u-table-card">
        <div className="u-table-wrap">
          <table className="u-table">
            <thead>
              <tr>
                <th>Date & time</th>
                <th>User</th>
                <th>Action</th>
                <th>Module</th>
                <th>Entity</th>
                <th>Device</th>
                <th aria-label="Details" />
              </tr>
            </thead>
            <tbody>
              {filtered.map((r, i) => (
                <tr key={i} className="is-clickable" onClick={() => setSelected(r)}>
                  <td><strong>{r[0]}</strong></td>
                  <td>{r[1]}</td>
                  <td>{r[2]}</td>
                  <td><span className={`u-badge ${r[3] === 'Sales' ? 'green' : r[3] === 'Inventory' ? 'amber' : r[3] === 'Customers' ? 'rose' : 'lilac'}`}>{r[3]}</span></td>
                  <td>{r[4]}</td>
                  <td>{r[5]}</td>
                  <td>
                    <button type="button" className="u-btn u-btn-soft u-btn-sm" onClick={(e) => { e.stopPropagation(); setSelected(r) }}>
                      Details
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {selected && (
        <div className="u-modal-backdrop" onClick={() => setSelected(null)}>
          <section className="u-modal" onClick={(e) => e.stopPropagation()}>
            <div className="u-modal-head">
              <div>
                <span className="u-eyebrow">Audit event</span>
                <h2>{selected[2]}</h2>
              </div>
              <button type="button" className="u-icon-circle" onClick={() => setSelected(null)} aria-label="Close">
                <X size={17} />
              </button>
            </div>
            <div>
              {['Date & time', 'User', 'Action', 'Module', 'Entity', 'Device'].map((label, idx) => (
                <div className="u-kv-row" key={label}>
                  <span>{label}</span>
                  <b>{selected[idx]}</b>
                </div>
              ))}
            </div>
            <div className="u-modal-actions">
              <button type="button" className="u-btn u-btn-primary" onClick={() => setSelected(null)}>Done</button>
            </div>
          </section>
        </div>
      )}
    </div>
  )
}

function SettingsPage() {
  const initialState = loadState()
  const initialStore = initialState.store
  const sampleProduct = initialState.products.find((product) => product.variants.length > 0)
  const sampleVariant = sampleProduct?.variants[0]
  const [saving, setSaving] = useState(false)
  const [savedToast, setSavedToast] = useState<{ text: string; tone: 'success' | 'warn' } | null>(null)
  const [store, setStore] = useState(initialStore.name)
  const [address, setAddress] = useState(initialStore.address)
  const [phone, setPhone] = useState(initialStore.phone)
  const [email, setEmail] = useState(initialStore.email)
  const [businessNumber, setBusinessNumber] = useState(initialStore.businessNumber)
  const [footer, setFooter] = useState(initialStore.receiptFooter)
  const [currency, setCurrency] = useState(initialStore.currency || 'GHS')
  const [taxMode, setTaxMode] = useState<'None' | 'VAT included' | 'VAT added'>(initialStore.taxMode || 'None')
  const [autoSync, setAutoSync] = useState(initialStore.autoSync !== false)
  const [pendingCount, setPendingCount] = useState(
    () => initialState.syncQueue.filter((event) => event.status === 'Pending').length,
  )
  const [syncing, setSyncing] = useState(false)

  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    if (saving) return
    setSaving(true)
    setSavedToast(null)
    updateState((s) => ({
      ...s,
      store: {
        name: store,
        address,
        phone,
        email,
        businessNumber,
        receiptFooter: footer,
        currency,
        taxMode,
        autoSync,
      },
    }), true)
    const saved = await syncRemoteNow()
    setSaving(false)
    setSavedToast(
      saved
        ? { text: 'Store preferences saved successfully.', tone: 'success' }
        : {
            text: getLastSyncError() || 'Store preferences were kept in this tab but could not be saved to Neon. Sync will retry automatically.',
            tone: 'warn',
          },
    )
  }

  const runSyncNow = async () => {
    if (syncing) return
    setSyncing(true)
    setSavedToast(null)
    try {
      const flushed = await syncRemoteNow()
      if (!flushed) {
        setSavedToast({
          text: getLastSyncError() || 'Sync did not complete. Check your connection and try again.',
          tone: 'warn',
        })
        return
      }
      const synced = syncPendingTransactions()
      if (synced > 0) {
        const saved = await syncRemoteNow()
        if (!saved) {
          setSavedToast({
            text: getLastSyncError() || 'Pending transactions were updated locally but could not be saved to Neon.',
            tone: 'warn',
          })
          return
        }
      }
      setPendingCount(loadState().syncQueue.filter((event) => event.status === 'Pending').length)
      setSavedToast({
        text: synced > 0
          ? `Synchronized ${synced} pending transaction${synced === 1 ? '' : 's'}.`
          : 'Workspace changes are synchronized with Neon.',
        tone: 'success',
      })
    } finally {
      setSyncing(false)
    }
  }

  const basePrice = sampleVariant?.retailPrice || 0
  const vatAdded = taxMode === 'VAT added' ? basePrice * 0.15 : 0
  const vatIncluded = taxMode === 'VAT included' ? basePrice - basePrice / 1.15 : 0
  const previewTotal = basePrice + vatAdded
  const sym = currency === 'USD' ? '$' : currency === 'EUR' ? '€' : currency === 'NGN' ? '₦' : 'GH₵'

  return (
    <div className="u-page">
      <section className="u-hero is-rose">
        <div className="u-hero-body">
          <span className="u-eyebrow"><Sparkles size={12} /> Preferences</span>
          <h2>Store, receipt & sync settings</h2>
          <p>Customize how CR Cosmetics appears on printed receipts, digital invoices, and offline sync queues.</p>
        </div>
        <div className="u-hero-actions">
          <button type="submit" form="settings-form" className="u-btn u-btn-primary" disabled={saving}>
            <Save size={15} /> {saving ? 'Saving…' : 'Save changes'}
          </button>
        </div>
      </section>

      {savedToast && (
        <div className={`u-alert ${savedToast.tone}`} role={savedToast.tone === 'warn' ? 'alert' : 'status'}>
          {savedToast.tone === 'warn' ? <TriangleAlert size={17} /> : <CheckCircle2 size={17} />} {savedToast.text}
        </div>
      )}

      <form id="settings-form" className="u-form-layout" onSubmit={save}>
        <div className="u-form-stack">
          <section className="u-panel">
            <div className="u-section-title">
              <span className="u-section-icon lilac"><Building2 size={19} /></span>
              <div>
                <h2>Store information</h2>
                <p>Details shown on receipts and reports</p>
              </div>
            </div>
            <div className="u-form-grid">
              <label className="u-field">
                Store name
                <input className="u-input" value={store} onChange={(e) => setStore(e.target.value)} />
              </label>
              <label className="u-field">
                Business number
                <input className="u-input" value={businessNumber} onChange={(e) => setBusinessNumber(e.target.value)} placeholder="Ghana tax or business number" />
              </label>
              <label className="u-field">
                Phone
                <input className="u-input" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="030 000 0000" />
              </label>
              <label className="u-field">
                Email
                <input className="u-input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="operations@crcosmetics.com" />
              </label>
              <label className="u-field full">
                Receipt address
                <textarea className="u-textarea" rows={3} value={address} onChange={(e) => setAddress(e.target.value)} placeholder="Street, area and city" />
              </label>
            </div>
          </section>

          <section className="u-panel">
            <div className="u-section-title">
              <span className="u-section-icon rose"><ReceiptText size={19} /></span>
              <div>
                <h2>Receipt preferences</h2>
                <p>Printed and digital receipt content</p>
              </div>
            </div>
            <div className="u-form-grid">
              <label className="u-field full">
                Footer message
                <input className="u-input" value={footer} onChange={(e) => setFooter(e.target.value)} />
              </label>
              <label className="u-field">
                Currency
                <select value={currency} onChange={(e) => setCurrency(e.target.value)}>
                  <option value="GHS">GHS · Ghana Cedi</option>
                  <option value="NGN">NGN · Nigerian Naira</option>
                  <option value="USD">USD · US Dollar</option>
                  <option value="EUR">EUR · Euro</option>
                </select>
              </label>
              <label className="u-field">
                Tax mode
                <select value={taxMode} onChange={(e) => setTaxMode(e.target.value as 'None' | 'VAT included' | 'VAT added')}>
                  <option value="None">None</option>
                  <option value="VAT included">VAT included (15%)</option>
                  <option value="VAT added">VAT added (15%)</option>
                </select>
              </label>
            </div>
          </section>

          <section className="u-panel">
            <div className="u-section-title">
              <span className="u-section-icon sage"><Wifi size={19} /></span>
              <div>
                <h2>Offline synchronization</h2>
                <p>Local queue and connection status</p>
              </div>
            </div>
            <div className="u-kv-row">
              <div>
                <strong>Automatic sync</strong>
                <div style={{ fontSize: 11, color: 'var(--muted)' }}>Sync completed sales when connection returns</div>
              </div>
              <label className="u-toggle">
                <input type="checkbox" checked={autoSync} onChange={(e) => setAutoSync(e.target.checked)} />
                <i />
              </label>
            </div>
            <div className="u-kv-row">
              <div>
                <strong>Pending transactions</strong>
                <div style={{ fontSize: 11, color: 'var(--muted)' }}>
                  {pendingCount} transaction{pendingCount === 1 ? '' : 's'} waiting
                </div>
              </div>
              <button type="button" className="u-btn u-btn-soft u-btn-sm" disabled={syncing} onClick={() => void runSyncNow()}>
                <RefreshCw size={14} /> {syncing ? 'Syncing…' : 'Sync now'}
              </button>
            </div>
          </section>
        </div>

        <aside className="u-panel">
          <div className="u-section-title">
            <span className="u-section-icon amber"><ReceiptText size={19} /></span>
            <div>
              <h2>Live receipt preview</h2>
              <p>How customers see your slip</p>
            </div>
          </div>
          <div className="u-receipt-preview">
            <header>
              <strong>{store || 'CR Cosmetics'}</strong>
              {address && <span>{address}</span>}
              {phone && <span>{phone}</span>}
              {businessNumber && <span>Business No. {businessNumber}</span>}
            </header>
            {sampleProduct && sampleVariant ? (
              <>
                <div className="u-kv-row" style={{ padding: '4px 0' }}>
                  <span>1 × {sampleProduct.name} ({sampleVariant.name})</span>
                  <b>{sym} {basePrice.toFixed(2)}</b>
                </div>
                {taxMode === 'VAT added' && (
                  <div className="u-kv-row" style={{ padding: '3px 0' }}>
                    <span>VAT (15% added)</span>
                    <b>{sym} {vatAdded.toFixed(2)}</b>
                  </div>
                )}
                {taxMode === 'VAT included' && (
                  <div className="u-kv-row" style={{ padding: '3px 0' }}>
                    <span>Includes VAT (15%)</span>
                    <b>{sym} {vatIncluded.toFixed(2)}</b>
                  </div>
                )}
                <div className="u-kv-row total" style={{ padding: '8px 0 0' }}>
                  <span>Total paid</span>
                  <strong>{sym} {previewTotal.toFixed(2)}</strong>
                </div>
              </>
            ) : (
              <p style={{ margin: '8px 0', fontSize: 12, color: 'var(--muted)' }}>No live product available for preview.</p>
            )}
            <footer>{footer || `Thank you for shopping with ${store || 'CR Cosmetics'}`}</footer>
          </div>
        </aside>
      </form>
    </div>
  )
}
