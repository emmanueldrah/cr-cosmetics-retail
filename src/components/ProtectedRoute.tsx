import { Navigate, useLocation } from 'react-router-dom'
import type { ReactNode } from 'react'
import { loadState } from '../services/storage'
import { canAccessPath, defaultRouteForRole } from '../access'

export default function ProtectedRoute({children}:{children:ReactNode}){
 const state=loadState()
 const location=useLocation()
 if (!state.user) return <Navigate to="/login" replace state={{ from: `${location.pathname}${location.search}` }} />
 if (!canAccessPath(state.user.role, location.pathname)) return <Navigate to={defaultRouteForRole(state.user.role)} replace />
 return <>{children}</>
}
