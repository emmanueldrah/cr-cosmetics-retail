import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  ArrowUpRight,
  Barcode,
  CheckCircle2,
  Info,
  Layers,
  Package,
  Printer,
  ScanBarcode,
  Search,
  Sparkles,
  TriangleAlert,
  X,
} from 'lucide-react'
import ProductThumb from '../components/ProductThumb'
import BarcodeSvg from '../components/BarcodeSvg'
import { makeLabelItem, type LabelItem } from '../utils/barcodeLabels'
import { loadState, updateState } from '../services/storage'
import type { Product, ProductVariant } from '../types/domain'
import {
  allocateInternalEan13,
  generateMissingBarcodes,
  getBarcodeSymbology,
  INTERNAL_EAN13_PREFIX,
  isScannableBarcode,
  normalizeBarcode,
} from '../utils/barcode'

const PAGE_SIZE = 20
const BarcodePrintDialog = lazy(() => import('../components/BarcodePrintDialog'))

type FilterId = 'all' | 'missing' | 'ready' | 'issues'

interface VariantRow {
  product: Product
  variant: ProductVariant
}

interface StatusBadge {
  label: string
  tone: 'green' | 'sky' | 'amber' | 'rose'
}

function statusFor(barcode: string): StatusBadge {
  const symbology = getBarcodeSymbology(barcode)
  if (symbology === 'EAN-13') return { label: 'EAN-13', tone: 'green' }
  if (symbology === 'Code 128') return { label: 'Code 128', tone: 'sky' }
  if (symbology === 'Empty') return { label: 'No barcode', tone: 'amber' }
  if (symbology === 'Invalid EAN-13') return { label: 'Check digit error', tone: 'rose' }
  return { label: 'Invalid code', tone: 'rose' }
}

export default function BarcodeStudioPage() {
  const navigate = useNavigate()
  const [state, setState] = useState(loadState)
  const [statusFilter, setStatusFilter] = useState<FilterId>('all')
  const [category, setCategory] = useState('All')
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(1)
  const [selected, setSelected] = useState<Set<string>>(() => new Set())
  const [printItems, setPrintItems] = useState<LabelItem[] | null>(null)
  const [confirmGenerate, setConfirmGenerate] = useState<{ ids: string[]; scope: 'missing' | 'selected' } | null>(null)
  const [notice, setNotice] = useState<{ tone: 'success' | 'warn'; text: string } | null>(null)
  const headerCheckRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const onStateChange = () => setState(loadState())
    window.addEventListener('cr-state-change', onStateChange)
    return () => window.removeEventListener('cr-state-change', onStateChange)
  }, [])

  const allRows = useMemo<VariantRow[]>(
    () => state.products.flatMap((product) => product.variants.map((variant) => ({ product, variant }))),
    [state.products],
  )

  const categories = useMemo(
    () => ['All', ...Array.from(new Set(state.products.map((product) => product.category)))],
    [state.products],
  )

  const counts = useMemo(() => {
    let missing = 0
    let ready = 0
    let issues = 0
    let internal = 0
    for (const { variant } of allRows) {
      const code = normalizeBarcode(variant.barcode)
      if (!code) {
        missing += 1
        continue
      }
      const symbology = getBarcodeSymbology(code)
      if (isScannableBarcode(code)) ready += 1
      else issues += 1
      if (symbology === 'EAN-13' && code.startsWith(INTERNAL_EAN13_PREFIX)) internal += 1
    }
    return { total: allRows.length, missing, ready, issues, internal }
  }, [allRows])

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase()
    return allRows.filter(({ product, variant }) => {
      if (category !== 'All' && product.category !== category) return false
      const code = normalizeBarcode(variant.barcode)
      if (statusFilter === 'missing' && code) return false
      if (statusFilter === 'ready' && !isScannableBarcode(code)) return false
      if (statusFilter === 'issues' && (!code || isScannableBarcode(code))) return false
      if (
        needle &&
        !`${product.name} ${product.brand} ${product.category} ${variant.name} ${variant.sku} ${code}`
          .toLowerCase()
          .includes(needle)
      ) {
        return false
      }
      return true
    })
  }, [allRows, category, query, statusFilter])

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE))
  const currentPage = Math.min(page, totalPages)
  const pageItems = filtered.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE)
  const startIdx = filtered.length ? (currentPage - 1) * PAGE_SIZE + 1 : 0
  const endIdx = Math.min(currentPage * PAGE_SIZE, filtered.length)

  const selectedRows = useMemo(() => allRows.filter(({ variant }) => selected.has(variant.id)), [allRows, selected])
  const selectedPrintable = selectedRows.filter(({ variant }) => isScannableBarcode(variant.barcode))
  const selectedMissingIds = selectedRows
    .filter(({ variant }) => !normalizeBarcode(variant.barcode))
    .map(({ variant }) => variant.id)
  const selectedIssueRows = selectedRows.filter(
    ({ variant }) => normalizeBarcode(variant.barcode) && !isScannableBarcode(variant.barcode),
  )

  const allFilteredSelected = filtered.length > 0 && filtered.every(({ variant }) => selected.has(variant.id))
  const someFilteredSelected = !allFilteredSelected && filtered.some(({ variant }) => selected.has(variant.id))

  useEffect(() => {
    if (headerCheckRef.current) headerCheckRef.current.indeterminate = someFilteredSelected
  }, [someFilteredSelected])

  const toggleSelected = (variantId: string) => {
    setSelected((previous) => {
      const next = new Set(previous)
      if (next.has(variantId)) next.delete(variantId)
      else next.add(variantId)
      return next
    })
  }

  const toggleAllFiltered = () => {
    setSelected((previous) => {
      const next = new Set(previous)
      if (allFilteredSelected) {
        for (const { variant } of filtered) next.delete(variant.id)
      } else {
        for (const { variant } of filtered) next.add(variant.id)
      }
      return next
    })
  }

  const clearSelection = () => setSelected(new Set())

  const generateForIds = (ids: string[], scope: 'missing' | 'selected' | 'single') => {
    const targets = new Set(ids)
    if (!targets.size) return
    let generatedCount = 0
    updateState((current) => {
      const result = generateMissingBarcodes(current.products, targets)
      generatedCount = result.generated.length
      return result.generated.length ? { ...current, products: result.products } : current
    })
    setState(loadState())
    setConfirmGenerate(null)
    if (!generatedCount) {
      setNotice({ tone: 'warn', text: 'No blank barcodes matched those variants. Existing barcodes were left unchanged.' })
      return
    }
    const scopeNote =
      scope === 'selected' ? ' for the selected variants' : scope === 'missing' ? ' across the catalogue' : ''
    setNotice({
      tone: 'success',
      text: `${generatedCount} internal EAN-13 barcode${generatedCount === 1 ? '' : 's'} generated and saved${scopeNote}. Existing supplier barcodes were not changed.`,
    })
  }

  const replaceInvalidBarcode = (row: VariantRow) => {
    let replacement = ''
    updateState((current) => {
      replacement = allocateInternalEan13(current.products, row.variant.id)
      return {
        ...current,
        products: current.products.map((product) =>
          product.id !== row.product.id
            ? product
            : {
                ...product,
                variants: product.variants.map((variant) =>
                  variant.id === row.variant.id ? { ...variant, barcode: replacement } : variant,
                ),
              },
        ),
      }
    })
    setState(loadState())
    setNotice({
      tone: 'success',
      text: `Barcode ${replacement} generated for ${row.product.name}. The invalid code was replaced with a valid internal EAN-13.`,
    })
  }

  const tabs: Array<{ id: FilterId; label: string; count: number }> = [
    { id: 'all', label: 'All variants', count: counts.total },
    { id: 'missing', label: 'Missing barcode', count: counts.missing },
    { id: 'ready', label: 'Ready to print', count: counts.ready },
    ...(counts.issues ? [{ id: 'issues' as const, label: 'Needs fixing', count: counts.issues }] : []),
  ]

  const openPrintForSelected = () => {
    if (!selectedPrintable.length) return
    setPrintItems(selectedPrintable.map(({ product, variant }) => makeLabelItem(product, variant)))
  }

  const confirmCopy =
    confirmGenerate?.scope === 'selected'
      ? `Assign new EAN-13 barcodes to the ${confirmGenerate.ids.length} selected variant${
          confirmGenerate.ids.length === 1 ? '' : 's'
        } that have no barcode.`
      : `Assign new EAN-13 barcodes to all ${confirmGenerate?.ids.length ?? 0} variant${
          confirmGenerate?.ids.length === 1 ? '' : 's'
        } in the catalogue that currently have no barcode.`

  return (
    <div className="u-page">
      <section className="u-hero">
        <div className="u-hero-body">
          <span className="u-eyebrow"><Sparkles size={12} /> Catalogue · Barcodes & labels</span>
          <h2>Barcode studio</h2>
          <p>Generate valid internal EAN-13 barcodes, verify every code, and print accurately sized product labels.</p>
        </div>
        <div className="u-hero-actions">
          <button
            type="button"
            className="u-btn u-btn-primary"
            disabled={counts.missing === 0}
            onClick={() => {
              const ids = allRows
                .filter(({ variant }) => !normalizeBarcode(variant.barcode))
                .map(({ variant }) => variant.id)
              setConfirmGenerate({ ids, scope: 'missing' })
            }}
          >
            <Barcode size={15} /> Generate missing ({counts.missing})
          </button>
          <button
            type="button"
            className="u-btn u-btn-berry"
            disabled={selectedPrintable.length === 0}
            onClick={openPrintForSelected}
          >
            <Printer size={15} /> Print labels{selectedPrintable.length ? ` (${selectedPrintable.length})` : ''}
          </button>
          <button type="button" className="u-btn u-btn-glass" onClick={() => navigate('/app/products')}>
            Catalogue <ArrowUpRight size={14} />
          </button>
        </div>
      </section>

      <section className="u-metrics" aria-label="Barcode summary">
        <article className="u-metric tone-lilac">
          <span className="u-metric-icon"><Layers size={19} /></span>
          <small>Total variants</small>
          <strong>{counts.total}</strong>
          <span className="u-metric-foot neutral">Across {state.products.length} products</span>
        </article>
        <article className="u-metric tone-sage">
          <span className="u-metric-icon"><ScanBarcode size={19} /></span>
          <small>Scannable barcodes</small>
          <strong>{counts.ready}</strong>
          <span className="u-metric-foot neutral">Valid EAN-13 or Code 128</span>
        </article>
        <article className="u-metric tone-amber">
          <span className="u-metric-icon"><TriangleAlert size={19} /></span>
          <small>Missing barcodes</small>
          <strong>{counts.missing}</strong>
          <span className={`u-metric-foot ${counts.missing ? 'warn' : 'neutral'}`}>
            {counts.missing ? 'Ready to generate' : 'Every variant has a barcode'}
          </span>
        </article>
        <article className="u-metric tone-sky">
          <span className="u-metric-icon"><Barcode size={19} /></span>
          <small>Internal EAN-13</small>
          <strong>{counts.internal}</strong>
          <span className="u-metric-foot neutral">Prefix {INTERNAL_EAN13_PREFIX} · in-store use</span>
        </article>
      </section>

      <div className="barcode-info-banner">
        <Info size={17} />
        <p>
          Generated codes use the <strong>GS1 restricted-circulation range (prefix {INTERNAL_EAN13_PREFIX})</strong>, the
          same prefix already present in your live catalogue. Every generated code has a verified EAN-13 check digit and
          is unique across all variants. Existing supplier barcodes are never overwritten.
        </p>
      </div>

      {counts.issues > 0 && (
        <div className="u-alert rose" role="alert">
          <TriangleAlert size={16} /> {counts.issues} existing barcode{counts.issues === 1 ? '' : 's'} failed validation
          and need fixing before printing.
        </div>
      )}

      {notice && (
        <div className={`u-alert ${notice.tone}`} role="status">
          {notice.tone === 'success' ? <CheckCircle2 size={16} /> : <TriangleAlert size={16} />}
          <span>{notice.text}</span>
          <button type="button" className="barcode-alert-close" onClick={() => setNotice(null)} aria-label="Dismiss message">
            <X size={14} />
          </button>
        </div>
      )}

      <div className="u-toolbar">
        <div className="u-subtabs" role="tablist" aria-label="Filter variants by barcode status">
          {tabs.map((tab) => (
            <button
              type="button"
              key={tab.id}
              className={`u-subtab ${statusFilter === tab.id ? 'active' : ''}`}
              onClick={() => {
                setStatusFilter(tab.id)
                setPage(1)
              }}
            >
              {tab.label} <span className="barcode-tab-count">{tab.count}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="u-filter-bar">
        <label className="u-filter-search">
          <Search size={16} />
          <input
            value={query}
            onChange={(event) => {
              setQuery(event.target.value)
              setPage(1)
            }}
            placeholder="Search product, variant, SKU, or barcode..."
            aria-label="Search variants"
          />
        </label>
        <select
          className="u-select"
          value={category}
          onChange={(event) => {
            setCategory(event.target.value)
            setPage(1)
          }}
          aria-label="Category"
        >
          {categories.map((cat) => (
            <option key={cat}>{cat}</option>
          ))}
        </select>
      </div>

      <div className="barcode-selection-bar">
        <div className="barcode-selection-copy">
          <strong>{selected.size ? `${selected.size} selected` : 'No variants selected'}</strong>
          <span>
            {selected.size
              ? `${selectedPrintable.length} ready to print${
                  selectedMissingIds.length
                    ? ` · ${selectedMissingIds.length} without barcode`
                    : ''
                }${selectedIssueRows.length ? ` · ${selectedIssueRows.length} with invalid check digit` : ''}`
              : 'Tick variants to print their labels, or select all filtered results.'}
          </span>
        </div>
        <div className="u-toolbar-actions">
          {selectedMissingIds.length > 0 && (
            <button
              type="button"
              className="u-btn u-btn-soft u-btn-sm"
              onClick={() => setConfirmGenerate({ ids: selectedMissingIds, scope: 'selected' })}
            >
              <Barcode size={14} /> Generate selected ({selectedMissingIds.length})
            </button>
          )}
          <button type="button" className="u-btn u-btn-soft u-btn-sm" onClick={toggleAllFiltered} disabled={!filtered.length}>
            {allFilteredSelected ? 'Unselect filtered' : `Select all filtered (${filtered.length})`}
          </button>
          {selected.size > 0 && (
            <button type="button" className="u-btn u-btn-soft u-btn-sm" onClick={clearSelection}>
              Clear
            </button>
          )}
        </div>
      </div>

      <section className="u-table-card">
        <div className="u-table-wrap">
          <table className="u-table barcode-table">
            <thead>
              <tr>
                <th className="barcode-check-col">
                  <input
                    ref={headerCheckRef}
                    type="checkbox"
                    className="u-checkbox"
                    checked={allFilteredSelected}
                    onChange={toggleAllFiltered}
                    aria-label="Select all filtered variants"
                  />
                </th>
                <th>Product</th>
                <th>Variant / SKU</th>
                <th>Barcode</th>
                <th>Format</th>
                <th className="u-money">Retail price</th>
                <th aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {pageItems.length === 0 ? (
                <tr>
                  <td colSpan={7}>
                    <div className="u-empty">
                      <span className="u-empty-icon"><Barcode size={24} /></span>
                      <h3>No variants match these filters</h3>
                      <p>
                        {statusFilter === 'missing' && counts.missing === 0
                          ? 'Every product variant now has a barcode. Switch to "Ready to print" to select labels.'
                          : 'Try a different keyword, category, or barcode status tab.'}
                      </p>
                    </div>
                  </td>
                </tr>
              ) : (
                pageItems.map((row, index) => {
                  const { product, variant } = row
                  const code = normalizeBarcode(variant.barcode)
                  const badge = statusFor(code)
                  const scannable = badge.tone === 'green' || badge.tone === 'sky'
                  return (
                    <tr key={variant.id} className={selected.has(variant.id) ? 'is-selected' : ''}>
                      <td className="barcode-check-col">
                        <input
                          type="checkbox"
                          className="u-checkbox"
                          checked={selected.has(variant.id)}
                          onChange={() => toggleSelected(variant.id)}
                          aria-label={`Select ${product.name} ${variant.name}`}
                        />
                      </td>
                      <td>
                        <div className="u-cell-main">
                          <ProductThumb
                            src={product.image}
                            alt={product.name}
                            fallback={product.brand.slice(0, 2).toUpperCase()}
                            tone={index % 5}
                          />
                          <div>
                            <strong>{product.name}</strong>
                            <small>{product.brand} · {product.category}</small>
                          </div>
                        </div>
                      </td>
                      <td>
                        <strong className="barcode-variant-name">{variant.name || 'Standard'}</strong>
                        <small className="barcode-sub">{variant.sku || 'No SKU'}</small>
                      </td>
                      <td>
                        {code ? (
                          <div className="barcode-cell-preview">
                            <BarcodeSvg value={code} className="barcode-table-svg" barHeight={28} fontSize={9} compact />
                            <code className="barcode-code">{code}</code>
                          </div>
                        ) : (
                          <span className="barcode-unassigned">Not assigned</span>
                        )}
                      </td>
                      <td><span className={`u-badge ${badge.tone}`}>{badge.label}</span></td>
                      <td className="u-money">GH₵ {variant.retailPrice.toFixed(2)}</td>
                      <td>
                        <div className="barcode-row-actions">
                          {scannable ? (
                            <button
                              type="button"
                              className="u-btn u-btn-soft u-btn-sm"
                              onClick={() => setPrintItems([makeLabelItem(product, variant)])}
                            >
                              <Printer size={14} /> Print
                            </button>
                          ) : code ? (
                            <button
                              type="button"
                              className="u-btn u-btn-soft u-btn-sm"
                              onClick={() => replaceInvalidBarcode(row)}
                              title="Replace invalid barcode with a valid internal EAN-13 code"
                            >
                              <Barcode size={14} /> Fix barcode
                            </button>
                          ) : (
                            <button
                              type="button"
                              className="u-btn u-btn-soft u-btn-sm"
                              onClick={() => generateForIds([variant.id], 'single')}
                            >
                              <Barcode size={14} /> Generate
                            </button>
                          )}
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
          <span>Showing {startIdx}–{endIdx} of {filtered.length} variants</span>
          <div className="u-pager">
            <button type="button" disabled={currentPage <= 1} onClick={() => setPage((value) => value - 1)}>Previous</button>
            <button type="button" className="active">{currentPage} / {totalPages}</button>
            <button type="button" disabled={currentPage >= totalPages} onClick={() => setPage((value) => value + 1)}>Next</button>
          </div>
        </div>
      </section>

      <section className="u-panel barcode-studio-note">
        <div className="u-section-title" style={{ marginBottom: 10, paddingBottom: 10 }}>
          <span className="u-section-icon lilac"><Package size={19} /></span>
          <div>
            <h2>How barcode generation works</h2>
            <p>Safe defaults that keep your live catalogue intact</p>
          </div>
        </div>
        <ul className="barcode-note-list">
          <li>Only variants with a <strong>blank barcode</strong> are filled. Existing 13-digit supplier codes stay exactly as they are.</li>
          <li>New codes are allocated sequentially from the internal prefix {INTERNAL_EAN13_PREFIX} range, checked for duplicates, and stored on the variant so POS scanning finds them immediately.</li>
          <li>Use <strong>Barcode studio</strong> for bulk runs, or open any product and use <strong>Generate</strong> beside its barcode field.</li>
          <li>Label printing supports 35 × 25, 40 × 30, 50 × 25 and 60 × 40 mm thermal rolls plus 65-up, 40-up and 24-up A4 sheets, with optional label offsets for part-used sheets. A 30 × 20 mm mini roll is also available for test-scanning; its X-dimension is below the GS1 80% minimum.</li>
        </ul>
      </section>

      {printItems && (
        <Suspense fallback={null}><BarcodePrintDialog
          items={printItems}
          storeName={state.store.name}
          onClose={() => setPrintItems(null)}
        /></Suspense>
      )}

      {confirmGenerate && (
        <div
          className="u-modal-backdrop"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setConfirmGenerate(null)
          }}
        >
          <div className="u-modal" role="dialog" aria-modal="true" aria-labelledby="confirm-barcode-title">
            <header className="u-modal-head">
              <div>
                <span className="u-eyebrow">Generate barcodes</span>
                <h2 id="confirm-barcode-title">Confirm internal EAN-13 generation</h2>
              </div>
              <button type="button" className="u-icon-circle" onClick={() => setConfirmGenerate(null)} aria-label="Close">
                <X size={17} />
              </button>
            </header>
            <div className={`u-alert ${confirmGenerate.scope === 'selected' ? 'success' : 'warn'}`}>
              <Barcode size={16} />
              <span>{confirmCopy}</span>
            </div>
            <ul className="barcode-note-list">
              <li>Prefix <strong>{INTERNAL_EAN13_PREFIX}</strong> (GS1 restricted-circulation range for internal use).</li>
              <li>A valid <strong>EAN-13 check digit</strong> is calculated for every code.</li>
              <li>Each code is checked against all existing barcodes before it is saved.</li>
              <li>Existing supplier barcodes are not changed.</li>
            </ul>
            <div className="u-modal-actions">
              <button type="button" className="u-btn u-btn-soft" onClick={() => setConfirmGenerate(null)}>
                Cancel
              </button>
              <button
                type="button"
                className="u-btn u-btn-primary"
                onClick={() =>
                  generateForIds(
                    confirmGenerate.ids,
                    confirmGenerate.scope === 'selected' ? 'selected' : 'missing',
                  )
                }
              >
                <Barcode size={15} /> Generate {confirmGenerate.ids.length} barcode{confirmGenerate.ids.length === 1 ? '' : 's'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
