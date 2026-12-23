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

const primaryAdmin = liveStaff.find((member) => member.role === 'Super Admin') ?? liveStaff[0]

export function createSeedState(): AppState {
 return {
  version: 3,
  user: primaryAdmin ? { id: primaryAdmin.id, name: primaryAdmin.name, role: 'Super Admin' } : null,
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
