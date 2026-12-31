import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { ErrorBoundary } from './components/ErrorBoundary'
import { useJunqi } from './store/gameStore'

if (import.meta.env.DEV) {
  ;(window as unknown as { __junqi?: typeof useJunqi }).__junqi = useJunqi
}

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <StrictMode>
      <App />
    </StrictMode>
  </ErrorBoundary>,
)
