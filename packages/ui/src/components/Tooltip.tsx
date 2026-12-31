import React, { useRef, useState, useCallback, useEffect } from 'react'
import ReactDOM from 'react-dom'

const GAP = 8
const MARGIN = 8
const HOVER_DELAY_MS = 250

const NO_BREAK_AFTER = new Set(['e.g.', 'i.e.', 'vs.', 'approx.', 'u.s.', 'no.', 'rev.', 'proc.', 'sec.'])
const SENTENCE_END = /[.!?][)"'\u201d\]]*\s+(?=[A-Z0-9$("'\u201c])/g

/** Splits tooltip copy into display lines: at explicit newlines, then at sentence ends.
 *  Chunks keep their trailing whitespace, so joining them returns the input exactly. */
export function splitTooltipText(text: string): string[] {
  const chunks: string[] = []
  for (const line of text.split(/(?<=\n)/)) {
    let start = 0
    for (const m of line.matchAll(SENTENCE_END)) {
      const end = (m.index ?? 0) + m[0].length
      const word = line.slice(start, m.index! + 1).match(/(\S+)$/)?.[1] ?? ''
      if (NO_BREAK_AFTER.has(word.toLowerCase()) || /^[A-Z]\.$/.test(word)) continue
      chunks.push(line.slice(start, end))
      start = end
    }
    if (start < line.length) chunks.push(line.slice(start))
  }
  return chunks
}

export interface TooltipProps {
  text: string
  children: React.ReactNode
  fitContent?: boolean
}

type Placed = { left: number; arrowLeft: number; below: boolean; vertical: { top: number } | { bottom: number } }

/** The visible box, placed over (or under) the thing it explains. The box is fixed-position and placed once, so
 *  anything that moves its anchor or takes focus away from the window closes it rather than leave it adrift. */
export function TooltipBox({ text, anchor, fitContent, onHide }: { text: string; anchor: DOMRect; fitContent?: boolean; onHide: () => void }): React.JSX.Element {
  const [placed, setPlaced] = useState<Placed | null>(null)

  useEffect(() => {
    window.addEventListener('scroll', onHide, true)
    window.addEventListener('blur', onHide)
    window.addEventListener('resize', onHide)
    return () => {
      window.removeEventListener('scroll', onHide, true)
      window.removeEventListener('blur', onHide)
      window.removeEventListener('resize', onHide)
    }
  }, [onHide])

  // Measure the rendered box (its width follows its text) and place it, keeping it on-screen.
  const boxRef = useCallback((el: HTMLSpanElement | null) => {
    if (!el || placed !== null) return
    const { width: boxW, height: boxH } = el.getBoundingClientRect()
    const r = anchor
    const vw = window.innerWidth
    const vh = window.innerHeight

    let left = r.left + r.width / 2 - boxW / 2
    left = Math.max(MARGIN, Math.min(left, vw - boxW - MARGIN))
    const arrowLeft = r.left + r.width / 2 - left

    const roomAbove = r.top - GAP - MARGIN
    const roomBelow = vh - r.bottom - GAP - MARGIN
    let vertical: Placed['vertical']
    let below: boolean
    if (roomAbove >= boxH) {
      vertical = { bottom: vh - (r.top - GAP) }
      below = false
    } else if (roomBelow >= boxH) {
      vertical = { top: r.bottom + GAP }
      below = true
    } else {
      vertical = { top: MARGIN }
      below = true
    }

    setPlaced({ left, arrowLeft, below, vertical })
  }, [placed, anchor])

  return ReactDOM.createPortal(
    <span
      ref={boxRef}
      role="tooltip"
      className={`tooltip-box${placed ? ` tooltip-box--visible${placed.below ? ' tooltip-box--below' : ''}` : ''}`}
      style={{
        ...(placed ? { ...placed.vertical, left: placed.left, '--arrow-left': `${placed.arrowLeft}px` } : { top: 0, left: 0 }),
        ...(fitContent ? { maxWidth: 'none', whiteSpace: 'nowrap' } : {}),
      } as unknown as React.CSSProperties}
    >
      {splitTooltipText(text).map((chunk, i) => <span key={i} className="tooltip-p">{chunk}</span>)}
    </span>,
    document.body,
  )
}

export function Tooltip({ text, children, fitContent }: TooltipProps): React.JSX.Element {
  const wrapRef = useRef<HTMLSpanElement>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const [anchor, setAnchor] = useState<DOMRect | null>(null)

  const open = useCallback(() => {
    if (wrapRef.current) setAnchor(wrapRef.current.getBoundingClientRect())
  }, [])

  const hide = useCallback(() => {
    clearTimeout(timer.current)
    setAnchor(null)
  }, [])

  const onEnter = useCallback(() => {
    clearTimeout(timer.current)
    timer.current = setTimeout(open, HOVER_DELAY_MS)
  }, [open])

  // A mouse click focuses the icon too; only keyboard focus should open the box, since
  // a click-focused icon would otherwise keep it open until focus moved elsewhere.
  const onFocus = useCallback((e: React.FocusEvent) => {
    if (e.target instanceof HTMLElement && e.target.matches(':focus-visible')) open()
  }, [open])

  useEffect(() => () => clearTimeout(timer.current), [])

  const isOpen = anchor !== null
  useEffect(() => {
    if (!isOpen) return
    const onKey = (e: KeyboardEvent): void => { if (e.key === 'Escape') hide() }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [isOpen, hide])

  return (
    <span
      ref={wrapRef}
      className="tooltip-wrap"
      onMouseEnter={onEnter}
      onMouseLeave={hide}
      onFocus={onFocus}
      onBlur={hide}
    >
      {children}
      {anchor && <TooltipBox text={text} anchor={anchor} fitContent={fitContent} onHide={hide} />}
    </span>
  )
}

export interface TipIconProps {
  text: string
  /** The icon explains the field beside it, which carries the same text through `useFieldTip`. It then stays out of the
   *  Tab order and out of the field's spoken name; the mouse still opens it. */
  inField?: boolean
}

export function TipIcon({ text, inField }: TipIconProps): React.JSX.Element {
  return (
    <Tooltip text={text}>
      {inField
        ? <span className="tooltip-ic" aria-hidden="true">ⓘ</span>
        : <span className="tooltip-ic" tabIndex={0} role="img" aria-label={text}>ⓘ</span>}
    </Tooltip>
  )
}
