import { lazy, Suspense, useMemo, useState } from 'react'
import { useNavigate, useParams, useLocation } from 'react-router-dom'
import {
  ArrowUpRight,
  Barcode,
  Boxes,
  ChevronLeft,
  Download,
  Image as ImageIcon,
  Layers,
  LayoutGrid,
  List,
  Package,
  Plus,
  Printer,
  Save,
  Search,
  Sparkles,
  TriangleAlert,
} from 'lucide-react'
import { loadState, updateState } from '../services/storage'
import type { Product, ProductVariant } from '../types/domain'
import { exportCsv } from '../utils/exportCsv'
import {
  allocateInternalEan13,
  computeEan13CheckDigit,
  findBarcodeConflicts,
  getBarcodeSymbology,
  isScannableBarcode,
  isThirteenDigits,
  normalizeBarcode,
} from '../utils/barcode'
import ProductThumb from '../components/ProductThumb'
import { makeLabelItem, type LabelItem } from '../utils/barcodeLabels'

const PAGE_SIZE = 20
const BarcodePrintDialog = lazy(() => import('../components/BarcodePrintDialog'))
const BarcodeSvg = lazy(() => import('../components/BarcodeSvg'))

export default function ProductManagementPage() {
  const [state, setState] = useState(loadState)
  const { productId } = useParams()
  const navigate = useNavigate()
  const location = useLocation()
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState('All')
  const [view, setView] = useState<'table' | 'grid'>('table')
  const [page, setPage] = useState(1)
  const [printItems, setPrintItems] = useState<LabelItem[] | null>(null)

  const categories = useMemo(
    () => ['All', ...Array.from(new Set(state.products.map((p) => p.category))).slice(0, 7)],
    [state.products],
  )

  const filtered = useMemo(
    () =>
      state.products.filter(
        (p) =>
          (category === 'All' || p.category === category) &&
          `${p.name} ${p.brand} ${p.category} ${p.variants.map((v) => v.sku).join(' ')}`
            .toLowerCase()
            .includes(query.trim().toLowerCase()),
      ),
    [state.products, category, query],
  )

  const stats = useMemo(() => {
    const variants = state.products.flatMap((p) => p.variants.map((v) => ({ v, min: p.minStock })))
    const lowStock = variants.filter((x) => x.v.stock <= x.min).length
    const totalValue = variants.reduce((sum, x) => sum + x.v.stock * x.v.retailPrice, 0)
    return {
      products: state.products.length,
      variants: variants.length,
      lowStock,
      totalValue,
    }
  }, [state.products])

  if (location.pathname.endsWith('/new') || productId) {
    return (
      <ProductForm
        product={productId ? state.products.find((p) => p.id === productId) : undefined}
        catalogue={state.products}
        storeName={state.store.name}
        onSaved={() => setState(loadState())}
      />
    )
  }

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE))
  const currentPage = Math.min(page, totalPages)
  const pageItems = filtered.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE)
  const startIdx = filtered.length ? (currentPage - 1) * PAGE_SIZE + 1 : 0
  const endIdx = Math.min(currentPage * PAGE_SIZE, filtered.length)

  return (
    <div className="u-page">
      <section className="u-hero">
        <div className="u-hero-body">
          <span className="u-eyebrow"><Sparkles size={12} /> Live catalogue</span>
          <h2>Manage your beauty collection</h2>
          <p>{stats.products} products and {stats.variants} sellable variants synced for POS and store operations.</p>
        </div>
        <div className="u-hero-actions">
          <button type="button" className="u-btn u-btn-soft" onClick={() => navigate('/app/barcodes')}>
            <Barcode size={15} /> Barcodes & labels
          </button>
          <button
            type="button"
            className="u-btn u-btn-glass"
            onClick={() =>
              exportCsv(
                'cr-cosmetics-products',
                ['Product', 'Brand', 'Category', 'Stock'],
                state.products.map((p) => [p.name, p.brand, p.category, p.variants.reduce((n, v) => n + v.stock, 0)]),
              )
            }
          >
            <Download size={15} /> Export
          </button>
          <button type="button" className="u-btn u-btn-berry" onClick={() => navigate('/app/products/new')}>
            <Plus size={15} /> Add product
          </button>
        </div>
      </section>

      <section className="u-metrics" aria-label="Catalogue summary">
        <article className="u-metric tone-lilac">
          <span className="u-metric-icon"><Package size={19} /></span>
          <small>Total products</small>
          <strong>{stats.products}</strong>
          <span className="u-metric-foot neutral">Active store lines</span>
        </article>
        <article className="u-metric tone-sky">
          <span className="u-metric-icon"><Layers size={19} /></span>
          <small>Sellable variants</small>
          <strong>{stats.variants}</strong>
          <span className="u-metric-foot neutral">Shades, sizes & scents</span>
        </article>
        <article className="u-metric tone-amber">
          <span className="u-metric-icon"><TriangleAlert size={19} /></span>
          <small>Needs attention</small>
          <strong>{stats.lowStock}</strong>
          <span className={`u-metric-foot ${stats.lowStock > 0 ? 'warn' : ''}`}>Low or out of stock</span>
        </article>
        <article className="u-metric tone-sage">
          <span className="u-metric-icon"><Boxes size={19} /></span>
          <small>Catalogue value</small>
          <strong>GH₵ {Math.round(stats.totalValue).toLocaleString()}</strong>
          <span className="u-metric-foot">Retail valuation</span>
        </article>
      </section>

      <div className="u-toolbar">
        <div className="u-subtabs" role="tablist" aria-label="Filter by category">
          {categories.map((cat) => (
            <button
              type="button"
              key={cat}
              className={`u-subtab ${category === cat ? 'active' : ''}`}
              onClick={() => {
                setCategory(cat)
                setPage(1)
              }}
            >
              {cat}
            </button>
          ))}
        </div>

        <div className="u-subtabs" aria-label="View mode">
          <button type="button" className={`u-subtab ${view === 'table' ? 'active' : ''}`} onClick={() => setView('table')}>
            <List size={14} /> Table
          </button>
          <button type="button" className={`u-subtab ${view === 'grid' ? 'active' : ''}`} onClick={() => setView('grid')}>
            <LayoutGrid size={14} /> Cards
          </button>
        </div>
      </div>

      <div className="u-filter-bar">
        <label className="u-filter-search">
          <Search size={16} />
          <input
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              setPage(1)
            }}
            placeholder="Search product name, brand, or SKU..."
          />
        </label>
        <select
          className="u-select"
          value={category}
          onChange={(e) => {
            setCategory(e.target.value)
            setPage(1)
          }}
          aria-label="Category"
        >
          {categories.map((cat) => (
            <option key={cat}>{cat}</option>
          ))}
        </select>
      </div>

      {view === 'grid' ? (
        <>
          <div className="u-prod-grid">
            {pageItems.map((p, idx) => {
              const stock = p.variants.reduce((n, v) => n + v.stock, 0)
              const variant = p.variants[0]
              const badgeClass = stock === 0 ? 'rose' : stock <= p.minStock ? 'amber' : 'green'
              return (
                <article className="u-prod-card" key={p.id} onClick={() => navigate(`/app/products/${p.id}`)}>
                  <div className={`u-prod-art t${idx % 5} ${p.image ? 'has-img' : ''}`}>
                    {p.image && (
                      <img
                        src={p.image}
                        alt={p.name}
                        loading="lazy"
                        onError={(e) => {
                          e.currentTarget.style.display = 'none'
                          e.currentTarget.parentElement?.classList.remove('has-img')
                        }}
                      />
                    )}
                    <b>{p.brand.slice(0, 2).toUpperCase()}</b>
                    <span>{p.category}</span>
                  </div>
                  <div>
                    <h3>{p.name}</h3>
                    <small>{p.brand} · {variant?.sku || '—'}</small>
                  </div>
                  <div className="u-prod-card-foot">
                    <strong className="u-money">GH₵ {variant?.retailPrice.toFixed(2) || '0.00'}</strong>
                    <span className={`u-badge ${badgeClass}`}>{stock} left</span>
                  </div>
                </article>
              )
            })}
          </div>
          <div className="u-panel">
            <div className="u-table-footer" style={{ padding: 0, borderTop: 0 }}>
              <span>Showing {startIdx}–{endIdx} of {filtered.length} products</span>
              <div className="u-pager">
                <button type="button" disabled={currentPage <= 1} onClick={() => setPage((x) => x - 1)}>Previous</button>
                <button type="button" className="active">{currentPage} / {totalPages}</button>
                <button type="button" disabled={currentPage >= totalPages} onClick={() => setPage((x) => x + 1)}>Next</button>
              </div>
            </div>
          </div>
        </>
      ) : (
        <section className="u-table-card">
          <div className="u-table-wrap">
            <table className="u-table">
              <thead>
                <tr>
                  <th>Product</th>
                  <th>Category</th>
                  <th>SKU</th>
                  <th>Retail price</th>
                  <th>Stock</th>
                  <th>Status</th>
                  <th aria-label="Edit" />
                </tr>
              </thead>
              <tbody>
                {pageItems.length === 0 ? (
                  <tr>
                    <td colSpan={7}>
                      <div className="u-empty">
                        <span className="u-empty-icon"><Package size={24} /></span>
                        <h3>No products found</h3>
                        <p>Try a different keyword or select another category tab.</p>
                      </div>
                    </td>
                  </tr>
                ) : (
                  pageItems.map((p, idx) => {
                    const stock = p.variants.reduce((n, v) => n + v.stock, 0)
                    const variant = p.variants[0]
                    const printableVariant = p.variants.find((v) => isScannableBarcode(v.barcode))
                    const tone = stock === 0 ? 'rose' : stock <= p.minStock ? 'amber' : 'green'
                    const pct = Math.min(100, Math.round((stock / Math.max(1, p.minStock * 2)) * 100))
                    return (
                      <tr key={p.id} className="is-clickable" onClick={() => navigate(`/app/products/${p.id}`)}>
                        <td>
                          <div className="u-cell-main">
                            <ProductThumb src={p.image} alt={p.name} fallback={p.brand.slice(0, 2).toUpperCase()} tone={idx % 5} />
                            <div>
                              <strong>{p.name}</strong>
                              <small>{p.brand} · {p.variants.length} variant{p.variants.length === 1 ? '' : 's'}</small>
                            </div>
                          </div>
                        </td>
                        <td><span className="u-badge lilac">{p.category}</span></td>
                        <td>{variant?.sku || '—'}</td>
                        <td className="u-money">GH₵ {variant?.retailPrice.toFixed(2) || '0.00'}</td>
                        <td>
                          <div className="u-stock-meter">
                            <span className="u-stock-bar"><i className={tone} style={{ width: `${Math.max(stock > 0 ? 12 : 0, pct)}%` }} /></span>
                            <strong>{stock}</strong>
                          </div>
                        </td>
                        <td><span className={`u-badge ${p.status === 'Active' ? tone : 'neutral'}`}>{stock === 0 ? 'Out of stock' : p.status}</span></td>
                        <td>
                          <div className="u-row-actions">
                            {printableVariant && (
                              <button
                                type="button"
                                className="u-row-arrow"
                                aria-label={`Print barcode label for ${p.name}`}
                                title={`Print barcode label · ${printableVariant.name}`}
                                onClick={(e) => {
                                  e.stopPropagation()
                                  setPrintItems([makeLabelItem(p, printableVariant)])
                                }}
                              >
                                <Printer size={14} />
                              </button>
                            )}
                            <button
                              type="button"
                              className="u-row-arrow"
                              aria-label={`Edit ${p.name}`}
                              onClick={(e) => {
                                e.stopPropagation()
                                navigate(`/app/products/${p.id}/edit`)
                              }}
                            >
                              <ArrowUpRight size={14} />
                            </button>
                          </div>
                        </td>
                      </tr>
                    )
                  })
                )}
              </tbody>
            </table>
          </div>
          <div className="u-table-footer">
            <span>Showing {startIdx}–{endIdx} of {filtered.length} products</span>
            <div className="u-pager">
              <button type="button" disabled={currentPage <= 1} onClick={() => setPage((x) => x - 1)}>Previous</button>
              <button type="button" className="active">{currentPage} / {totalPages}</button>
              <button type="button" disabled={currentPage >= totalPages} onClick={() => setPage((x) => x + 1)}>Next</button>
            </div>
          </div>
        </section>
      )}

      {printItems && (
        <Suspense fallback={null}><BarcodePrintDialog
          items={printItems}
          storeName={state.store.name}
          title="Print product barcode label"
          onClose={() => setPrintItems(null)}
        /></Suspense>
      )}
    </div>
  )
}

function ProductForm({
  product,
  catalogue,
  storeName,
  onSaved,
}: {
  product?: Product
  catalogue: Product[]
  storeName: string
  onSaved: () => void
}) {
  const navigate = useNavigate()
  const editing = Boolean(product)
  const originalVariant = product?.variants[0]
  const [name, setName] = useState(product?.name || '')
  const [brand, setBrand] = useState(product?.brand || '')
  const [category, setCategory] = useState(product?.category || 'Skincare')
  const [description, setDescription] = useState(product?.description || '')
  const [minStock, setMinStock] = useState(String(product?.minStock || 10))
  const [variant, setVariant] = useState(product?.variants[0]?.name || '')
  const [sku, setSku] = useState(product?.variants[0]?.sku || '')
  const [barcode, setBarcode] = useState(product?.variants[0]?.barcode || '')
  const [image, setImage] = useState(product?.image || '')
  const [stock, setStock] = useState(String(product?.variants[0]?.stock || 0))
  const [price, setPrice] = useState(String(product?.variants[0]?.retailPrice || 0))
  const [saving, setSaving] = useState(false)
  const [barcodeError, setBarcodeError] = useState('')
  const [printOpen, setPrintOpen] = useState(false)

  const code = normalizeBarcode(barcode)
  const symbology = getBarcodeSymbology(code)
  const conflicts = code ? findBarcodeConflicts(catalogue, code, originalVariant?.id) : []
  const scannable = symbology === 'EAN-13' || symbology === 'Code 128'

  const savedUnchanged = Boolean(product && originalVariant)
    && name === product?.name
    && brand === product?.brand
    && category === product?.category
    && description === (product?.description || '')
    && Number(minStock) === product?.minStock
    && variant === originalVariant?.name
    && sku === originalVariant?.sku
    && barcode === (originalVariant?.barcode || '')
    && Number(stock) === originalVariant?.stock
    && Number(price) === originalVariant?.retailPrice
    && image.trim() === (product?.image || '')

  const generateBarcode = () => {
    const products = loadState().products
    const generated = allocateInternalEan13(products, originalVariant?.id)
    setBarcode(generated)
    setBarcodeError('')
  }

  const fixCheckDigit = () => {
    if (!isThirteenDigits(code)) return
    setBarcode(code.slice(0, 12) + computeEan13CheckDigit(code.slice(0, 12)))
    setBarcodeError('')
  }

  const save = (e: React.FormEvent) => {
    e.preventDefault()
    const products = loadState().products
    const cleanedCode = normalizeBarcode(barcode)
    if (cleanedCode) {
      const nextSymbology = getBarcodeSymbology(cleanedCode)
      if (nextSymbology === 'Invalid EAN-13') {
        setBarcodeError('This 13-digit code has an invalid EAN-13 check digit. Use "Fix check digit" or generate a new internal code before saving.')
        return
      }
      if (nextSymbology === 'Invalid') {
        setBarcodeError('Barcodes must be a valid 13-digit EAN-13 or up to 80 printable ASCII characters for Code 128.')
        return
      }
      const nextConflicts = findBarcodeConflicts(products, cleanedCode, originalVariant?.id)
      if (nextConflicts.length) {
        setBarcodeError(`This barcode is already assigned to ${nextConflicts[0].productName} · ${nextConflicts[0].variantName}. Every variant needs a unique barcode.`)
        return
      }
    }
    setBarcodeError('')
    setSaving(true)
    const id = product?.id || `p-${Date.now()}`
    const variantId = product?.variants[0]?.id || `v-${Date.now()}`
    const nextVariant: ProductVariant = {
      id: variantId,
      name: variant,
      sku,
      barcode: cleanedCode,
      stock: Number(stock) || 0,
      retailPrice: Number(price) || 0,
    }
    updateState((s) => {
      const next: Product = {
        id,
        name,
        brand,
        category,
        description,
        minStock: Number(minStock) || 0,
        status: 'Active',
        image: image.trim() || undefined,
        variants: product ? [nextVariant, ...product.variants.slice(1)] : [nextVariant],
      }
      return {
        ...s,
        products: editing ? s.products.map((p) => (p.id === id ? next : p)) : [next, ...s.products],
      }
    })
    setTimeout(() => {
      setSaving(false)
      onSaved()
      navigate('/app/products')
    }, 280)
  }

  return (
    <div className="u-page">
      <div className="u-toolbar">
        <button type="button" className="u-back-link" onClick={() => navigate('/app/products')}>
          <ChevronLeft size={16} /> Back to catalogue
        </button>
        <div className="u-toolbar-actions">
          <button type="button" className="u-btn u-btn-soft" onClick={() => navigate('/app/products')}>
            Cancel
          </button>
          <button type="submit" form="product-form" className="u-btn u-btn-primary" disabled={saving}>
            <Save size={15} /> {saving ? 'Saving…' : 'Save product'}
          </button>
        </div>
      </div>

      <section className="u-hero">
        <div className="u-hero-body">
          <span className="u-eyebrow">Product catalogue</span>
          <h2>{editing ? product?.name || 'Edit product' : 'Add a new product'}</h2>
          <p>{editing ? 'Update product information, pricing, and opening stock.' : 'Create a product and its first sellable variant for POS.'}</p>
        </div>
      </section>

      <form id="product-form" className="u-form-layout" onSubmit={save}>
        <div className="u-form-stack">
          <section className="u-panel">
            <div className="u-section-title">
              <span className="u-section-icon lilac"><Package size={19} /></span>
              <div>
                <h2>Basic information</h2>
                <p>Name, brand, category and store description</p>
              </div>
            </div>
            <div className="u-form-grid">
              <label className="u-field">
                Product name
                <input className="u-input" required value={name} onChange={(e) => setName(e.target.value)} placeholder="Product name" />
              </label>
              <label className="u-field">
                Brand
                <input className="u-input" required value={brand} onChange={(e) => setBrand(e.target.value)} placeholder="Brand name" />
              </label>
              <label className="u-field">
                Category
                <select value={category} onChange={(e) => setCategory(e.target.value)}>
                  <option>Makeup</option>
                  <option>Skincare</option>
                  <option>Hair Care</option>
                  <option>Fragrances</option>
                  <option>Body Care</option>
                  <option>Beauty Tools</option>
                </select>
              </label>
              <label className="u-field">
                Minimum stock alert
                <input className="u-input" type="number" min="0" value={minStock} onChange={(e) => setMinStock(e.target.value)} />
              </label>
              <label className="u-field full">
                Description
                <textarea className="u-textarea" rows={4} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Highlight key ingredients, finish, and usage notes..." />
              </label>
            </div>
          </section>

          <section className="u-panel">
            <div className="u-section-title">
              <span className="u-section-icon rose"><Layers size={19} /></span>
              <div>
                <h2>Variant & pricing</h2>
                <p>SKU, barcode, stock count and retail price</p>
              </div>
            </div>
            <div className="u-form-grid">
              <label className="u-field">
                Shade, scent or size
                <input className="u-input" required value={variant} onChange={(e) => setVariant(e.target.value)} placeholder="Size or shade" />
              </label>
              <label className="u-field">
                SKU
                <input className="u-input" required value={sku} onChange={(e) => setSku(e.target.value)} placeholder="SKU code" />
              </label>
              <div className="u-field full">
                <label htmlFor="product-barcode">Barcode</label>
                <div className="u-barcode-input-row">
                  <input
                    id="product-barcode"
                    className="u-input u-barcode-input"
                    value={barcode}
                    onChange={(e) => {
                      setBarcode(e.target.value)
                      setBarcodeError('')
                    }}
                    placeholder="Valid EAN-13 or Code 128 (optional)"
                  />
                  <button
                    type="button"
                    className="u-btn u-btn-soft u-btn-sm"
                    onClick={generateBarcode}
                    title={code ? 'Replace with a new internal EAN-13 barcode' : 'Generate a unique internal EAN-13 barcode'}
                  >
                    <Barcode size={14} /> {code ? 'Replace' : 'Generate'}
                  </button>
                </div>

                {code && conflicts.length > 0 && (
                  <div className="u-alert rose">
                    <TriangleAlert size={15} />
                    <span>
                      Duplicate barcode — already assigned to <strong>{conflicts[0].productName}</strong> · {conflicts[0].variantName}.
                    </span>
                  </div>
                )}

                {code && !conflicts.length && symbology === 'Invalid EAN-13' && (
                  <div className="u-alert rose">
                    <TriangleAlert size={15} />
                    <span>This 13-digit code has an invalid EAN-13 check digit.</span>
                    <button type="button" className="u-btn u-btn-soft u-btn-sm" onClick={fixCheckDigit}>
                      Fix check digit
                    </button>
                  </div>
                )}

                {code && !conflicts.length && symbology === 'Invalid' && (
                  <div className="u-alert rose">
                    <TriangleAlert size={15} />
                    <span>Use a valid 13-digit EAN-13 or up to 80 printable ASCII characters for Code 128.</span>
                  </div>
                )}

                {code && !conflicts.length && scannable && (
                  <div className="u-barcode-preview-card">
                    <div className="u-barcode-preview-canvas">
                      <Suspense fallback={<div className="u-barcode-preview-placeholder">Preparing barcode preview…</div>}>
                        <BarcodeSvg value={code} barHeight={52} fontSize={15} />
                      </Suspense>
                    </div>
                    <div className="u-barcode-preview-meta">
                      <div>
                        <span className={`u-badge ${symbology === 'EAN-13' ? 'green' : 'sky'}`}>{symbology}</span>
                        <strong>{code}</strong>
                      </div>
                      <small>
                        {symbology === 'EAN-13' ? 'EAN-13 · check digit valid' : 'Code 128 · printable ASCII'}
                        {symbology === 'EAN-13' && code.startsWith('20') ? ' · internal prefix 20' : ''}
                      </small>
                      {!savedUnchanged && (
                        <small>
                          {product && originalVariant?.barcode === barcode
                            ? 'Save changes before printing this label.'
                            : 'Save product to keep this barcode and enable printing.'}
                        </small>
                      )}
                    </div>
                    {savedUnchanged && product && originalVariant && (
                      <button type="button" className="u-btn u-btn-soft u-btn-sm" onClick={() => setPrintOpen(true)}>
                        <Printer size={14} /> Print label
                      </button>
                    )}
                  </div>
                )}

                {!code && (
                  <span className="barcode-field-hint">
                    No barcode yet. Generate a unique internal EAN-13 code now, or leave it blank and generate barcodes in <strong>Barcode studio</strong>.
                  </span>
                )}

                {barcodeError && (
                  <div className="u-alert rose" role="alert">
                    <TriangleAlert size={15} />
                    <span>{barcodeError}</span>
                  </div>
                )}
              </div>
              <label className="u-field">
                Opening stock
                <input className="u-input" type="number" min="0" value={stock} onChange={(e) => setStock(e.target.value)} />
              </label>
              <label className="u-field">
                Retail price (GH₵)
                <input className="u-input" type="number" min="0" step="0.01" value={price} onChange={(e) => setPrice(e.target.value)} />
              </label>
              <label className="u-field">
                Wholesale price (GH₵)
                <input className="u-input" type="number" min="0" step="0.01" defaultValue="0.00" />
              </label>
            </div>
          </section>
        </div>

        <aside className="u-panel">
          <div className="u-section-title">
            <span className="u-section-icon amber"><ImageIcon size={19} /></span>
            <div>
              <h2>Product image</h2>
              <p>Displayed in POS and catalogue</p>
            </div>
          </div>
          {image.trim() ? (
            <div className="u-prod-image-preview">
              <img src={image.trim()} alt={name || 'Product image'} />
            </div>
          ) : (
            <div className="u-upload-zone">
              <ImageIcon size={32} />
              <strong>No product image</strong>
              <span>Add an image URL below to show it in POS and catalogue</span>
            </div>
          )}
          <label className="u-field" style={{ marginTop: 12 }}>
            Image URL
            <input className="u-input" value={image} onChange={(e) => setImage(e.target.value)} placeholder="https://..." />
          </label>
          <div className="u-toolbar-actions" style={{ marginTop: 10 }}>
            <div className="u-btn u-btn-soft u-btn-sm u-file-trigger">
              <ImageIcon size={14} /> <span>Upload from device</span>
              <input
                type="file"
                accept="image/*"
                aria-label="Upload product image"
                onChange={(e) => {
                  const input = e.currentTarget
                  const file = input.files?.[0]
                  if (!file) return
                  const reader = new FileReader()
                  reader.onload = () => {
                    const img = new Image()
                    img.onload = () => {
                      const scale = Math.min(1, 480 / Math.max(img.width, img.height))
                      const canvas = document.createElement('canvas')
                      canvas.width = Math.max(1, Math.round(img.width * scale))
                      canvas.height = Math.max(1, Math.round(img.height * scale))
                      const ctx = canvas.getContext('2d')
                      if (!ctx) return
                      ctx.fillStyle = '#ffffff'
                      ctx.fillRect(0, 0, canvas.width, canvas.height)
                      ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
                      setImage(canvas.toDataURL('image/jpeg', 0.84))
                    }
                    img.src = String(reader.result)
                  }
                  reader.readAsDataURL(file)
                  input.value = ''
                }}
              />
            </div>
            {image.trim() && (
              <button type="button" className="u-btn u-btn-danger u-btn-sm" onClick={() => setImage('')}>
                Remove
              </button>
            )}
          </div>
        </aside>
      </form>

      {printOpen && product && originalVariant && (
        <Suspense fallback={null}><BarcodePrintDialog
          items={[makeLabelItem(product, originalVariant)]}
          storeName={storeName}
          title="Print product barcode label"
          onClose={() => setPrintOpen(false)}
        /></Suspense>
      )}
    </div>
  )
}
