import { loadRegionalLanguage } from './web/siteLocale'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './i18n'
import './web/tokens.css'
import App from './mvp/MvpApp.tsx'
import { ErrorBoundary } from './components/ErrorBoundary.tsx'
import { ToastProvider } from './components/ToastProvider.tsx'
import { AntdProvider } from './components/AntdProvider.tsx'

void loadRegionalLanguage(true).then(() => createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <ToastProvider>
        <AntdProvider>
          <App />
        </AntdProvider>
      </ToastProvider>
    </ErrorBoundary>
  </StrictMode>,
))
