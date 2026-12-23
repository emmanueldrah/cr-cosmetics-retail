import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { CheckCircle2, Info, Printer, ScanBarcode, X } from 'lucide-react'
import {
  buildLabelPages,
  clampLabelCopies,
  clampLabelOffset,
  getLabelsPerSheet,
  getScanReadiness,
  getScanReadinessForXDimension,
  LABEL_PRESET_GROUPS,
  LABEL_PRESETS,
  LABEL_STYLES,
  MAX_LABEL_COPIES,
  type LabelItem,
  type LabelOptions,
  type LabelPresetId,
  type LabelStyleId,
} from '../utils/barcodeLabels'
import { getBarcodeSymbology } from '../utils/barcode'
import { BarcodeLabel, LabelPageView } from './BarcodeLabel'

const PREFS_KEY = 'cr-barcode-label-prefs'

const DEFAULT_OPTIONS: LabelOptions = {
  preset: 'roll-50x25',
  style: 'price-tag',
  copies: 1,
  offset: 0,
  showStoreName: true,
  showPrice: true,
  showSku: false,
  showVariant: true,
  showBrand: false,
  showBorder: false,
}

const COPY_QUICK_PICKS = [1, 5, 10, 20, 50]

function loadLabelPreferences(): LabelOptions {
  try {
    const raw = localStorage.getItem(PREFS_KEY)
    if (!raw) return DEFAULT_OPTIONS
    const parsed = JSON.parse(raw) as Partial<LabelOptions>
    const preset = parsed.preset && parsed.preset in LABEL_PRESETS ? parsed.preset : DEFAULT_OPTIONS.preset
    const validStyles = new Set<LabelStyleId>(LABEL_STYLES.map((s) => s.id))
    const style = parsed.style && validStyles.has(parsed.style) ? parsed.style : LABEL_PRESETS[preset].defaultStyle
    return {
      preset,
      style,
      copies: clampLabelCopies(Number(parsed.copies) || 1),
      offset: clampLabelOffset(Number(parsed.offset) || 0, preset),
      showStoreName: typeof parsed.showStoreName === 'boolean' ? parsed.showStoreName : true,
      showPrice: typeof parsed.showPrice === 'boolean' ? parsed.showPrice : true,
      showSku: typeof parsed.showSku === 'boolean' ? parsed.showSku : false,
      showVariant: typeof parsed.showVariant === 'boolean' ? parsed.showVariant : true,
      showBrand: typeof parsed.showBrand === 'boolean' ? parsed.showBrand : false,
      showBorder: typeof parsed.showBorder === 'boolean' ? parsed.showBorder : false,
    }
  } catch {
    return DEFAULT_OPTIONS
  }
}

function saveLabelPreferences(options: LabelOptions) {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(options))
  } catch {
    // Preference persistence is optional; printing still works without it.
  }
}

const MM_TO_PX = 96 / 25.4

interface BarcodePrintDialogProps {
  items: LabelItem[]
  storeName: string
  onClose: () => void
  title?: string
}

export default function BarcodePrintDialog({ items, storeName, onClose, title }: BarcodePrintDialogProps) {
  const [options, setOptions] = useState<LabelOptions>(loadLabelPreferences)
  const [previewMode, setPreviewMode] = useState<'closeup' | 'page'>('closeup')
  const preset = LABEL_PRESETS[options.preset]
  const activeStyle = options.style ?? preset.defaultStyle
  const isSheet = preset.kind === 'sheet'
  const labelsPerSheet = getLabelsPerSheet(options.preset)
  const measuredProbeRef = useRef<HTMLDivElement>(null)
  const [measuredXDimMm, setMeasuredXDimMm] = useState<number | null>(null)

  const symbologyState = useMemo(() => {
    let ean13 = 0
    let code128 = 0
    for (const item of items) {
      const symbology = getBarcodeSymbology(item.barcode)
      if (symbology === 'EAN-13') ean13 += 1
      else if (symbology === 'Code 128') code128 += 1
    }
    if (code128 === 0) return 'ean13'
    return ean13 === 0 ? 'code128' : 'mixed'
  }, [items])

  // Measure the actual rendered EAN-13 module width for the active template,
  // layout variables and style. `meet` scaling can make the barcode
  // height-constrained, so width-only estimates can be slightly optimistic.
  useLayoutEffect(() => {
    if (symbologyState !== 'ean13' || !measuredProbeRef.current) {
      setMeasuredXDimMm(null)
      return
    }
    const svg = measuredProbeRef.current.querySelector<SVGSVGElement>('svg.barcode-svg')
    const viewBox = svg?.viewBox.baseVal
    if (!svg || !viewBox || viewBox.width !== 113) {
      setMeasuredXDimMm(null)
      return
    }
    const rect = svg.getBoundingClientRect()
    const scale = Math.min(rect.width / viewBox.width, rect.height / viewBox.height)
    setMeasuredXDimMm(Number.isFinite(scale) && scale > 0 ? scale * (25.4 / 96) : null)
  }, [symbologyState, options, items])

  const scanInfo = useMemo(() => {
    if (symbologyState === 'ean13' && measuredXDimMm) {
      return getScanReadinessForXDimension(measuredXDimMm)
    }
    return getScanReadiness(options.preset)
  }, [symbologyState, measuredXDimMm, options.preset])

  useEffect(() => {
    document.body.classList.add('barcode-print-open')
    return () => document.body.classList.remove('barcode-print-open')
  }, [])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  const updateOptions = (patch: Partial<LabelOptions>) => {
    setOptions((previous) => {
      const nextPreset = patch.preset ?? previous.preset
      const rawOffset = patch.offset ?? previous.offset
      const next: LabelOptions = {
        ...previous,
        ...patch,
        preset: nextPreset,
        offset: clampLabelOffset(rawOffset, nextPreset),
      }
      saveLabelPreferences(next)
      return next
    })
  }

  const pages = useMemo(() => buildLabelPages(items, options), [items, options])
  const totalLabels = pages.reduce((sum, page) => sum + page.items.length, 0)
  const previewPages = pages.slice(0, 2)
  const pageWidthMm = preset.kind === 'sheet' ? 210 : preset.widthMm
  const pageHeightMm = preset.kind === 'sheet' ? 297 : preset.heightMm
  const scale = preset.previewScale
  const sampleItem = items[0]

  // Close-up zoom scale sized nicely inside the inspection frame (~340–420px wide)
  const closeupScale = Math.min(3.4, Math.max(1.5, 360 / (preset.widthMm * MM_TO_PX)))

  const printLabels = () => {
    if (!pages.length) return
    window.print()
  }

  return (
    <div
      className="u-modal-backdrop barcode-print-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div
        className="u-modal barcode-print-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="barcode-print-title"
      >
        <header className="u-modal-head">
          <div>
            <span className="u-eyebrow">Barcode label studio · Cosmetics & provisions</span>
            <h2 id="barcode-print-title">{title || 'Print barcode labels'}</h2>
            <p className="barcode-print-subtitle">
              {items.length} variant{items.length === 1 ? '' : 's'} · {totalLabels} label
              {totalLabels === 1 ? '' : 's'} · {pages.length} page{pages.length === 1 ? '' : 's'}
            </p>
          </div>
          <button type="button" className="u-icon-circle" onClick={onClose} aria-label="Close print labels">
            <X size={18} />
          </button>
        </header>

        <div className="barcode-print-layout">
          <aside className="barcode-print-settings" aria-label="Label settings">
            <div className="u-field">
              Label design style
              <div className="barcode-style-grid" role="radiogroup" aria-label="Label design style">
                {LABEL_STYLES.map((styleMeta) => (
                  <button
                    key={styleMeta.id}
                    type="button"
                    role="radio"
                    aria-checked={activeStyle === styleMeta.id}
                    className={`barcode-style-card${activeStyle === styleMeta.id ? ' active' : ''}`}
                    onClick={() => updateOptions({ style: styleMeta.id })}
                  >
                    <strong>{styleMeta.name}</strong>
                    <small>{styleMeta.tagline}</small>
                  </button>
                ))}
              </div>
            </div>

            <label className="u-field">
              Label size & template
              <select
                value={options.preset}
                onChange={(event) => {
                  const nextPreset = event.target.value as LabelPresetId
                  updateOptions({ preset: nextPreset })
                }}
              >
                {LABEL_PRESET_GROUPS.map((group) => (
                  <optgroup key={group.group} label={group.label}>
                    {group.ids.map((presetId) => (
                      <option key={presetId} value={presetId}>
                        {LABEL_PRESETS[presetId].name}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
              <span className="barcode-best-for">
                <b>Best for:</b> {preset.bestFor}
              </span>
            </label>

            <div className="barcode-print-grid">
              <label className="u-field">
                Copies / item
                <input
                  className="u-input"
                  type="number"
                  min={1}
                  max={MAX_LABEL_COPIES}
                  value={options.copies}
                  onChange={(event) => updateOptions({ copies: clampLabelCopies(Number(event.target.value)) })}
                />
              </label>
              {isSheet ? (
                <label className="u-field">
                  Start at slot
                  <input
                    className="u-input"
                    type="number"
                    min={1}
                    max={labelsPerSheet}
                    value={options.offset + 1}
                    onChange={(event) =>
                      updateOptions({ offset: clampLabelOffset((Number(event.target.value) || 1) - 1, options.preset) })
                    }
                  />
                </label>
              ) : null}
            </div>

            <div className="barcode-copy-chips" role="group" aria-label="Quick copy count">
              {COPY_QUICK_PICKS.map((count) => (
                <button
                  key={count}
                  type="button"
                  className={`barcode-copy-chip${options.copies === count ? ' active' : ''}`}
                  onClick={() => updateOptions({ copies: count })}
                >
                  {count}×
                </button>
              ))}
            </div>

            <fieldset className="barcode-options-group">
              <legend>Printed details</legend>
              <div className="barcode-checks-grid">
                <label className="barcode-check">
                  <input
                    type="checkbox"
                    checked={options.showStoreName}
                    onChange={(event) => updateOptions({ showStoreName: event.target.checked })}
                  />
                  <span>Store name</span>
                </label>
                <label className="barcode-check">
                  <input
                    type="checkbox"
                    checked={options.showPrice}
                    onChange={(event) => updateOptions({ showPrice: event.target.checked })}
                  />
                  <span>Retail price</span>
                </label>
                <label className="barcode-check">
                  <input
                    type="checkbox"
                    checked={Boolean(options.showBrand)}
                    onChange={(event) => updateOptions({ showBrand: event.target.checked })}
                  />
                  <span>Brand</span>
                </label>
                <label className="barcode-check">
                  <input
                    type="checkbox"
                    checked={options.showVariant !== false}
                    onChange={(event) => updateOptions({ showVariant: event.target.checked })}
                  />
                  <span>Size / pack</span>
                </label>
                <label className="barcode-check">
                  <input
                    type="checkbox"
                    checked={options.showSku}
                    onChange={(event) => updateOptions({ showSku: event.target.checked })}
                  />
                  <span>SKU code</span>
                </label>
                <label className="barcode-check">
                  <input
                    type="checkbox"
                    checked={Boolean(options.showBorder)}
                    onChange={(event) => updateOptions({ showBorder: event.target.checked })}
                  />
                  <span>Cut border</span>
                </label>
              </div>
            </fieldset>
          </aside>

          <section className="barcode-preview-pane" aria-label="Label preview">
            <div className="barcode-preview-head">
              <div className="barcode-preview-tabs" role="tablist" aria-label="Preview mode">
                <button
                  type="button"
                  role="tab"
                  aria-selected={previewMode === 'closeup'}
                  className={previewMode === 'closeup' ? 'active' : ''}
                  onClick={() => setPreviewMode('closeup')}
                >
                  Close-up
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={previewMode === 'page'}
                  className={previewMode === 'page' ? 'active' : ''}
                  onClick={() => setPreviewMode('page')}
                >
                  {isSheet ? 'A4 sheet' : 'Roll output'}
                </button>
              </div>
              {symbologyState === 'ean13' ? (
                <span
                  className={`barcode-scan-pill tier-${scanInfo.tier}`}
                  title="EAN-13 X-dimension for this template and style. Bars use a compact, height-truncated retail profile — test-scan one label with your POS scanner."
                >
                  {scanInfo.tier === 'compact' ? <ScanBarcode size={12} /> : <CheckCircle2 size={12} />}
                  {scanInfo.xDimensionMm.toFixed(3)} mm · {scanInfo.magnificationPct}% · {scanInfo.label}
                </span>
              ) : (
                <span
                  className="barcode-scan-pill tier-good"
                  title="Code 128 module width depends on code length. Test-scan one label with your POS scanner."
                >
                  <ScanBarcode size={12} />
                  {symbologyState === 'mixed' ? 'Mixed EAN-13 / Code 128 · test-scan' : 'Code 128 · test-scan'}
                </span>
              )}
            </div>

            <div className="barcode-preview-scroll">
              {!sampleItem ? (
                <div className="u-empty">
                  <h3>No barcoded variants selected</h3>
                  <p>Generate or select variants with barcodes before printing labels.</p>
                </div>
              ) : previewMode === 'closeup' ? (
                <div className="barcode-closeup-wrap">
                  <div className="barcode-closeup-ruler">
                    <span>{preset.widthMm} mm wide × {preset.heightMm} mm tall</span>
                    <span>100% pure black · zero thermal dithering</span>
                  </div>
                  <div
                    className="barcode-preview-stage is-closeup"
                    style={{
                      width: `${preset.widthMm * MM_TO_PX * closeupScale}px`,
                      height: `${preset.heightMm * MM_TO_PX * closeupScale}px`,
                    }}
                  >
                    <div
                      className="barcode-preview-page"
                      style={{
                        width: `${preset.widthMm}mm`,
                        height: `${preset.heightMm}mm`,
                        transform: `scale(${closeupScale})`,
                      }}
                    >
                      <BarcodeLabel item={sampleItem} options={options} storeName={storeName} />
                    </div>
                  </div>
                  <span className="barcode-preview-caption">
                    Enlarged {closeupScale.toFixed(1)}× for inspection · prints at exact {preset.widthMm} × {preset.heightMm} mm
                    {items.length > 1 ? ` · showing 1 of ${items.length} selected variants` : ''}
                  </span>
                </div>
              ) : (
                previewPages.map((page, index) => (
                  <div className="barcode-preview-item" key={`preview-${index}`}>
                    <div
                      className="barcode-preview-stage"
                      style={{
                        width: `${pageWidthMm * MM_TO_PX * scale}px`,
                        height: `${pageHeightMm * MM_TO_PX * scale}px`,
                      }}
                    >
                      <div
                        className="barcode-preview-page"
                        style={{
                          width: `${pageWidthMm}mm`,
                          height: `${pageHeightMm}mm`,
                          transform: `scale(${scale})`,
                        }}
                      >
                        <LabelPageView page={page} options={options} storeName={storeName} />
                      </div>
                    </div>
                    <span className="barcode-preview-caption">
                      Page {index + 1}
                      {pages.length > previewPages.length && index === previewPages.length - 1
                        ? ` · ${pages.length - previewPages.length} more page${pages.length - previewPages.length === 1 ? '' : 's'} will print`
                        : ''}
                    </span>
                  </div>
                ))
              )}
            </div>

            <div className="barcode-print-tip">
              <Info size={14} />
              <div>
                <strong>{preset.compact ? 'Small-item print tip' : 'Print dialog settings'}</strong>
                <span>
                  {preset.scannabilityNote ? `${preset.scannabilityNote} ` : ''}
                  Set scale to <b>100% / Actual size</b>, margins <b>None</b>, and enable <b>Background graphics</b> so
                  inverted price pills and header bars print solid black. Bars use a compact, height-truncated retail
                  profile — test-scan one label with your POS scanner before a full run.
                </span>
              </div>
            </div>
          </section>
        </div>

        <footer className="u-modal-actions barcode-print-actions">
          <span className="barcode-print-summary">
            {totalLabels} label{totalLabels === 1 ? '' : 's'} ready · {preset.widthMm} × {preset.heightMm} mm ·{' '}
            {LABEL_STYLES.find((s) => s.id === activeStyle)?.name}
          </span>
          <button type="button" className="u-btn u-btn-soft" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="u-btn u-btn-primary" onClick={printLabels} disabled={!pages.length}>
            <Printer size={15} /> Print labels
          </button>
        </footer>
      </div>

      {symbologyState === 'ean13' && sampleItem ? (
        <div className="barcode-measure-probe" ref={measuredProbeRef} aria-hidden="true">
          <BarcodeLabel item={sampleItem} options={options} storeName={storeName} />
        </div>
      ) : null}

      {createPortal(
        <div className="barcode-print-portal" aria-hidden="true">
          <style>{`@page { size: ${preset.pageCssSize}; margin: 0; }`}</style>
          {pages.map((page, index) => (
            <LabelPageView key={`print-${index}`} page={page} options={options} storeName={storeName} />
          ))}
        </div>,
        document.body,
      )}
    </div>
  )
}
