import React, { useEffect, useRef, useState } from 'react'
import { useTrace } from '../trace/TraceContext'
import { TABS_USING_RETURNS, useReturnModel, type ReturnModel } from '../state/returnModel'

const OPTIONS: { id: ReturnModel; label: string; desc: string }[] = [
  { id: 'assumed', label: 'Assumed returns', desc: 'Your return, inflation and volatility inputs, random draws.' },
  { id: 'historical', label: 'Historical returns', desc: 'US S&P 500 real returns 1872–2025, 5-year blocks. An upper bound: all stocks.' },
  { id: 'both', label: 'Show both', desc: 'Every plan success rate becomes a range, assumed to historical.' },
]

const CHIP_TEXT: Record<ReturnModel, string> = { assumed: 'Assumed', historical: 'Historical', both: 'Both' }

export function ReturnModelChip({ tab }: { tab: string }): React.JSX.Element {
  // The open Tab inputs panel shows a success rate beside any tab.
  const panelOpen = !!useTrace()?.inputsOpen
  const used = panelOpen || TABS_USING_RETURNS.has(tab)
  const [model, setModel] = useReturnModel()
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const chipRef = useRef<HTMLButtonElement>(null)
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([])

  useEffect(() => {
    if (!open) return
    function onDown(e: MouseEvent) {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false)
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') { setOpen(false); chipRef.current?.focus() }
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  useEffect(() => {
    if (open) itemRefs.current[OPTIONS.findIndex(o => o.id === model)]?.focus()
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps

  function onItemKey(e: React.KeyboardEvent, i: number) {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    e.preventDefault()
    const next = (i + (e.key === 'ArrowDown' ? 1 : OPTIONS.length - 1)) % OPTIONS.length
    itemRefs.current[next]?.focus()
  }

  return (
    <div className="return-model" ref={rootRef}>
      <button
        ref={chipRef}
        type="button"
        className={`return-model-chip ${used ? model : 'unused'}`}
        title={used ? undefined : 'Nothing on this tab changes with this choice'}
        data-tour="topbar-returns"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen(o => !o)}
      >
        Returns: {CHIP_TEXT[model]} ▾
      </button>
      {open && (
        <div className="return-model-menu" role="menu" aria-label="Returns">
          {OPTIONS.map((o, i) => (
            <button
              key={o.id}
              ref={el => { itemRefs.current[i] = el }}
              type="button"
              role="menuitemradio"
              aria-checked={model === o.id}
              className={`return-model-item ${o.id}${model === o.id ? ' on' : ''}`}
              onClick={() => { setModel(o.id); setOpen(false); chipRef.current?.focus() }}
              onKeyDown={e => onItemKey(e, i)}
            >
              <span className="return-model-dot" aria-hidden="true" />
              <span className="return-model-item-text">
                <span className="return-model-item-title">{o.label}</span>
                <span className="return-model-item-desc">{o.desc}</span>
              </span>
            </button>
          ))}
          <div className="return-model-foot">
            Sets the default for every tab that shows a plan success rate; Compare can override it per plan. The Plan Summary PDF is unchanged and stays on assumed returns. Kept as an app preference.
          </div>
        </div>
      )}
    </div>
  )
}

export function ReturnModelBanner({ hidden = false }: { hidden?: boolean }): React.JSX.Element | null {
  const [model, setModel] = useReturnModel()
  if (model === 'assumed' || hidden) return null
  return (
    <div className="return-model-banner" role="status">
      <span>
        {model === 'historical'
          ? 'Historical returns are on. Plan success rates and the age you can retire at on the Dashboard, Compare, What-If and the risk tabs use US stock history (1872–2025, all stocks). The FIRE Summary and Timeline still use assumed returns.'
          : 'Showing both models. Ranges run from your return and inflation inputs to US stock history, which is an upper bound.'}
      </span>
      <button type="button" onClick={() => setModel('assumed')}>Back to assumed</button>
    </div>
  )
}
