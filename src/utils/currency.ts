import { loadState } from '../services/storage'

const CURRENCY_SYMBOLS: Record<string, string> = {
  GHS: 'GH₵',
  USD: '$',
  EUR: '€',
  NGN: '₦',
}

export function currencySymbol(code?: string | null): string {
  const normalized = String(code || 'GHS').trim().toUpperCase()
  return CURRENCY_SYMBOLS[normalized] || normalized || 'GH₵'
}

/** Returns the symbol for the currently loaded store workspace. */
export function currentCurrencySymbol(): string {
  return currencySymbol(loadState().store.currency)
}

export function formatMoney(value: number, code?: string | null, options?: Intl.NumberFormatOptions): string {
  const amount = Number.isFinite(value) ? value : 0
  return `${currencySymbol(code)} ${amount.toLocaleString(undefined, options ?? { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}
