import { ActionButton } from './GlassControls'
import { Component, type ErrorInfo, type ReactNode } from 'react'
import i18n from '../i18n'

interface Props {
  children: ReactNode
}
interface State {
  failed: boolean
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { failed: false }

  static getDerivedStateFromError(): State {
    return { failed: true }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('UI boundary caught an error', error.name, info.componentStack)
  }

  render() {
    if (this.state.failed) {
      return (
        <main className="fatal-state">
          <h1>{i18n.t('errors.startup')}</h1>
          <p>{i18n.t('errors.unknown')}</p>
          <ActionButton
            className="button button-primary"
            type="button"
            onClick={() => window.location.reload()}
          >
            {i18n.t('common.retry')}
          </ActionButton>
        </main>
      )
    }
    return this.props.children
  }
}
