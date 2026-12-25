export type Role = 'Owner' | 'Manager' | 'Super Admin' | 'Cashier' | 'Beauty Consultant' | 'Inventory Staff' | 'Accountant' | 'Administrator'
export interface User {
  id: string
  name: string
  role: Role
  pinEnabled?: boolean
  isActive?: boolean
  email?: string
  phone?: string
  avatar?: string
  avatarTone?: number
  jobTitle?: string
  bio?: string
  password?: string
  defaultRoute?: '/app/overview' | '/pos'
  compactSidebar?: boolean
  notifyLowStock?: boolean
  notifySales?: boolean
  updatedAt?: string
}
export interface ProductVariant { id: string; name: string; sku: string; barcode: string; stock: number; retailPrice: number }
export interface Product { id: string; name: string; brand: string; category: string; description: string; variants: ProductVariant[]; minStock: number; status: 'Active' | 'Inactive'; image?: string }
export interface CartLine { productId: string; variantId: string; name: string; brand: string; variant: string; price: number; quantity: number }
export interface SaleItem extends CartLine { lineTotal: number; refundedQuantity?: number }
export interface Payment { method: 'Cash' | 'Mobile Money' | 'Card' | 'Bank Transfer'; amount: number; reference?: string }
export interface Sale { id: string; receiptNumber: string; createdAt: string; cashier: string; customerName?: string; items: SaleItem[]; subtotal: number; discount: number; tax: number; total: number; payment: Payment; status: 'Completed' | 'Partially refunded' | 'Refunded' | 'Voided'; syncStatus: 'Synced' | 'Pending' | 'Failed'; refundAmount?: number; refundReason?: string; refundMethod?: string; refundedAt?: string }
export interface HeldSale { id: string; cashier: string; customerName?: string; note: string; heldAt: string; items: CartLine[]; total: number }
export interface Customer { id: string; name: string; phone: string; email: string; loyalty: 'Gold' | 'Silver' | 'None'; purchases: number; lastPurchase: string; preference: string }
export interface PurchaseOrder { id: string; number: string; supplier: string; createdAt: string; deliveryAt: string; total: number; paid: number; status: 'Draft' | 'Submitted' | 'Partially received' | 'Received' | 'Cancelled' }
export interface Supplier { id: string; name: string; contact: string; phone: string; email: string; terms: string; outstanding: number }
export interface InventoryMovement { id: string; createdAt: string; product: string; variant: string; type: 'Sale' | 'Purchase received' | 'Manual adjustment' | 'Return' | 'Damaged' | 'Stock count correction'; before: number; changed: number; after: number; user: string; reference: string }
export interface SyncEvent { id: string; saleId: string; status: 'Pending' | 'Synced' | 'Failed'; attempts: number; createdAt: string }
export interface StoreContext {
  name: string
  address: string
  phone: string
  email: string
  businessNumber: string
  receiptFooter: string
  currency?: string
  taxMode?: 'None' | 'VAT included' | 'VAT added'
  autoSync?: boolean
}
export interface StaffMember { id: string; name: string; role: string; email: string; store: string; status: 'Active' | 'Inactive'; sales: number }
export interface AuditEvent { id: string; createdAt: string; actor: string; action: string; module: string; entity: string; device: string; detail?: string }
export interface StoreNotification { id: string; type: string; title: string; message: string; isRead: boolean; createdAt: string }
export interface PosShift {
  id: string
  deviceId: string
  cashier: string
  status: string
  openingCash: number
  expectedCash: number
  actualCash: number
  difference: number
  openedAt: string
  closedAt?: string
  notes?: string
  reportNumber?: string
  completedSales?: number
  grossSales?: number
  cashSales?: number
  mobileMoneySales?: number
  cardSales?: number
  bankTransferSales?: number
}
export interface PromoCode { id: string; code: string; discountType: string; discountValue: number; minSpend: number; isActive: boolean; usageCount: number; description: string; expiryDate?: string }
export interface AppState { version: number; user: User | null; store: StoreContext; cart: CartLine[]; heldSales: HeldSale[]; products: Product[]; customers: Customer[]; sales: Sale[]; purchaseOrders: PurchaseOrder[]; suppliers: Supplier[]; inventoryMovements: InventoryMovement[]; syncQueue: SyncEvent[]; staff: StaffMember[]; auditLogs: AuditEvent[]; notifications: StoreNotification[]; shifts: PosShift[]; promoCodes: PromoCode[] }
