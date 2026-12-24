import type { Role } from './types/domain'

/**
 * One role policy for navigation, post-login landing pages, and protected routes.
 * The API remains the authority for data-changing operations; this prevents users
 * from seeing or opening workspaces outside their job.
 */
const allowedPrefixes: Record<Role, readonly string[]> = {
  Owner: [],
  'Super Admin': [],
  Administrator: [],
  Manager: ['/pos', '/pos/held-sales', '/pos/returns', '/pos/shift-close', '/pos/sales', '/app/overview', '/app/sales', '/app/products', '/app/barcodes', '/app/inventory', '/app/purchases', '/app/suppliers', '/app/customers', '/app/reports', '/app/profile'],
  Cashier: ['/pos', '/pos/held-sales', '/app/profile'],
  'Beauty Consultant': ['/pos', '/pos/held-sales', '/app/customers', '/app/profile'],
  'Inventory Staff': ['/app/products', '/app/barcodes', '/app/inventory', '/app/purchases', '/app/suppliers', '/app/profile'],
  Accountant: ['/app/overview', '/app/sales', '/app/purchases', '/app/suppliers', '/app/reports', '/app/profile'],
}

export function defaultRouteForRole(role?: Role): string {
  if (role === 'Cashier' || role === 'Beauty Consultant') return '/pos'
  if (role === 'Inventory Staff') return '/app/inventory'
  if (role === 'Accountant') return '/app/reports'
  return '/app/overview'
}

export function canAccessPath(role: Role | undefined, pathname: string): boolean {
  if (!role) return false
  if (isAdministrator(role)) return pathname.startsWith('/app') || pathname.startsWith('/pos')
  return allowedPrefixes[role].some((prefix) => pathname === prefix || (prefix !== '/pos' && pathname.startsWith(`${prefix}/`)))
}

export function isAdministrator(role?: Role): boolean {
  return role === 'Owner' || role === 'Super Admin' || role === 'Administrator'
}
