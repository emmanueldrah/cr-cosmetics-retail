import type { Product } from '../types/domain'

/**
 * GS1 restricted-circulation prefixes 20–29 are reserved for internal use
 * (in-store / restricted distribution). The live catalogue already uses
 * prefix 20, so generated codes stay inside the same internal range and can
 * never collide with a supplier-issued retail GTIN.
 */
export const INTERNAL_EAN13_PREFIX = '20'
const INTERNAL_BASE_MIN = 200_000_000_000
const INTERNAL_BASE_MAX = 209_999_999_999

export type BarcodeSymbology = 'EAN-13' | 'Code 128' | 'Invalid EAN-13' | 'Invalid' | 'Empty'

export interface BarcodeConflict {
  productId: string
  productName: string
  variantId: string
  variantName: string
}

export interface GeneratedBarcode {
  productId: string
  variantId: string
  barcode: string
}

export interface BarcodeGenerationResult {
  products: Product[]
  generated: GeneratedBarcode[]
}

export function normalizeBarcode(value: string | null | undefined): string {
  return (value ?? '').trim()
}

/** Case-insensitive key used for uniqueness and scanner lookups. */
export function barcodeKey(value: string | null | undefined): string {
  return normalizeBarcode(value).toUpperCase()
}

export function isThirteenDigits(value: string): boolean {
  return /^\d{13}$/.test(normalizeBarcode(value))
}

/** GS1 EAN-13 check digit: weights 1,3 alternate from the left across 12 digits. */
export function computeEan13CheckDigit(firstTwelveDigits: string): string {
  if (!/^\d{12}$/.test(firstTwelveDigits)) {
    throw new Error('EAN-13 check digit requires exactly 12 leading digits.')
  }
  let sum = 0
  for (let index = 0; index < 12; index += 1) {
    sum += Number(firstTwelveDigits[index]) * (index % 2 === 0 ? 1 : 3)
  }
  return String((10 - (sum % 10)) % 10)
}

export function isValidEan13(value: string): boolean {
  const code = normalizeBarcode(value)
  if (!/^\d{13}$/.test(code)) return false
  return computeEan13CheckDigit(code.slice(0, 12)) === code[12]
}

export function isValidCode128(value: string): boolean {
  const code = normalizeBarcode(value)
  return code.length > 0 && code.length <= 80 && /^[\x20-\x7E]+$/.test(code)
}

export function getBarcodeSymbology(value: string | null | undefined): BarcodeSymbology {
  const code = normalizeBarcode(value)
  if (!code) return 'Empty'
  if (/^\d{13}$/.test(code)) return isValidEan13(code) ? 'EAN-13' : 'Invalid EAN-13'
  return isValidCode128(code) ? 'Code 128' : 'Invalid'
}

export function isScannableBarcode(value: string | null | undefined): boolean {
  const symbology = getBarcodeSymbology(value)
  return symbology === 'EAN-13' || symbology === 'Code 128'
}

// GS1 EAN-13 symbol tables: L (odd parity), G (even parity) and R codes.
const EAN13_L = [
  '0001101', '0011001', '0010011', '0111101', '0100011',
  '0110001', '0101111', '0111011', '0110111', '0001011',
]
const EAN13_G = [
  '0100111', '0110011', '0011011', '0100001', '0011101',
  '0111001', '0000101', '0010001', '0001001', '0010111',
]
const EAN13_R = [
  '1110010', '1100110', '1101100', '1000010', '1011100',
  '1001110', '1010000', '1000100', '1001000', '1110100',
]
const EAN13_PARITY = [
  'LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG',
  'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL',
]

/**
 * Encode a valid EAN-13 code as 95 modules (left guard, 6 left digits,
 * centre guard, 6 right digits, right guard). Returns an empty string when
 * the check digit or length is invalid.
 */
export function encodeEan13Modules(value: string): string {
  const code = normalizeBarcode(value)
  if (!isValidEan13(code)) return ''
  const parity = EAN13_PARITY[Number(code[0])]
  let bits = '101'
  for (let index = 1; index <= 6; index += 1) {
    const digit = Number(code[index])
    bits += parity[index - 1] === 'L' ? EAN13_L[digit] : EAN13_G[digit]
  }
  bits += '01010'
  for (let index = 7; index <= 12; index += 1) {
    bits += EAN13_R[Number(code[index])]
  }
  bits += '101'
  return bits
}

export interface Ean13Bar {
  x: number
  width: number
  guard: boolean
}

/** Convert EAN-13 modules to merged black bars, offset by the 11-module quiet zone. */
export function buildEan13Bars(modules: string): Ean13Bar[] {
  const bars: Ean13Bar[] = []
  const isGuardModule = (index: number) =>
    index < 3 || (index >= 45 && index < 50) || index >= 92
  let index = 0
  while (index < modules.length) {
    if (modules[index] !== '1') {
      index += 1
      continue
    }
    const start = index
    while (index < modules.length && modules[index] === '1') index += 1
    bars.push({ x: 11 + start, width: index - start, guard: isGuardModule(start) })
  }
  return bars
}

/** Find duplicate barcode assignments, optionally ignoring the variant being edited. */
export function findBarcodeConflicts(
  products: Product[],
  barcode: string,
  excludeVariantId?: string,
): BarcodeConflict[] {
  const key = barcodeKey(barcode)
  if (!key) return []
  const conflicts: BarcodeConflict[] = []
  for (const product of products) {
    for (const variant of product.variants) {
      if (variant.id === excludeVariantId) continue
      if (barcodeKey(variant.barcode) === key) {
        conflicts.push({
          productId: product.id,
          productName: product.name,
          variantId: variant.id,
          variantName: variant.name,
        })
      }
    }
  }
  return conflicts
}

/**
 * Allocate sequential internal EAN-13 codes that continue after the highest
 * existing prefix-20 base, skipping every code already used in the catalogue.
 * The returned function is stateful and guarantees uniqueness per call.
 */
function createInternalEan13Allocator(products: Product[], excludeVariantId?: string) {
  const used = new Set<string>()
  let highestInternalBase = INTERNAL_BASE_MIN - 1

  for (const product of products) {
    for (const variant of product.variants) {
      if (variant.id === excludeVariantId) continue
      const code = normalizeBarcode(variant.barcode)
      if (!code) continue
      used.add(barcodeKey(code))
      const baseCandidate = code.slice(0, 12)
      if (/^20\d{10}$/.test(baseCandidate)) {
        const base = Number(baseCandidate)
        if (base >= INTERNAL_BASE_MIN && base <= INTERNAL_BASE_MAX) {
          highestInternalBase = Math.max(highestInternalBase, base)
        }
      }
    }
  }

  let nextBase = highestInternalBase >= INTERNAL_BASE_MAX ? INTERNAL_BASE_MIN : highestInternalBase + 1
  const capacity = INTERNAL_BASE_MAX - INTERNAL_BASE_MIN + 1

  return () => {
    for (let attempt = 0; attempt < capacity; attempt += 1) {
      const base = String(nextBase).padStart(12, '0')
      nextBase = nextBase >= INTERNAL_BASE_MAX ? INTERNAL_BASE_MIN : nextBase + 1
      const candidate = base + computeEan13CheckDigit(base)
      const key = barcodeKey(candidate)
      if (!used.has(key)) {
        used.add(key)
        return candidate
      }
    }
    throw new Error('No unused internal EAN-13 codes remain in the prefix 20 range.')
  }
}

/** Generate one new unused internal EAN-13 code (valid check digit). */
export function allocateInternalEan13(products: Product[], excludeVariantId?: string): string {
  return createInternalEan13Allocator(products, excludeVariantId)()
}

/**
 * Fill blank variant barcodes with unique internal EAN-13 codes.
 * Existing supplier barcodes are never modified. Pass variantIds to limit the
 * run to specific blank variants; omit it to fill every missing barcode.
 */
export function generateMissingBarcodes(
  products: Product[],
  variantIds?: Iterable<string>,
): BarcodeGenerationResult {
  const requested = variantIds ? new Set(variantIds) : null
  const allocate = createInternalEan13Allocator(products)
  const generated: GeneratedBarcode[] = []

  const nextProducts = products.map((product) => {
    let changed = false
    const variants = product.variants.map((variant) => {
      if (normalizeBarcode(variant.barcode)) return variant
      if (requested && !requested.has(variant.id)) return variant
      const barcode = allocate()
      generated.push({ productId: product.id, variantId: variant.id, barcode })
      changed = true
      return { ...variant, barcode }
    })
    return changed ? { ...product, variants } : product
  })

  return { products: generated.length ? nextProducts : products, generated }
}
