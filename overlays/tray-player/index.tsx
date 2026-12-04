import { createRoot } from 'react-dom/client'
import { StrictMode } from 'react'
import { TrayPlayer } from './TrayPlayer'
import '../../src/styles/tokens.css'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <TrayPlayer />
  </StrictMode>
)
