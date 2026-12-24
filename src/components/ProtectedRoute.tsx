import { Navigate, useLocation } from 'react-router-dom'
import type { ReactNode } from 'react'
import { loadState } from '../services/storage'

const CASHIER_BLOCKED_PREFIXES = ['/app', '/pos/returns', '/pos/shift-close', '/pos/sales']

export default function ProtectedRoute({children}:{children:ReactNode}){
 const state=loadState()
 const location=useLocation()
 if (!state.user) return <Navigate to="/login" replace state={{ from: `${location.pathname}${location.search}` }} />
 // Cashier register sessions stay in the POS area; back-office and refund screens are for managers/admins.
 if (state.user.role === 'Cashier' && CASHIER_BLOCKED_PREFIXES.some((prefix) => location.pathname === prefix || location.pathname.startsWith(`${prefix}/`))) {
   return <Navigate to="/pos" replace />
 }
 return <>{children}</>
}
