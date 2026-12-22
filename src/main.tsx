import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { Capacitor } from '@capacitor/core'
import { CapacitorUpdater } from '@capgo/capacitor-updater'
import './index.css'
import App from './App.tsx'
import { checkForOtaUpdate } from './lib/otaUpdater'

if (Capacitor.isNativePlatform()) {
  void CapacitorUpdater.notifyAppReady()
    .then(() => checkForOtaUpdate())
    .catch(() => undefined)
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
