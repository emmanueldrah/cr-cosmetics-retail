import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  ArrowUpRight,
  Banknote,
  Building2,
  CheckCircle2,
  CreditCard,
  Minus,
  Pause,
  Plus,
  ReceiptText,
  RotateCcw,
  ScanBarcode,
  Search,
  Smartphone,
  Trash2,
  UserRound,
  X,
} from 'lucide-react'
import { loadState, saveCart, holdCart, completeSaleRemote } from '../services/storage'
import type { CartLine, Product } from '../types/domain'
import ProductThumb from '../components/ProductThumb'
import { canAccessPath } from '../access'
import { currentCurrencySymbol } from '../utils/currency'

const POS_LIMIT = 48

export default function POSPage() {
  const navigate = useNavigate()
  const [state, setState] = useState(() => loadState())
  const barcodeRef = useRef<HTMLInputElement>(null)
  const [query, setQuery] = useState('')
  const [activeCategory, setActiveCategory] = useState('All')
  const [selectedVariants, setSelectedVariants] = useState<Record<string, string>>({})
  const [scanMessage, setScanMessage] = useState('')
  const [receiptLookupOpen, setReceiptLookupOpen] = useState(false)
  const [receiptQuery, setReceiptQuery] = useState('')
  const [emailOpen, setEmailOpen] = useState(false)
  const [emailAddress, setEmailAddress] = useState('')
  const [emailSent, setEmailSent] = useState(false)
  const [emailSending, setEmailSending] = useState(false)
  const [emailError, setEmailError] = useState('')
  const [emailConfigured, setEmailConfigured] = useState<boolean | null>(null)
  const [payment, setPayment] = useState(false)
  const [method, setMethod] = useState<'Cash' | 'Mobile Money' | 'Card' | 'Bank Transfer'>('Cash')
  const [received, setReceived] = useState('')
  const [complete, setComplete] = useState(false)
  const [customer, setCustomer] = useState('')
  const [reference, setReference] = useState('')
  const [offline, setOffline] = useState(!navigator.onLine)
  const [submittingSale, setSubmittingSale] = useState(false)
  const currency = currentCurrencySymbol()
  const canViewReturns = canAccessPath(state.user?.role, '/pos/returns')
  const canViewInventory = canAccessPath(state.user?.role, '/app/inventory')
  const canViewReceipts = canAccessPath(state.user?.role, '/pos/sales')

  useEffect(() => {
    barcodeRef.current?.focus()
  }, [])

  useEffect(() => {
    const sync = () => setOffline(!navigator.onLine)
    const changed = () => setState(loadState())
    window.addEventListener('online', sync)
    window.addEventListener('offline', sync)
    window.addEventListener('cr-state-change', changed)
    return () => {
      window.removeEventListener('online', sync)
      window.removeEventListener('offline', sync)
      window.removeEventListener('cr-state-change', changed)
    }
  }, [])

  const cart = state.cart
  const setCart = (next: CartLine[]) => {
    saveCart(next)
    setState(loadState())
  }

  const add = (product: Product, variant: Product['variants'][number]) => {
    const existing = cart.find((x) => x.variantId === variant.id)
    if (existing && existing.quantity >= variant.stock) {
      setScanMessage('The cart already contains all available units for this variant.')
      return
    }
    const next: CartLine = {
      productId: product.id,
      variantId: variant.id,
      name: product.name,
      brand: product.brand,
      variant: variant.name,
      price: variant.retailPrice,
      quantity: existing ? existing.quantity + 1 : 1,
    }
    setCart(existing ? cart.map((x) => (x.variantId === variant.id ? next : x)) : [...cart, next])
    setScanMessage(`${product.name} added to the cart.`)
  }

  const categories = useMemo(
    () => ['All', ...Array.from(new Set(state.products.map((p) => p.category))).slice(0, 7)],
    [state.products],
  )

  const visibleProducts = useMemo(
    () =>
      state.products.filter(
        (product) =>
          product.status === 'Active' &&
          (activeCategory === 'All' || product.category === activeCategory) &&
          (!query.trim() ||
            `${product.name} ${product.brand} ${product.category} ${product.variants.map((v) => `${v.name} ${v.sku} ${v.barcode}`).join(' ')}`
              .toLowerCase()
              .includes(query.trim().toLowerCase())),
      ),
    [state.products, activeCategory, query],
  )

  const shownProducts = visibleProducts.slice(0, POS_LIMIT)

  const resolveSearch = () => {
    const value = query.trim().toLowerCase()
    if (!value) {
      setScanMessage('Scan or enter a barcode, SKU, or product name.')
      return
    }
    const anyMatch = state.products
      .flatMap((product) => product.variants.map((variant) => ({ product, variant })))
      .find(({ variant }) => variant.barcode.trim().toLowerCase() === value || variant.sku.toLowerCase() === value)
    if (anyMatch) {
      if (anyMatch.product.status === 'Inactive') {
        setScanMessage(`${anyMatch.product.name} is inactive and cannot be sold.`)
        return
      }
      if (anyMatch.variant.stock === 0) {
        setScanMessage(`${anyMatch.product.name} is out of stock.`)
        return
      }
      add(anyMatch.product, anyMatch.variant)
      setQuery('')
      return
    }
    const productMatch = state.products.find((p) => p.status === 'Active' && (p.name.toLowerCase().includes(value) || p.brand.toLowerCase().includes(value)))
    const variant = productMatch?.variants.find((item) => item.stock > 0)
    if (productMatch && variant) {
      add(productMatch, variant)
      setQuery('')
      return
    }
    setScanMessage(`No product found for “${query.trim()}”.`)
  }

  const receiptMatches = (q: string) =>
    state.sales.filter(
      (s) => s.receiptNumber.toLowerCase().includes(q.trim().toLowerCase()) || s.id.toLowerCase().includes(q.trim().toLowerCase()),
    )

  const itemCount = cart.reduce((sum, line) => sum + line.quantity, 0)
  const total = cart.reduce((sum, line) => sum + line.price * line.quantity, 0)
  const receivedNumber = Number(received)
  const change = Number.isFinite(receivedNumber) ? Math.max(0, receivedNumber - total) : 0

  const confirm = async () => {
    if (submittingSale || offline) return
    setSubmittingSale(true)
    try {
    const result = await completeSaleRemote({
      createdAt: new Date().toISOString(),
      cashier: state.user?.name || 'CR Admin',
      customerName: customer || undefined,
      items: cart.map((x) => ({ ...x, lineTotal: x.price * x.quantity })),
      subtotal: total,
      discount: 0,
      tax: 0,
      total,
      payment: { method, amount: method === 'Cash' ? (Number.isFinite(receivedNumber) ? receivedNumber : total) : total, reference: reference || undefined },
    })
    setState(result)
    setComplete(true)
    setPayment(false)
    } catch (reason) {
      setScanMessage(reason instanceof Error ? reason.message : 'The sale could not be completed.')
    } finally {
      setSubmittingSale(false)
    }
  }

  const openEmailModal = () => {
    setEmailError('')
    setEmailSent(false)
    setEmailOpen(true)
    if (emailConfigured === null) {
      void fetch('/api/capabilities', { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(8000) })
        .then(async (response) => {
          if (!response.ok) throw new Error('Capability check failed.')
          return response.json() as Promise<{ emailReceipts?: boolean }>
        })
        .then((payload) => setEmailConfigured(Boolean(payload.emailReceipts)))
        .catch(() => setEmailConfigured(false))
    }
  }

  const sendEmailReceipt = async () => {
    const sale = loadState().sales[0]
    if (!sale) {
      setEmailError('The completed sale could not be found. Refresh and try again.')
      return
    }
    setEmailSending(true)
    setEmailError('')
    try {
      const response = await fetch('/api/receipts/email', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ saleId: sale.id, receiptNumber: sale.receiptNumber, email: emailAddress.trim() }),
        signal: AbortSignal.timeout(15000),
      })
      const payload = await response.json().catch(() => null) as { error?: string } | null
      if (!response.ok) throw new Error(payload?.error || 'The receipt email could not be sent.')
      setEmailSent(true)
    } catch (reason) {
      setEmailError(reason instanceof Error ? reason.message : 'The receipt email could not be sent.')
    } finally {
      setEmailSending(false)
    }
  }

  if (complete) {
    const latest = loadState().sales[0]
    return (
      <div className="u-success-wrap">
        <section className="u-panel" style={{ textAlign: 'center', display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div className="u-success-icon">✓</div>
          <div>
            <span className="u-eyebrow">Receipt issued</span>
            <h2 style={{ margin: '4px 0', fontSize: 24, fontWeight: 800 }}>Sale completed</h2>
            <p style={{ margin: 0, color: 'var(--muted)', fontSize: 12 }}>
              {latest?.receiptNumber || 'Pending receipt'} · {state.store.name}
            </p>
          </div>
          {latest?.syncStatus === 'Pending' && (
            <div className="u-alert warn">Offline sale saved. Pending synchronization.</div>
          )}
          <div className="u-receipt-preview" style={{ textAlign: 'left' }}>
            <header>
              <strong>{state.store.name}</strong>
              {state.store.address && <span>{state.store.address}</span>}
              {state.store.phone && <span>{state.store.phone}</span>}
            </header>
            {latest?.items.map((x) => (
              <div className="u-kv-row" style={{ padding: '4px 0' }} key={x.variantId}>
                <span>{x.quantity} × {x.name}</span>
                <b>{currency} {(x.quantity * x.price).toFixed(2)}</b>
              </div>
            ))}
            <div className="u-kv-row total" style={{ padding: '8px 0 0' }}>
              <span>Total paid</span>
              <strong>{currency} {(latest?.total || 0).toFixed(2)}</strong>
            </div>
            <footer>{state.store.receiptFooter}</footer>
          </div>
          <div className="u-modal-actions" style={{ justifyContent: 'center', flexWrap: 'wrap' }}>
            <button type="button" className="u-btn u-btn-soft" onClick={() => window.print()}>Print receipt</button>
            <button type="button" className="u-btn u-btn-soft" onClick={openEmailModal}>Email receipt</button>
            <button
              type="button"
              className="u-btn u-btn-primary"
              onClick={() => {
                setComplete(false)
                setReceived('')
                setReference('')
                setEmailOpen(false)
                setEmailSent(false)
                setEmailError('')
                setEmailSending(false)
                setEmailAddress('')
                setState(loadState())
              }}
            >
              Start new sale
            </button>
          </div>
        </section>

        {emailOpen && (
          <div className="u-modal-backdrop">
            <section className="u-modal">
              <div className="u-modal-head">
                <div>
                  <span className="u-eyebrow">Receipt delivery</span>
                  <h2>Email receipt</h2>
                </div>
                <button type="button" className="u-icon-circle" onClick={() => setEmailOpen(false)} aria-label="Close"><X size={17} /></button>
              </div>
              {emailSent ? (
                <div className="u-alert success"><CheckCircle2 size={17} /> Receipt sent to {emailAddress}</div>
              ) : emailConfigured === false ? (
                <div className="u-alert warn" role="status">Email delivery is not configured for this deployment. Add RESEND_API_KEY and RECEIPT_FROM_EMAIL to the server environment to enable receipt emails.</div>
              ) : (
                <label className="u-field">
                  Customer email address
                  <input className="u-input" type="email" value={emailAddress} onChange={(e) => { setEmailAddress(e.target.value); setEmailError('') }} placeholder="customer@email.com" />
                </label>
              )}
              {emailError && <div className="u-alert warn" role="alert">{emailError}</div>}
              <div className="u-modal-actions">
                <button type="button" className="u-btn u-btn-soft" onClick={() => setEmailOpen(false)}>Close</button>
                {!emailSent && emailConfigured !== false && (
                  <button
                    type="button"
                    className="u-btn u-btn-primary"
                    disabled={emailConfigured !== true || emailSending || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailAddress.trim())}
                    onClick={() => void sendEmailReceipt()}
                  >
                    {emailSending ? 'Sending…' : emailConfigured === null ? 'Checking email…' : 'Send receipt'}
                  </button>
                )}
              </div>
            </section>
          </div>
        )}
      </div>
    )
  }

  return (
    <>
      <div className="pos-workspace">
        <section className="pos-catalog-col">
          <div className="pos-action-strip">
            <div className="u-subtabs">
              <button type="button" className="u-subtab active" onClick={() => navigate('/pos')}>Register</button>
              <button type="button" className="u-subtab" onClick={() => navigate('/pos/held-sales')}>
                <Pause size={13} /> Held ({state.heldSales.length})
              </button>
              {canViewReturns && <button type="button" className="u-subtab" onClick={() => navigate('/pos/returns')}>
                <RotateCcw size={13} /> Returns
              </button>}
            </div>

            <div className="u-toolbar-actions">
              <span className="pos-sale-badge">
                Sale <strong>New receipt</strong>
              </span>
              {canViewReceipts && <button type="button" className="u-btn u-btn-soft u-btn-sm" onClick={() => setReceiptLookupOpen(true)}>
                <Search size={14} /> Find receipt
              </button>}
              {canViewInventory && <button type="button" className="u-btn u-btn-soft u-btn-sm" onClick={() => navigate('/app/inventory')}>
                Stock <ArrowUpRight size={13} />
              </button>}
            </div>
          </div>

          <label className="pos-scan-bar">
            <ScanBarcode size={21} />
            <input
              ref={barcodeRef}
              value={query}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  resolveSearch()
                }
              }}
              onChange={(e) => {
                setQuery(e.target.value)
                setScanMessage('')
              }}
              placeholder="Scan barcode, SKU, or product name..."
              aria-label="Barcode, SKU, or product name"
            />
            <button type="button" className="u-btn u-btn-primary u-btn-sm" onClick={resolveSearch}>
              Add item
            </button>
          </label>

          {scanMessage && (
            <div className={`u-alert ${scanMessage.includes('added') ? 'success' : 'warn'}`} role="status">
              {scanMessage}
            </div>
          )}

          <div className="u-subtabs" style={{ width: '100%' }}>
            {categories.map((cat) => (
              <button
                type="button"
                key={cat}
                className={`u-subtab ${activeCategory === cat ? 'active' : ''}`}
                onClick={() => setActiveCategory(cat)}
              >
                {cat}
              </button>
            ))}
          </div>

          <div className="pos-products-scroll">
            {shownProducts.length === 0 ? (
              <div className="u-panel">
                <div className="u-empty">
                  <span className="u-empty-icon"><Search size={24} /></span>
                  <h3>No matching products</h3>
                  <p>Try another barcode, SKU, brand, or category tab.</p>
                </div>
              </div>
            ) : (
              <>
                <div className="pos-grid">
                  {shownProducts.map((product, index) => {
                    const selectedVariant =
                      product.variants.find((v) => v.id === selectedVariants[product.id]) ??
                      product.variants.find((v) => v.stock > 0) ??
                      product.variants[0]
                    const stockCls = !selectedVariant || selectedVariant.stock === 0 ? 'out' : selectedVariant.stock <= product.minStock ? 'low' : ''
                    return (
                      <article className="pos-card" key={product.id}>
                        <button
                          type="button"
                          className="pos-card-btn"
                          disabled={!selectedVariant || selectedVariant.stock === 0}
                          onClick={() => selectedVariant && add(product, selectedVariant)}
                        >
                          <span className={`pos-card-art t${index % 5} ${product.image ? 'has-img' : ''}`}>
                            {product.image && (
                              <img
                                src={product.image}
                                alt={product.name}
                                loading="lazy"
                                onError={(e) => {
                                  e.currentTarget.style.display = 'none'
                                  e.currentTarget.parentElement?.classList.remove('has-img')
                                }}
                              />
                            )}
                            <b>{product.brand.slice(0, 2).toUpperCase()}</b>
                            <small>{product.category}</small>
                          </span>
                          <span className="pos-card-copy">
                            <strong>{product.name}</strong>
                            <small>{product.brand} · {selectedVariant?.name ?? 'Standard'}</small>
                          </span>
                          <span className="pos-card-foot">
                            <b>{currency} {selectedVariant?.retailPrice.toFixed(2) ?? '0.00'}</b>
                            <small className={stockCls}>
                              {selectedVariant?.stock ? `${selectedVariant.stock} left` : 'Out'}
                            </small>
                          </span>
                        </button>
                        {product.variants.length > 1 && (
                          <select
                            className="pos-variant-select"
                            aria-label={`Choose variant for ${product.name}`}
                            value={selectedVariant?.id ?? ''}
                            onChange={(e) => setSelectedVariants({ ...selectedVariants, [product.id]: e.target.value })}
                          >
                            {product.variants.map((v) => (
                              <option key={v.id} value={v.id}>{v.name} ({v.stock})</option>
                            ))}
                          </select>
                        )}
                      </article>
                    )
                  })}
                </div>
                {visibleProducts.length > POS_LIMIT && (
                  <p style={{ textAlign: 'center', fontSize: 11, color: 'var(--muted)', margin: '12px 0 4px' }}>
                    Showing first {POS_LIMIT} of {visibleProducts.length} products — search or pick a category to narrow down.
                  </p>
                )}
              </>
            )}
          </div>
        </section>

        <aside className="pos-cart" aria-label="Current sale cart">
          <div className="pos-cart-head">
            <div>
              <span>Current cart</span>
              <strong>{itemCount} {itemCount === 1 ? 'item' : 'items'}</strong>
            </div>
            <button type="button" className="u-icon-circle" onClick={() => setCart([])} aria-label="Clear cart" title="Clear cart">
              <Trash2 size={16} />
            </button>
          </div>

          <div className="pos-customer-box">
            <UserRound size={17} />
            <div>
              <span>Customer</span>
              <input
                aria-label="Customer name"
                value={customer}
                onChange={(e) => setCustomer(e.target.value)}
                placeholder="Customer name (optional)"
              />
            </div>
          </div>

          <div className="pos-cart-lines" aria-live="polite">
            {cart.length === 0 ? (
              <div className="u-empty" style={{ margin: 'auto 0', padding: '24px 12px' }}>
                <span className="u-empty-icon"><ReceiptText size={24} /></span>
                <strong>Ready for scan</strong>
                <span>Tap a product or scan a barcode to start building this sale.</span>
              </div>
            ) : (
              cart.map((line, index) => {
                const productImage = state.products.find((product) => product.id === line.productId)?.image
                return (
                <article className="pos-cart-line" key={line.variantId}>
                  <div className="pos-cart-line-top">
                    <ProductThumb src={productImage} alt={line.name} fallback={line.brand.slice(0, 2).toUpperCase()} tone={index % 5} />
                    <div className="pos-cart-line-copy">
                      <strong>{line.name}</strong>
                      <small>{line.brand} · {line.variant}</small>
                    </div>
                    <div className="pos-cart-line-price">
                      <strong>{currency} {(line.price * line.quantity).toFixed(2)}</strong>
                      <span>{currency} {line.price.toFixed(2)} ea</span>
                    </div>
                  </div>
                  <div className="pos-cart-line-bottom">
                    <div className="pos-qty">
                      <button type="button" onClick={() => setCart(cart.map((x, i) => (i === index ? { ...x, quantity: Math.max(1, x.quantity - 1) } : x)))} aria-label="Decrease quantity">
                        <Minus size={12} />
                      </button>
                      <input
                        value={line.quantity}
                        onChange={(e) => setCart(cart.map((x, i) => (i === index ? { ...x, quantity: Math.max(1, Number(e.target.value) || 1) } : x)))}
                        aria-label="Quantity"
                      />
                      <button type="button" onClick={() => setCart(cart.map((x, i) => (i === index ? { ...x, quantity: x.quantity + 1 } : x)))} aria-label="Increase quantity">
                        <Plus size={12} />
                      </button>
                    </div>
                    <button type="button" className="pos-cart-remove" onClick={() => setCart(cart.filter((_, i) => i !== index))} aria-label="Remove item">
                      <X size={13} />
                    </button>
                  </div>
                </article>
                )
              })
            )}
          </div>

          <div className="pos-totals">
            <div><span>Subtotal</span><b>{currency} {total.toFixed(2)}</b></div>
            <div><span>Discount</span><b>{currency} 0.00</b></div>
            <div><span>Tax</span><b>{currency} 0.00</b></div>
            <div className="grand"><span>Grand total</span><strong>{currency} {total.toFixed(2)}</strong></div>
          </div>

          <div className="pos-cart-actions">
            <button
              type="button"
              className="u-btn u-btn-soft"
              disabled={!cart.length}
              onClick={() => {
                holdCart(customer, 'Held from POS')
                setCustomer('')
                setState(loadState())
                setScanMessage('Sale moved to Held sales.')
              }}
            >
              <Pause size={14} /> Hold
            </button>
            <button type="button" className="u-btn u-btn-primary" disabled={!cart.length} onClick={() => setPayment(true)}>
              Charge {currency} {total.toFixed(2)}
            </button>
          </div>
        </aside>
      </div>

      {payment && (
        <div className="u-modal-backdrop">
          <section className="u-modal">
            <div className="u-modal-head">
              <div>
                <span className="u-eyebrow">Checkout payment</span>
                <h2>Complete sale</h2>
              </div>
              <button type="button" className="u-icon-circle" onClick={() => setPayment(false)} aria-label="Close">
                <X size={17} />
              </button>
            </div>

            <div className="u-kv-row" style={{ background: 'var(--lilac-soft)', padding: '12px 15px', borderRadius: 14 }}>
              <span style={{ color: 'var(--lilac-deep)', fontWeight: 700 }}>Total due</span>
              <strong style={{ color: 'var(--lilac-deep)', fontSize: 22 }}>{currency} {total.toFixed(2)}</strong>
            </div>

            <div className="u-pay-methods">
              {([
                ['Cash', Banknote],
                ['Mobile Money', Smartphone],
                ['Card', CreditCard],
                ['Bank Transfer', Building2],
              ] as const).map(([label, Icon]) => (
                <button key={label} type="button" className={`u-pay-method ${method === label ? 'active' : ''}`} onClick={() => setMethod(label)}>
                  <Icon size={18} /> {label}
                </button>
              ))}
            </div>

            {method === 'Cash' ? (
              <div className="u-form-stack">
                <label className="u-field">
                  Amount received ({currency})
                  <input className="u-input" value={received} onChange={(e) => setReceived(e.target.value)} inputMode="decimal" placeholder="0.00" />
                </label>
                <div className="u-quick-amounts">
                  {[50, 100, 200, 500].map((v) => (
                    <button key={v} type="button" className="u-btn u-btn-soft u-btn-sm" onClick={() => setReceived(String(v))}>
                      {currency} {v}
                    </button>
                  ))}
                </div>
                <div className="u-kv-row" style={{ paddingBottom: 0 }}>
                  <span>Change due</span>
                  <strong style={{ fontSize: 16 }}>{currency} {change.toFixed(2)}</strong>
                </div>
              </div>
            ) : (
              <label className="u-field">
                {method} reference number
                <input className="u-input" value={reference} onChange={(e) => setReference(e.target.value)} placeholder="Enter transaction reference" />
              </label>
            )}

            <div className="u-modal-actions">
              <button type="button" className="u-btn u-btn-soft" onClick={() => setPayment(false)}>Back to cart</button>
              <button
                type="button"
                className="u-btn u-btn-primary"
                disabled={submittingSale || offline || (method === 'Cash' ? !Number.isFinite(receivedNumber) || receivedNumber < total : !reference.trim())}
                onClick={confirm}
              >
                {offline ? 'Connection required' : submittingSale ? 'Completing…' : 'Confirm payment'}
              </button>
            </div>
          </section>
        </div>
      )}

      {receiptLookupOpen && (
        <div className="u-modal-backdrop" onClick={() => setReceiptLookupOpen(false)}>
          <section className="u-modal" onClick={(e) => e.stopPropagation()}>
            <div className="u-modal-head">
              <div>
                <span className="u-eyebrow">Sale search</span>
                <h2>Find a receipt</h2>
              </div>
              <button type="button" className="u-icon-circle" onClick={() => setReceiptLookupOpen(false)} aria-label="Close">
                <X size={17} />
              </button>
            </div>
            <label className="u-filter-search" style={{ flex: 'none' }}>
              <Search size={16} />
              <input
                autoFocus
                value={receiptQuery}
                onChange={(e) => setReceiptQuery(e.target.value)}
                placeholder="CR-261202-062BFC"
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    const match = receiptMatches(receiptQuery)[0]
                    if (match) {
                      setReceiptLookupOpen(false)
                      navigate(`/pos/sales/${match.receiptNumber}`)
                    }
                  }
                }}
              />
            </label>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {receiptMatches(receiptQuery).length > 0 ? (
                receiptMatches(receiptQuery).slice(0, 6).map((sale) => (
                  <button
                    type="button"
                    key={sale.id}
                    className="u-kv-row"
                    style={{ border: 0, background: 'var(--bg)', padding: '10px 13px', borderRadius: 12, cursor: 'pointer', width: '100%', textAlign: 'left' }}
                    onClick={() => {
                      setReceiptLookupOpen(false)
                      navigate(`/pos/sales/${sale.receiptNumber}`)
                    }}
                  >
                    <div>
                      <strong>{sale.receiptNumber}</strong>
                      <div style={{ fontSize: 10.5, color: 'var(--muted)' }}>
                        {new Date(sale.createdAt).toLocaleString('en-GH')} · {sale.cashier}
                      </div>
                    </div>
                    <strong className="u-money">{currency} {sale.total.toFixed(2)}</strong>
                  </button>
                ))
              ) : (
                <div className="u-empty" style={{ padding: 20 }}>
                  <span>No completed sale matches “{receiptQuery.trim()}”.</span>
                </div>
              )}
            </div>
          </section>
        </div>
      )}
    </>
  )
}
