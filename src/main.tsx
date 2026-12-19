import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import { App } from './App.tsx'
import { startEarly } from './lib/store.ts'

// The page's first data, asked for together with "who am I?" (see store.ts).
startEarly(location.hash)

// The code checker was removed: drop the converter code it kept in this browser (qa.code.<sheet id>).
try {
  for (const k of Object.keys(localStorage)) if (k.startsWith('qa.code.')) localStorage.removeItem(k)
} catch { /* storage not available: nothing kept either */ }

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
