import { Navigate } from 'react-router-dom'
import type { ReactNode } from 'react'
import { loadState } from '../services/storage'

export default function ProtectedRoute({children}:{children:ReactNode}){
 const state=loadState()
 return state.user ? <>{children}</> : <Navigate to="/login" replace />
}
