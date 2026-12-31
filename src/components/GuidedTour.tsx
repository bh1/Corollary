import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { visibleTourSteps, type TourStep } from './tourSteps'
import { CloseButton } from './Dialog'
import { useDialogFocus } from '../hooks/useDialogFocus'

export interface Box { left: number; top: number; width: number; height: number }
export interface TilePlacement { left: number; top: number; side: 'left' | 'top' | 'bottom' | null; offset: number }

const GAP = 14
const MARGIN = 12
const NUB_INSET = 18
const SPOT_PAD = 5
const RETRY_MS = 100
const MAX_RETRIES = 15

const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v))

// Pure so it can be tested without a layout engine: picks the first side that fits, then clamps to the viewport.
export function placeTile(
  target: Box | null,
  tile: { width: number; height: number },
  view: { width: number; height: number },
  prefer: 'right' | 'below' = 'right',
): TilePlacement {
  if (!target) return { left: (view.width - tile.width) / 2, top: (view.height - tile.height) / 2, side: null, offset: 0 }
  const cx = target.left + target.width / 2
  const cy = target.top + target.height / 2
  const right = target.left + target.width + GAP
  const below = target.top + target.height + GAP
  const above = target.top - GAP - tile.height
  const fits = {
    right: right + tile.width <= view.width - MARGIN,
    below: below + tile.height <= view.height - MARGIN,
    above: above >= MARGIN,
  }
  const order = prefer === 'right' ? (['right', 'below', 'above'] as const) : (['below', 'right', 'above'] as const)
  const side = order.find(s => fits[s])
  if (!side) {
    return {
      left: clamp(cx - tile.width / 2, MARGIN, view.width - tile.width - MARGIN),
      top: clamp(cy - tile.height / 2, MARGIN, view.height - tile.height - MARGIN),
      side: null,
      offset: 0,
    }
  }
  if (side === 'right') {
    const top = clamp(cy - tile.height / 2, MARGIN, view.height - tile.height - MARGIN)
    return { left: right, top, side: 'left', offset: clamp(cy - top, NUB_INSET, tile.height - NUB_INSET) }
  }
  const left = clamp(cx - tile.width / 2, MARGIN, view.width - tile.width - MARGIN)
  const offset = clamp(cx - left, NUB_INSET, tile.width - NUB_INSET)
  return side === 'below'
    ? { left, top: below, side: 'top', offset }
    : { left, top: above, side: 'bottom', offset }
}

function findTarget(step: TourStep): HTMLElement | null {
  for (const id of step.targets ?? []) {
    const el = document.querySelector<HTMLElement>(`[data-tour="${id}"]`)
    if (el) return el
  }
  return null
}

export function GuidedTour({ onClose }: { onClose: () => void }): React.JSX.Element {
  const steps = useMemo(() => visibleTourSteps(), [])
  const [idx, setIdx] = useState(0)
  const [box, setBox] = useState<Box | null>(null)
  const [place, setPlace] = useState<TilePlacement>({ left: 0, top: 0, side: null, offset: 0 })
  const { ref: tileRef } = useDialogFocus<HTMLDivElement>()
  const nextRef = useRef<HTMLButtonElement>(null)
  const savedScroll = useRef(new Map<Element, number>())
  const step = steps[idx]
  const last = idx === steps.length - 1

  const measure = useCallback((): boolean => {
    const el = findTarget(step)
    if (!el) { setBox(null); return false }
    const r = el.getBoundingClientRect()
    setBox({ left: r.left - SPOT_PAD, top: r.top - SPOT_PAD, width: r.width + SPOT_PAD * 2, height: r.height + SPOT_PAD * 2 })
    return true
  }, [step])

  // The Dashboard is a lazy chunk, so an anchor can arrive a moment after the tour opens: retry briefly, then fall back to a centered tile.
  useEffect(() => {
    let tries = 0
    let timer: number | undefined
    const tick = () => {
      const el = findTarget(step)
      if (el) {
        const r = el.getBoundingClientRect()
        const inView = r.top >= 0 && r.left >= 0 && r.bottom <= window.innerHeight && r.right <= window.innerWidth
        // A target taller than the window (the sidebar nav) is spotlit as it is: scrolling it would only move the app under the tour.
        if (!inView && r.height < window.innerHeight) {
          for (let a: Element | null = el.parentElement; a; a = a.parentElement) {
            if (!savedScroll.current.has(a)) savedScroll.current.set(a, a.scrollTop)
          }
          el.scrollIntoView?.({ block: 'center', inline: 'nearest' })
        }
        measure()
        return
      }
      setBox(null)
      if (step.targets?.length && tries++ < MAX_RETRIES) timer = window.setTimeout(tick, RETRY_MS)
    }
    tick()
    return () => window.clearTimeout(timer)
  }, [step, measure])

  useEffect(() => {
    const onChange = () => { measure() }
    window.addEventListener('resize', onChange)
    window.addEventListener('scroll', onChange, true)
    return () => {
      window.removeEventListener('resize', onChange)
      window.removeEventListener('scroll', onChange, true)
    }
  }, [measure])

  useLayoutEffect(() => {
    const t = tileRef.current
    const size = { width: t?.offsetWidth ?? 0, height: t?.offsetHeight ?? 0 }
    setPlace(placeTile(box, size, { width: window.innerWidth, height: window.innerHeight }, step.place))
  }, [box, step, tileRef])

  const goNext = useCallback(() => {
    if (idx >= steps.length - 1) onClose()
    else setIdx(idx + 1)
  }, [idx, steps.length, onClose])
  const goBack = useCallback(() => setIdx(i => Math.max(0, i - 1)), [])

  useEffect(() => { nextRef.current?.focus() }, [idx])

  // Scrolling a target into view moves the app under the tour; closing puts every scrolled container back.
  useEffect(() => {
    const saved = savedScroll.current
    return () => { saved.forEach((top, el) => { el.scrollTop = top }) }
  }, [])

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === 'ArrowRight') { e.preventDefault(); goNext() }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); goBack() }
      else if (e.key === 'Escape') onClose()
      else if (e.key === 'Tab') {
        const focusable = Array.from(tileRef.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [])
        if (focusable.length === 0) return
        e.preventDefault()
        const i = focusable.indexOf(document.activeElement as HTMLButtonElement)
        const n = e.shiftKey ? (i <= 0 ? focusable.length - 1 : i - 1) : (i === focusable.length - 1 ? 0 : i + 1)
        focusable[n].focus()
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [goNext, goBack, onClose, tileRef])

  return createPortal(
    <div className="tour-layer">
      <div
        className={`tour-spot${box ? '' : ' tour-spot-none'}`}
        style={box ? { left: box.left, top: box.top, width: box.width, height: box.height } : { left: '50%', top: '50%', width: 0, height: 0 }}
      />
      <div
        ref={tileRef}
        className="tour-tile"
        role="dialog"
        aria-modal="true"
        aria-labelledby="tour-title"
        data-side={place.side ?? undefined}
        style={{ left: place.left, top: place.top, '--off': `${place.offset}px` } as React.CSSProperties}
      >
        <span className="tour-nub" />
        <div className="tour-top">
          <span className="tour-count">{idx + 1} of {steps.length}</span>
          <CloseButton onClick={onClose} label="Close tour" />
        </div>
        <h3 id="tour-title" className="tour-title">{step.title}</h3>
        <p className="tour-body">{step.body}</p>
        <div className="tour-foot">
          <div className="tour-dots" aria-hidden="true">
            {steps.map((s, i) => <span key={s.id} className={`wz-dot${i < idx ? ' done' : i === idx ? ' active' : ''}`} />)}
          </div>
          <div className="tour-btns">
            <button type="button" className="btn" aria-label="Back" onClick={goBack} disabled={idx === 0}>←</button>
            <button type="button" className="btn primary" ref={nextRef} onClick={goNext}>{last ? 'Finish' : 'Next →'}</button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  )
}
