import { Navigate, useLocation } from 'react-router-dom'
import type { ReactNode } from 'react'
import { loadState } from '../services/storage'

export default function ProtectedRoute({children}:{children:ReactNode}){
 const state=loadState()
 const location=useLocation()
 if (!state.user) return <Navigate to="/login" replace state={{ from: `${location.pathname}${location.search}` }} />
 // Cashier register sessions stay in the POS area; back-office screens are for managers/admins.
 if (state.user.role === 'Cashier' && location.pathname.startsWith('/app')) return <Navigate to="/pos" replace />
 return <>{children}</>
}
