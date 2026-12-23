import type { AuditEvent, Customer, InventoryMovement, PosShift, PromoCode, Sale, StaffMember, StoreContext, StoreNotification } from '../types/domain'

// Generated from the live CR Cosmetics Supabase database (public schema), exported 2026-12-22T11:24:15.731Z.
// Contains only live rows: customers (users), staff (admin_sessions), sales (orders),
// inventory movements, store settings, notifications, audit logs, POS shifts and promo codes.

export const liveStore: StoreContext = {
 "name": "CR COSMETICS AND ESSENTIALS",
 "address": "CR Cosmetics and Essential",
 "phone": "+233 59 215 3306",
 "email": "contact@crcosmetics.com",
 "businessNumber": "",
 "receiptFooter": ""
}

export const liveCustomers: Customer[] = [
 {
  "id": "85192d7e-0258-4f72-a7dd-c0d56fe59088",
  "name": "Junior Win",
  "phone": "",
  "email": "juniorwin360@gmail.com",
  "loyalty": "None",
  "purchases": 0,
  "lastPurchase": "No completed purchase",
  "preference": "Unspecified"
 },
 {
  "id": "8aa85b0f-2498-492f-a9f6-11a5fa4e53fe",
  "name": "Camila",
  "phone": "0533419491",
  "email": "camilahailey80@gmail.com",
  "loyalty": "None",
  "purchases": 0,
  "lastPurchase": "No completed purchase",
  "preference": "Unspecified"
 },
 {
  "id": "3192a1e7-aea8-40d1-9908-c45057e48658",
  "name": "Manuel Sad",
  "phone": "0543671806",
  "email": "manuelsad18@gmail.com",
  "loyalty": "None",
  "purchases": 0,
  "lastPurchase": "No completed purchase",
  "preference": "Unspecified"
 },
 {
  "id": "55622cc1-b8d5-422b-a3d7-e9342182183a",
  "name": "Teen",
  "phone": "1234567890",
  "email": "root1@gmail.com",
  "loyalty": "None",
  "purchases": 0,
  "lastPurchase": "No completed purchase",
  "preference": "Unspecified"
 },
 {
  "id": "ecb6d603-19d1-4a92-bf27-4b8747435c02",
  "name": "Sylvia Dickson",
  "phone": "",
  "email": "sylviadickson43@gmail.com",
  "loyalty": "None",
  "purchases": 0,
  "lastPurchase": "No completed purchase",
  "preference": "Unspecified"
 }
]

export const liveStaff: StaffMember[] = [
 {
  "id": "b08f8068-67db-4a54-ae81-9f9592eaf050",
  "name": "Manuel Sad",
  "role": "Cashier",
  "email": "manuelsad18@gmail.com",
  "store": "CR Cosmetics",
  "status": "Active",
  "sales": 0
 },
 {
  "id": "c2daac64-b5ce-4fb1-b5b3-52953df8d49f",
  "name": "COMFORT ADUAMAH",
  "role": "Super Admin",
  "email": "admin@crcosmetics.com",
  "store": "CR Cosmetics",
  "status": "Active",
  "sales": 0
 }
]

export const liveSales: Sale[] = [
 {
  "id": "c72ba68a-c619-4d43-b83f-37fad2167b14",
  "receiptNumber": "CR-261202-062BFC",
  "createdAt": "2026-12-02T00:20:26.003Z",
  "cashier": "Online store",
  "customerName": "Guest customer",
  "items": [
   {
    "productId": "prod-1792198080532",
    "variantId": "prod-1792198080532-v1",
    "name": "Vaseline Gluta-Hya Flawless Glow Serum Burst UV Lotion",
    "brand": "Vaseline",
    "variant": "400ml",
    "price": 75,
    "quantity": 1,
    "lineTotal": 75
   }
  ],
  "subtotal": 75,
  "discount": 0,
  "tax": 0,
  "total": 75,
  "payment": {
   "method": "Card",
   "amount": 75,
   "reference": "CR-1796170825966-ae6709819804b170"
  },
  "status": "Completed",
  "syncStatus": "Synced"
 }
]

export const liveInventoryMovements: InventoryMovement[] = [
 {
  "id": "09c8ee34-b077-493a-81e5-3395c828b723",
  "createdAt": "2026-09-29T14:37:20.083Z",
  "product": "Nivea Pure Care Shower — Creme Soft & Almond Oil",
  "variant": "500 mL",
  "type": "Return",
  "before": 1,
  "changed": 1,
  "after": 2,
  "user": "COMFORT ADUAMAH",
  "reference": "Deleted order CR-260922-2WN7OD"
 },
 {
  "id": "a1a5d538-dde7-45ad-9ecc-c745eebe619c",
  "createdAt": "2026-09-29T14:37:20.083Z",
  "product": "Medix 5.5 Retinol + Ferulic Acid Body Cream",
  "variant": "15 fl oz / 444 mL",
  "type": "Return",
  "before": 1,
  "changed": 1,
  "after": 2,
  "user": "COMFORT ADUAMAH",
  "reference": "Deleted order CR-260922-2WN7OD"
 },
 {
  "id": "bc6b56b7-714e-403f-beda-c568c27524ce",
  "createdAt": "2026-09-29T14:37:20.083Z",
  "product": "Vaseline Intensive Care Calm Healing Body Lotion",
  "variant": "20.3 fl oz / 600 mL",
  "type": "Return",
  "before": 2,
  "changed": 1,
  "after": 3,
  "user": "COMFORT ADUAMAH",
  "reference": "Deleted order CR-260922-2WN7OD"
 },
 {
  "id": "bdf78c80-60e0-454c-ab5a-e9f04f462763",
  "createdAt": "2026-09-29T14:37:04.022Z",
  "product": "CeraVe Moisturising/Smoothing  Lotion/Cleanser",
  "variant": "MOISTURING LOTION",
  "type": "Return",
  "before": 6,
  "changed": 1,
  "after": 7,
  "user": "COMFORT ADUAMAH",
  "reference": "Deleted order CR-260922-V3V6IW"
 },
 {
  "id": "a649cec4-8ca1-4ab4-82ed-379ccc352a0e",
  "createdAt": "2026-09-29T14:37:04.022Z",
  "product": "CeraVe Moisturising/Smoothing  Lotion/Cleanser",
  "variant": "SA SMOOTHING CLEANSER",
  "type": "Return",
  "before": 2,
  "changed": 1,
  "after": 3,
  "user": "COMFORT ADUAMAH",
  "reference": "Deleted order CR-260922-V3V6IW"
 }
]

export const liveNotifications: StoreNotification[] = [
 {
  "id": "5e8743c4-15c2-442d-beb6-f99eeb4b07c6",
  "type": "order",
  "title": "New order received",
  "message": "Order #CR-261202-062BFC was placed and needs fulfillment review.",
  "isRead": true,
  "createdAt": "2026-12-02T00:21:52.299Z"
 },
 {
  "id": "f43db2cc-cd2d-4ba3-ad4d-4a62b71057ad",
  "type": "order",
  "title": "Order received",
  "message": "Order #CR-260922-V3V6IW has been received and is being prepared.",
  "isRead": false,
  "createdAt": "2026-09-22T19:06:18.070Z"
 },
 {
  "id": "b5118c47-0a08-4a6e-8f70-1b073c5763d9",
  "type": "order",
  "title": "New order received",
  "message": "Order #CR-260922-V3V6IW was placed and needs fulfillment review.",
  "isRead": true,
  "createdAt": "2026-09-22T19:06:18.070Z"
 },
 {
  "id": "bc455128-9a84-4ce2-a30e-8a9b96267e9e",
  "type": "order",
  "title": "Order received",
  "message": "Order #CR-260922-2WN7OD has been received and is being prepared.",
  "isRead": false,
  "createdAt": "2026-09-22T19:05:42.339Z"
 },
 {
  "id": "74dc12d8-4469-40eb-963f-f6434c6881d3",
  "type": "order",
  "title": "New order received",
  "message": "Order #CR-260922-2WN7OD was placed and needs fulfillment review.",
  "isRead": true,
  "createdAt": "2026-09-22T19:05:42.339Z"
 },
 {
  "id": "e72e66a3-ecab-4f6c-ac22-361b0859b802",
  "type": "order",
  "title": "Order received",
  "message": "Order #CR-260920-9GMENX has been received and is being prepared.",
  "isRead": false,
  "createdAt": "2026-09-20T18:50:43.752Z"
 },
 {
  "id": "0a08a05d-8f00-4b64-a7c7-e6ac761c78a7",
  "type": "order",
  "title": "New order received",
  "message": "Order #CR-260920-9GMENX was placed and needs fulfillment review.",
  "isRead": true,
  "createdAt": "2026-09-20T18:50:43.752Z"
 },
 {
  "id": "1f527563-8f56-4bfa-bc78-81d9f017c565",
  "type": "order",
  "title": "Order received",
  "message": "Order #CR-260913-ZMMNTF has been received and is being prepared.",
  "isRead": true,
  "createdAt": "2026-09-13T13:55:36.777Z"
 },
 {
  "id": "bc0a4f0e-871e-4e4b-ba79-e72bc45ce95a",
  "type": "order",
  "title": "New order received",
  "message": "Order #CR-260913-ZMMNTF was placed and needs fulfillment review.",
  "isRead": true,
  "createdAt": "2026-09-13T13:55:36.777Z"
 }
]

export const liveAuditLogs: AuditEvent[] = [
 {
  "id": "61844545-ebc2-4ef4-825e-5eb3b18122ef",
  "createdAt": "2026-09-29T14:37:20.083Z",
  "actor": "COMFORT ADUAMAH",
  "action": "Order deleted",
  "module": "Sales",
  "entity": "CR-260922-2WN7OD",
  "device": "Back office",
  "detail": "{\"orderNumbers\":[\"CR-260922-2WN7OD\"],\"restoredStock\":true}"
 },
 {
  "id": "08cabb45-dbbd-4199-b4d6-72af02ce54ae",
  "createdAt": "2026-09-29T14:37:04.022Z",
  "actor": "COMFORT ADUAMAH",
  "action": "Order deleted",
  "module": "Sales",
  "entity": "CR-260922-V3V6IW",
  "device": "Back office",
  "detail": "{\"orderNumbers\":[\"CR-260922-V3V6IW\"],\"restoredStock\":true}"
 },
 {
  "id": "630096bc-f23a-4b17-aee2-5ff810fe2748",
  "createdAt": "2026-09-22T19:06:16.485Z",
  "actor": "CR Admin",
  "action": "Sale completed",
  "module": "Sales",
  "entity": "CR-260922-V3V6IW",
  "device": "Mobile POS",
  "detail": "{\"total\":600,\"adminId\":\"c2daac64-b5ce-4fb1-b5b3-52953df8d49f\",\"deviceId\":null,\"orderNumber\":\"CR-260922-V3V6IW\",\"paymentMethod\":\"cash-on-delivery\",\"idempotencyKey\":\"POS-9ee87ffe-8716-4fc4-8af1-1c21df292780\"}"
 },
 {
  "id": "c745c41a-01ed-4589-b56f-51d51e8eb7da",
  "createdAt": "2026-09-22T19:05:40.464Z",
  "actor": "CR Admin",
  "action": "Sale completed",
  "module": "Sales",
  "entity": "CR-260922-2WN7OD",
  "device": "Mobile POS",
  "detail": "{\"total\":417,\"adminId\":\"c2daac64-b5ce-4fb1-b5b3-52953df8d49f\",\"deviceId\":null,\"orderNumber\":\"CR-260922-2WN7OD\",\"paymentMethod\":\"cash-on-delivery\",\"idempotencyKey\":\"POS-801c07cf-decb-4aa5-bc88-825d451b6770\"}"
 }
]

export const liveShifts: PosShift[] = [
 {
  "id": "fda2272c-3b42-4754-a0ed-4a5bca063f86",
  "deviceId": "browser-fd00cde9-93ab-45ef-87fb-2ef88b8dc1ac",
  "cashier": "CR Admin",
  "status": "CLOSED",
  "openingCash": 0,
  "expectedCash": 0,
  "actualCash": 0,
  "difference": 0,
  "openedAt": "2026-09-23T12:29:04.928Z",
  "closedAt": "2026-09-23T12:29:06.728Z"
 }
]

export const livePromoCodes: PromoCode[] = [
 {
  "id": "promo-cr10",
  "code": "CR10",
  "discountType": "percentage",
  "discountValue": 10,
  "minSpend": 150,
  "isActive": true,
  "usageCount": 0,
  "description": "10% off for orders above GHS 150",
  "expiryDate": "2026-12-31T00:00:00.000Z"
 },
 {
  "id": "promo-welcome20",
  "code": "WELCOME20",
  "discountType": "fixed",
  "discountValue": 20,
  "minSpend": 100,
  "isActive": true,
  "usageCount": 0,
  "description": "GHS 20 instant discount for beauty shoppers",
  "expiryDate": "2026-12-31T00:00:00.000Z"
 }
]
