import type { Product, ProductVariant } from '../types/domain'
import { normalizeBarcode } from './barcode'

export type LabelPresetId =
  | 'roll-30x20'
  | 'roll-35x25'
  | 'roll-40x30'
  | 'roll-50x25'
  | 'roll-60x40'
  | 'sheet-a4-65'
  | 'sheet-a4-40'
  | 'sheet-a4-24'

export type LabelPresetGroup = 'small' | 'standard' | 'sheet'

export type LabelStyleId = 'classic' | 'price-tag' | 'boutique' | 'shelf-talker'

export interface LabelStyleMeta {
  id: LabelStyleId
  name: string
  tagline: string
}

export const LABEL_STYLES: LabelStyleMeta[] = [
  { id: 'classic', name: 'Classic', tagline: 'Clean rule & balanced layout' },
  { id: 'price-tag', name: 'Price tag', tagline: 'Bold inverted price pill' },
  { id: 'boutique', name: 'Boutique', tagline: 'Minimal airy editorial look' },
  { id: 'shelf-talker', name: 'Shelf edge', tagline: 'Header bar & hero price' },
]

export interface LabelPreset {
  id: LabelPresetId
  name: string
  group: LabelPresetGroup
  description: string
  bestFor: string
  kind: 'roll' | 'sheet'
  widthMm: number
  heightMm: number
  horizontalPadMm: number
  columns: number
  rows: number
  columnGapMm?: number
  paddingXMm?: number
  paddingYMm?: number
  compact?: boolean
  defaultStyle: LabelStyleId
  barcodeBarHeight: number
  barcodeFontSize: number
  previewScale: number
  pageCssSize: string
  scannabilityNote?: string
}

export const LABEL_PRESETS: Record<LabelPresetId, LabelPreset> = {
  'roll-30x20': {
    id: 'roll-30x20',
    name: 'Mini thermal roll · 30 × 20 mm (test-scan)',
    group: 'small',
    description: 'One tiny label per page. X-dimension is below the GS1 80% minimum, so test-scan before a full run.',
    bestFor: 'Lip balms, nail polish, eye pencils, sachets, sweets, Maggi cubes, blades & travel minis.',
    kind: 'roll',
    widthMm: 30,
    heightMm: 20,
    horizontalPadMm: 0.8,
    columns: 1,
    rows: 1,
    compact: true,
    defaultStyle: 'price-tag',
    barcodeBarHeight: 36,
    barcodeFontSize: 10,
    previewScale: 2.35,
    pageCssSize: '30mm 20mm',
    scannabilityNote:
      'Mini labels run below the GS1 80% X-dimension minimum (0.264 mm), so scanners may struggle. Use a 300 DPI thermal printer, test-scan one label, and choose 35 × 25 or 40 × 30 mm stock where possible.',
  },
  'roll-35x25': {
    id: 'roll-35x25',
    name: 'Small thermal roll · 35 × 25 mm',
    group: 'small',
    description: 'One compact label per page. X-dimension meets the GS1 80% minimum.',
    bestFor: 'Soaps, roll-ons, toothpaste tubes, seasoning packets, biscuits & small tins.',
    kind: 'roll',
    widthMm: 35,
    heightMm: 25,
    horizontalPadMm: 1.1,
    columns: 1,
    rows: 1,
    compact: true,
    defaultStyle: 'price-tag',
    barcodeBarHeight: 42,
    barcodeFontSize: 11,
    previewScale: 2.0,
    pageCssSize: '35mm 25mm',
    scannabilityNote:
      'X-dimension is above the GS1 80% minimum (0.264 mm) with full quiet zones. Print on a 300 DPI thermal printer and test-scan one label first.',
  },
  'roll-40x30': {
    id: 'roll-40x30',
    name: 'Thermal roll · 40 × 30 mm',
    group: 'standard',
    description: 'One label per page. Roomy two-line product label.',
    bestFor: 'Bottles, jars, hair oils, deodorants, canned provisions, drinks & cartons.',
    kind: 'roll',
    widthMm: 40,
    heightMm: 30,
    horizontalPadMm: 1.4,
    columns: 1,
    rows: 1,
    defaultStyle: 'classic',
    barcodeBarHeight: 54,
    barcodeFontSize: 12,
    previewScale: 1.65,
    pageCssSize: '40mm 30mm',
  },
  'roll-50x25': {
    id: 'roll-50x25',
    name: 'Thermal roll · 50 × 25 mm',
    group: 'standard',
    description: 'One wide label per page. Classic direct-thermal retail barcode label.',
    bestFor: 'Creams, lotions, perfumes, breakfast packs, noodles, tea boxes & wide packets.',
    kind: 'roll',
    widthMm: 50,
    heightMm: 25,
    horizontalPadMm: 2.0,
    columns: 1,
    rows: 1,
    defaultStyle: 'classic',
    barcodeBarHeight: 44,
    barcodeFontSize: 13,
    previewScale: 1.55,
    pageCssSize: '50mm 25mm',
  },
  'roll-60x40': {
    id: 'roll-60x40',
    name: 'Shelf & bulk tag · 60 × 40 mm',
    group: 'standard',
    description: 'High-visibility shelf-edge tag with oversized price and wide scan zone.',
    bestFor: 'Shelf fronts, loose provision bins, egg trays, sugar/rice sacks & wholesale crates.',
    kind: 'roll',
    widthMm: 60,
    heightMm: 40,
    horizontalPadMm: 2.6,
    columns: 1,
    rows: 1,
    defaultStyle: 'shelf-talker',
    barcodeBarHeight: 64,
    barcodeFontSize: 14,
    previewScale: 1.35,
    pageCssSize: '60mm 40mm',
    scannabilityNote:
      'Ideal for scanning the shelf edge instead of stickering every tiny loose item.',
  },
  'sheet-a4-65': {
    id: 'sheet-a4-65',
    name: 'A4 sheet · 65 mini labels',
    group: 'sheet',
    description: '38.1 × 21.2 mm labels, 5 × 13 on A4 (Avery L7651 grid: 4.75 mm sides, 2.5 mm gap).',
    bestFor: 'High-volume small items on a regular office printer: sachets, glosses, soaps, seasonings.',
    kind: 'sheet',
    widthMm: 38.1,
    heightMm: 21.2,
    horizontalPadMm: 1.2,
    columns: 5,
    rows: 13,
    columnGapMm: 2.5,
    paddingXMm: 4.75,
    paddingYMm: 10.7,
    compact: true,
    defaultStyle: 'price-tag',
    barcodeBarHeight: 36,
    barcodeFontSize: 10,
    previewScale: 0.62,
    pageCssSize: 'A4 portrait',
    scannabilityNote:
      'Prints 65 economical mini stickers per A4 sheet. Use laser or high-quality inkjet at 100% scale and test-scan one sheet first.',
  },
  'sheet-a4-40': {
    id: 'sheet-a4-40',
    name: 'A4 sheet · 40 small labels',
    group: 'sheet',
    description: '52.5 × 29.7 mm labels, 4 × 10 full-bleed on A4 with no margins or gaps.',
    bestFor: 'Everyday cosmetics & provisions on an office printer — soaps, milk tins, tubes & packs.',
    kind: 'sheet',
    widthMm: 52.5,
    heightMm: 29.7,
    horizontalPadMm: 2.2,
    columns: 4,
    rows: 10,
    columnGapMm: 0,
    paddingXMm: 0,
    paddingYMm: 0,
    defaultStyle: 'classic',
    barcodeBarHeight: 46,
    barcodeFontSize: 12,
    previewScale: 0.62,
    pageCssSize: 'A4 portrait',
  },
  'sheet-a4-24': {
    id: 'sheet-a4-24',
    name: 'A4 sheet · 24 standard labels',
    group: 'sheet',
    description: '63.5 × 33.9 mm labels, 3 × 8 on A4 (standard Avery L7159 grid).',
    bestFor: 'Boxes, full-size skincare/haircare bottles, cereal packs & shelf labels.',
    kind: 'sheet',
    widthMm: 63.5,
    heightMm: 33.9,
    horizontalPadMm: 2.8,
    columns: 3,
    rows: 8,
    columnGapMm: 2.54,
    paddingXMm: 7.21,
    paddingYMm: 12.9,
    defaultStyle: 'shelf-talker',
    barcodeBarHeight: 54,
    barcodeFontSize: 14,
    previewScale: 0.62,
    pageCssSize: 'A4 portrait',
  },
}

export const LABEL_PRESET_GROUPS: Array<{ group: LabelPresetGroup; label: string; ids: LabelPresetId[] }> = [
  { group: 'small', label: 'Small & mini items (thermal roll)', ids: ['roll-30x20', 'roll-35x25'] },
  { group: 'standard', label: 'Standard items & shelf tags (thermal roll)', ids: ['roll-40x30', 'roll-50x25', 'roll-60x40'] },
  { group: 'sheet', label: 'A4 sticker sheets (office printer)', ids: ['sheet-a4-65', 'sheet-a4-40', 'sheet-a4-24'] },
]

export const LABEL_PRESET_ORDER: LabelPresetId[] = LABEL_PRESET_GROUPS.flatMap((g) => g.ids)

export const MAX_LABEL_COPIES = 100

export function getLabelsPerSheet(presetId: LabelPresetId): number {
  const preset = LABEL_PRESETS[presetId]
  return preset.columns * preset.rows
}

export interface ScanReadiness {
  xDimensionMm: number
  magnificationPct: number
  tier: 'optimal' | 'good' | 'compact'
  label: string
}

/**
 * Classifies an EAN-13 module width (X-dimension in mm) against GS1 sizing:
 * 100% nominal is 0.33 mm and 80% minimum is 0.264 mm. This covers the
 * X-dimension only; label bars use a compact, height-truncated retail profile
 * rather than a full-height GS1 logistics symbol, so a test scan is advised.
 */
export function getScanReadinessForXDimension(xDimensionMm: number): ScanReadiness {
  const magnificationPct = Math.round((xDimensionMm / 0.33) * 100)
  if (magnificationPct >= 95) {
    return { xDimensionMm, magnificationPct, tier: 'optimal', label: 'X-dim nominal' }
  }
  if (magnificationPct >= 80) {
    return { xDimensionMm, magnificationPct, tier: 'good', label: 'X-dim above 80% min' }
  }
  return { xDimensionMm, magnificationPct, tier: 'compact', label: 'X-dim below 80% min' }
}

/**
 * Fallback estimate of EAN-13 module width from the label's usable horizontal
 * space (113 modules including quiet zones). The print dialog measures the
 * rendered barcode for the active template and style; this estimate is only
 * used before the hidden measurement probe has rendered.
 */
export function getScanReadiness(presetId: LabelPresetId): ScanReadiness {
  const preset = LABEL_PRESETS[presetId]
  const availableWidthMm = Math.max(10, preset.widthMm - preset.horizontalPadMm * 2)
  return getScanReadinessForXDimension(availableWidthMm / 113)
}

export interface LabelItem {
  productId: string
  variantId: string
  productName: string
  brand: string
  variantName: string
  sku: string
  barcode: string
  price: number
}

export interface LabelOptions {
  preset: LabelPresetId
  style?: LabelStyleId
  copies: number
  offset: number
  showStoreName: boolean
  showPrice: boolean
  showSku: boolean
  showVariant?: boolean
  showBrand?: boolean
  showBorder?: boolean
}

export interface LabelPage {
  kind: 'roll' | 'sheet'
  offset: number
  items: LabelItem[]
}

export function makeLabelItem(product: Product, variant: ProductVariant): LabelItem {
  return {
    productId: product.id,
    variantId: variant.id,
    productName: product.name,
    brand: product.brand,
    variantName: variant.name,
    sku: variant.sku,
    barcode: normalizeBarcode(variant.barcode),
    price: variant.retailPrice,
  }
}

export function clampLabelCopies(value: number): number {
  if (!Number.isFinite(value)) return 1
  return Math.max(1, Math.min(MAX_LABEL_COPIES, Math.floor(value)))
}

export function clampLabelOffset(value: number, presetId: LabelPresetId = 'sheet-a4-24'): number {
  if (!Number.isFinite(value)) return 0
  const maxOffset = Math.max(0, getLabelsPerSheet(presetId) - 1)
  return Math.max(0, Math.min(maxOffset, Math.floor(value)))
}

export function splitPrice(price: number): { whole: string; frac: string } {
  const safe = Number.isFinite(price) ? Math.max(0, price) : 0
  const [whole, frac] = safe.toFixed(2).split('.')
  return { whole, frac }
}

export function buildLabelPages(items: LabelItem[], options: LabelOptions): LabelPage[] {
  const preset = LABEL_PRESETS[options.preset]
  const copies = clampLabelCopies(options.copies)
  const expanded = items.flatMap((item) => Array.from({ length: copies }, () => item))
  if (!expanded.length) return []

  if (preset.kind === 'roll') {
    return expanded.map((item) => ({ kind: 'roll' as const, offset: 0, items: [item] }))
  }

  const perPage = preset.columns * preset.rows
  const firstOffset = clampLabelOffset(options.offset, options.preset)
  const pages: LabelPage[] = []
  let cursor = 0
  let isFirstPage = true
  while (cursor < expanded.length) {
    const capacity = isFirstPage ? perPage - firstOffset : perPage
    const chunk = expanded.slice(cursor, cursor + capacity)
    pages.push({ kind: 'sheet', offset: isFirstPage ? firstOffset : 0, items: chunk })
    cursor += chunk.length
    isFirstPage = false
  }
  return pages
}
