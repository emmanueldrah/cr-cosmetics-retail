import type { AppState } from '../types/domain'
import { liveProducts } from './liveProducts'
import {
 liveAuditLogs,
 liveCustomers,
 liveInventoryMovements,
 liveNotifications,
 livePromoCodes,
 liveSales,
 liveShifts,
 liveStaff,
 liveStore,
} from './liveData'

export const seedProducts = liveProducts

export function createSeedState(): AppState {
 return {
  version: 4,
  // A fresh browser starts signed out; staff sign in on /login or /cashier-login.
  user: null,
  store: liveStore,
  cart: [],
  heldSales: [],
  products: liveProducts,
  customers: liveCustomers,
  sales: liveSales,
  purchaseOrders: [],
  suppliers: [],
  inventoryMovements: liveInventoryMovements,
  syncQueue: [],
  staff: liveStaff,
  auditLogs: liveAuditLogs,
  notifications: liveNotifications,
  shifts: liveShifts,
  promoCodes: livePromoCodes,
 }
}
