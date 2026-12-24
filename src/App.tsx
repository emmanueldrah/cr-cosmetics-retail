import { lazy, Suspense } from 'react'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
const AppShell = lazy(() => import('./layouts/AppShell'))
const LoginPage = lazy(() => import('./pages/AuthPages').then((module) => ({ default: module.LoginPage })))
const ForgotPasswordPage = lazy(() => import('./pages/AuthPages').then((module) => ({ default: module.ForgotPasswordPage })))
const ResetPasswordPage = lazy(() => import('./pages/AuthPages').then((module) => ({ default: module.ResetPasswordPage })))
const CashierLoginPage = lazy(() => import('./pages/AuthPages').then((module) => ({ default: module.CashierLoginPage })))
const OverviewPage = lazy(() => import('./pages/OverviewMarket'))
const POSPage = lazy(() => import('./pages/POSPage'))
const HeldSalesPage = lazy(() => import('./pages/HeldSalesPage'))
const ReturnsPage = lazy(() => import('./pages/ReturnsPage'))
const ProductManagementPage = lazy(() => import('./pages/ProductManagementPage'))
const BarcodeStudioPage = lazy(() => import('./pages/BarcodeStudioPage'))
const InventoryPage = lazy(() => import('./pages/InventoryPage'))
const RelationshipPage = lazy(() => import('./pages/RelationshipPage'))
const ReportsAuditSettingsPage = lazy(() => import('./pages/ReportsAuditSettingsPage'))
const SalesShiftPage = lazy(() => import('./pages/SalesShiftPage'))
const ProfilePage = lazy(() => import('./pages/ProfilePage'))
const ProtectedRoute = lazy(() => import('./components/ProtectedRoute'))

export default function App() {
  return (
    <BrowserRouter>
      <Suspense fallback={<div className="route-loading" role="status">Loading page...</div>}>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/forgot-password" element={<ForgotPasswordPage />} />
          <Route path="/reset-password" element={<ResetPasswordPage />} />
          <Route path="/cashier-login" element={<CashierLoginPage />} />

          <Route element={<ProtectedRoute><AppShell /></ProtectedRoute>}>
            <Route path="/pos" element={<POSPage />} />
            <Route path="/pos/held-sales" element={<HeldSalesPage />} />
            <Route path="/pos/returns" element={<ReturnsPage />} />
            <Route path="/pos/sales/:saleId" element={<SalesShiftPage />} />
            <Route path="/pos/shift-close" element={<SalesShiftPage />} />

            <Route path="/app">
              <Route index element={<Navigate to="overview" replace />} />
              <Route path="overview" element={<OverviewPage />} />
              <Route path="sales" element={<SalesShiftPage />} />
              <Route path="sales/:saleId" element={<SalesShiftPage />} />
              <Route path="products" element={<ProductManagementPage />} />
              <Route path="barcodes" element={<BarcodeStudioPage />} />
              <Route path="products/new" element={<ProductManagementPage />} />
              <Route path="products/:productId" element={<ProductManagementPage />} />
              <Route path="products/:productId/edit" element={<ProductManagementPage />} />
              <Route path="inventory" element={<InventoryPage />} />
              <Route path="inventory/movements" element={<InventoryPage />} />
              <Route path="inventory/stock-count" element={<InventoryPage />} />
              <Route path="inventory/expiry" element={<InventoryPage />} />
              <Route path="purchases" element={<RelationshipPage />} />
              <Route path="purchases/new" element={<RelationshipPage />} />
              <Route path="purchases/:purchaseId" element={<RelationshipPage />} />
              <Route path="suppliers" element={<RelationshipPage />} />
              <Route path="suppliers/new" element={<RelationshipPage />} />
              <Route path="suppliers/:supplierId" element={<RelationshipPage />} />
              <Route path="customers" element={<RelationshipPage />} />
              <Route path="customers/new" element={<RelationshipPage />} />
              <Route path="customers/:customerId" element={<RelationshipPage />} />
              <Route path="staff" element={<RelationshipPage />} />
              <Route path="staff/new" element={<RelationshipPage />} />
              <Route path="staff/:staffId" element={<RelationshipPage />} />
              <Route path="reports" element={<ReportsAuditSettingsPage />} />
              <Route path="audit-log" element={<ReportsAuditSettingsPage />} />
              <Route path="profile" element={<ProfilePage />} />
              <Route path="settings" element={<ReportsAuditSettingsPage />} />
            </Route>
          </Route>

          <Route path="*" element={<Navigate to="/login" replace />} />
        </Routes>
      </Suspense>
    </BrowserRouter>
  )
}
