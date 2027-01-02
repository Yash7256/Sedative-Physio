import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClientProvider } from '@tanstack/react-query'
import { BrowserRouter } from 'react-router-dom'
import { ClerkProvider } from '@clerk/clerk-react'
import { AuthProvider } from './lib/auth.tsx'
import { createQueryClient } from './lib/queryClient.ts'
import './lib/posthog.ts'
import './index.css'
import App from './App.tsx'

const publishableKey = import.meta.env.VITE_CLERK_PUBLISHABLE_KEY
const queryClient = createQueryClient()

// ClerkProvider sits inside the query client and outside the auth context; its
// `publishableKey` is passed explicitly rather than relying on Clerk's own env
// lookup, which expects a different variable name and would silently fall back
// to a broken default here.
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <ClerkProvider publishableKey={publishableKey}>
        <BrowserRouter>
          <AuthProvider>
            <App />
          </AuthProvider>
        </BrowserRouter>
      </ClerkProvider>
    </QueryClientProvider>
  </StrictMode>,
)
