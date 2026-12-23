import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './unified-theme.css'
import { initializeStorage } from './services/storage'
import App from './App.tsx'

const root = createRoot(document.getElementById('root')!)
const renderApp = () => root.render(<StrictMode><App /></StrictMode>)

root.render(<div role="status" style={{ padding: 24, color: '#342b47', fontFamily: 'Manrope, sans-serif' }}>Loading store data...</div>)
void initializeStorage().finally(renderApp)
