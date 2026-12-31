import React from 'react'
import { useInputsStore, flushPendingSave } from '../state/store'
import { replacePlan } from '../state/replacePlan'
import { DEF } from '../state/defaults'
import { storage } from '../state/storage'

interface State {
  error: string | null
  notice: string | null
  confirmingReset: boolean
  /** The first try could not keep a copy; the next one resets without it. */
  copyFailed: boolean
}

// The last line of defence: a render error in the shell or an overlay (anything the per-tab
// boundary doesn't wrap) would otherwise leave a blank window, and the saved plan reloads on
// every launch. This keeps the plan reachable so the user can get it out or start clean.
export class AppErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  state: State = { error: null, notice: null, confirmingReset: false, copyFailed: false }

  static getDerivedStateFromError(error: unknown): State {
    return { error: error instanceof Error ? error.message : String(error), notice: null, confirmingReset: false, copyFailed: false }
  }

  private exportPlan = async () => {
    try {
      const json = JSON.stringify(useInputsStore.getState().inputs, null, 2)
      await storage.exportTextFile(json, `corollary-${new Date().toISOString().slice(0, 10)}.json`, { name: 'JSON', extensions: ['json'] })
      this.setState({ notice: 'Plan exported.' })
    } catch {
      this.setState({ notice: 'Could not export the plan.' })
    }
  }

  private resetPlan = async () => {
    if (this.state.copyFailed) useInputsStore.getState().reset()
    else {
      try {
        await replacePlan({ ...DEF }, 'All inputs reset to defaults')
      } catch {
        this.setState({ copyFailed: true, notice: 'A copy of your plan could not be kept, so nothing was reset. Export it first, or reset without a copy.' })
        return
      }
    }
    await flushPendingSave()
    window.location.reload()
  }

  render() {
    if (this.state.error === null) return this.props.children
    return (
      <div role="alert" style={{ padding: '3rem 2rem', maxWidth: 560, margin: '0 auto', textAlign: 'center' }}>
        <h2 style={{ marginBottom: '0.5rem' }}>Corollary hit an unexpected error</h2>
        <p style={{ color: 'var(--text3)', fontFamily: 'var(--mono)', fontSize: '0.85em', marginBottom: '1.5rem' }}>{this.state.error}</p>
        <div style={{ display: 'flex', gap: '0.75rem', justifyContent: 'center', flexWrap: 'wrap' }}>
          <button onClick={() => window.location.reload()}>Reload</button>
          <button onClick={this.exportPlan}>Export my plan</button>
          <button onClick={() => this.setState({ confirmingReset: true })}>Reset to defaults</button>
        </div>
        {this.state.confirmingReset && (
          <div role="alertdialog" aria-label="Confirm the reset" style={{ marginTop: '1rem' }}>
            <p style={{ marginBottom: '0.75rem' }}>Reset every input to the defaults? A copy of your plan is kept in the app-data folder first.</p>
            <div style={{ display: 'flex', gap: '0.75rem', justifyContent: 'center' }}>
              <button onClick={this.resetPlan}>{this.state.copyFailed ? 'Reset without a copy' : 'Yes, reset'}</button>
              <button onClick={() => this.setState({ confirmingReset: false })}>Cancel</button>
            </div>
          </div>
        )}
        {this.state.notice && <p role="status" style={{ marginTop: '1rem' }}>{this.state.notice}</p>}
      </div>
    )
  }
}
