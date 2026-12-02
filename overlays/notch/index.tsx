import { createRoot } from 'react-dom/client'
import { StrictMode } from 'react'
import { Notch } from './Notch'
import '../../src/styles/tokens.css'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Notch />
  </StrictMode>
)
