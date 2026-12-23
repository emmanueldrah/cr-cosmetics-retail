import type { CSSProperties } from 'react'
import { getBarcodeSymbology, normalizeBarcode } from '../utils/barcode'
import {
  LABEL_PRESETS,
  splitPrice,
  type LabelItem,
  type LabelOptions,
  type LabelPage,
} from '../utils/barcodeLabels'
import BarcodeSvg from './BarcodeSvg'

interface PriceTagProps {
  price: number
  inverted?: boolean
  hero?: boolean
}

function FormattedPrice({ price, inverted = false, hero = false }: PriceTagProps) {
  const { whole, frac } = splitPrice(price)
  return (
    <span className={`bl-price${inverted ? ' is-inverted' : ''}${hero ? ' is-hero' : ''}`}>
      <span className="bl-cur">GH₵</span>
      <span className="bl-whole">{whole}</span>
      <span className="bl-frac">.{frac}</span>
    </span>
  )
}

interface BarcodeLabelProps {
  item: LabelItem
  options: LabelOptions
  storeName: string
}

export function BarcodeLabel({ item, options, storeName }: BarcodeLabelProps) {
  const preset = LABEL_PRESETS[options.preset]
  const styleId = options.style ?? preset.defaultStyle
  const code = normalizeBarcode(item.barcode)
  const symbology = getBarcodeSymbology(code)
  const renderable = symbology === 'EAN-13' || symbology === 'Code 128'
  const isSheet = preset.kind === 'sheet'
  const isCompact = Boolean(preset.compact)
  const showVariant = options.showVariant !== false
  const showBrand = Boolean(options.showBrand) && Boolean(item.brand)
  const showBorder = Boolean(options.showBorder)

  const metaParts: string[] = []
  if (showBrand) metaParts.push(item.brand)
  if (showVariant && item.variantName) metaParts.push(item.variantName)
  if (options.showSku && item.sku) metaParts.push(item.sku)
  const metaText = metaParts.join(' · ')

  const labelClass = [
    'barcode-label',
    `barcode-label--${preset.id}`,
    `bl-style--${styleId}`,
    isSheet ? 'is-sheet' : 'is-roll',
    isCompact ? 'is-compact' : '',
    showBorder ? 'has-cut-border' : '',
  ]
    .filter(Boolean)
    .join(' ')

  const renderBarcode = () => (
    <div className="barcode-label-code">
      {renderable ? (
        <BarcodeSvg
          value={code}
          barHeight={preset.barcodeBarHeight}
          fontSize={preset.barcodeFontSize}
          compact={isCompact}
        />
      ) : (
        <span className="barcode-label-invalid">Invalid barcode</span>
      )}
    </div>
  )

  /* ── Style 1: Shelf-edge Talker (inverted header band + hero price block) ── */
  if (styleId === 'shelf-talker' && !isCompact) {
    return (
      <div className={labelClass}>
        {(options.showStoreName || options.showSku) && (
          <div className="bl-shelf-bar">
            <span className="bl-shelf-store">{options.showStoreName ? storeName : item.brand || 'RETAIL'}</span>
            {options.showSku && item.sku ? <span className="bl-shelf-sku">{item.sku}</span> : null}
          </div>
        )}
        <div className="bl-shelf-main">
          <div className="bl-shelf-copy">
            {showBrand ? <span className="bl-brand">{item.brand}</span> : null}
            <strong className="barcode-label-name" title={item.productName}>{item.productName}</strong>
            {showVariant && item.variantName ? (
              <span className="barcode-label-variant">{item.variantName}</span>
            ) : null}
          </div>
          {options.showPrice ? (
            <div className="bl-shelf-price-box">
              <FormattedPrice price={item.price} hero />
            </div>
          ) : null}
        </div>
        <div className="bl-rule" aria-hidden="true" />
        {renderBarcode()}
      </div>
    )
  }

  /* ── Compact horizontal layout for mini stickers (30×20, 35×25, A4 65-up) ── */
  if (isCompact) {
    return (
      <div className={labelClass}>
        {options.showStoreName ? (
          <div className="bl-compact-kicker">
            <span>{storeName}</span>
          </div>
        ) : null}
        <div className="bl-compact-top">
          <div className="bl-compact-copy">
            <strong className="barcode-label-name" title={item.productName}>{item.productName}</strong>
            {metaText ? <span className="barcode-label-variant">{metaText}</span> : null}
          </div>
          {options.showPrice ? (
            <FormattedPrice price={item.price} inverted={styleId === 'price-tag' || styleId === 'shelf-talker'} />
          ) : null}
        </div>
        <div className={`bl-rule${styleId === 'boutique' ? ' is-dotted' : ''}`} aria-hidden="true" />
        {renderBarcode()}
      </div>
    )
  }

  /* ── Style 2: Bold Price Tag (high-contrast inverted pill + crisp info) ── */
  if (styleId === 'price-tag') {
    return (
      <div className={labelClass}>
        <div className="bl-tag-head">
          <div className="bl-tag-copy">
            {options.showStoreName ? <span className="barcode-label-store">{storeName}</span> : null}
            <strong className="barcode-label-name" title={item.productName}>{item.productName}</strong>
            {metaText ? <span className="barcode-label-variant">{metaText}</span> : null}
          </div>
          {options.showPrice ? <FormattedPrice price={item.price} inverted /> : null}
        </div>
        <div className="bl-rule" aria-hidden="true" />
        {renderBarcode()}
      </div>
    )
  }

  /* ── Style 3: Boutique Minimal (airy editorial look for cosmetics & provisions) ── */
  if (styleId === 'boutique') {
    return (
      <div className={labelClass}>
        {options.showStoreName ? (
          <div className="bl-boutique-store">
            <i aria-hidden="true" />
            <span>{storeName}</span>
            <i aria-hidden="true" />
          </div>
        ) : null}
        <strong className="barcode-label-name" title={item.productName}>{item.productName}</strong>
        <div className="bl-boutique-meta">
          <span className="barcode-label-variant">{metaText || '\u00A0'}</span>
          {options.showPrice ? <FormattedPrice price={item.price} /> : null}
        </div>
        {renderBarcode()}
      </div>
    )
  }

  /* ── Style 4: Classic Retail (crisp rule, store eyebrow, split price) ── */
  return (
    <div className={labelClass}>
      {(options.showStoreName || options.showPrice) && (
        <div className="barcode-label-head">
          {options.showStoreName ? <span className="barcode-label-store">{storeName}</span> : <span />}
          {options.showPrice ? <FormattedPrice price={item.price} /> : null}
        </div>
      )}
      <div className="bl-rule" aria-hidden="true" />
      <strong className="barcode-label-name" title={item.productName}>{item.productName}</strong>
      {metaText ? <span className="barcode-label-variant">{metaText}</span> : null}
      {renderBarcode()}
    </div>
  )
}

interface LabelPageViewProps {
  page: LabelPage
  options: LabelOptions
  storeName: string
}

export function LabelPageView({ page, options, storeName }: LabelPageViewProps) {
  const preset = LABEL_PRESETS[options.preset]

  if (page.kind === 'roll') {
    return (
      <div className="barcode-roll-page">
        {page.items.map((item, index) => (
          <BarcodeLabel key={`${item.variantId}-${index}`} item={item} options={options} storeName={storeName} />
        ))}
      </div>
    )
  }

  const totalCells = preset.columns * preset.rows
  const sheetStyle = {
    '--sheet-cols': preset.columns,
    '--sheet-rows': preset.rows,
    '--sheet-label-w': `${preset.widthMm}mm`,
    '--sheet-label-h': `${preset.heightMm}mm`,
    '--sheet-col-gap': `${preset.columnGapMm ?? 2.54}mm`,
    '--sheet-pad-x': `${preset.paddingXMm ?? 7.21}mm`,
    '--sheet-pad-y': `${preset.paddingYMm ?? 12.9}mm`,
  } as CSSProperties

  return (
    <div className="barcode-sheet-page" style={sheetStyle}>
      {Array.from({ length: page.offset }, (_, index) => (
        <div className="barcode-label-placeholder" key={`blank-${index}`} aria-hidden="true" />
      ))}
      {page.items.map((item, index) => (
        <BarcodeLabel key={`${item.variantId}-${index}`} item={item} options={options} storeName={storeName} />
      ))}
      {page.items.length + page.offset < totalCells &&
        Array.from({ length: totalCells - page.items.length - page.offset }, (_, index) => (
          <div className="barcode-label-placeholder is-empty" key={`tail-${index}`} aria-hidden="true" />
        ))}
    </div>
  )
}
