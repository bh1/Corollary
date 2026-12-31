import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react'
import { onPlanReplaced } from '../state/planReplaced'

/** How long a restored position is held while charts and simulated results are still growing the page. */
const HOLD_MS = 3000

/**
 * Each tab opens at the top, or where the user left it. Runs when the new tab is on screen, not on the click.
 * `linked` means the visit is a jump to a field, section or Glossary entry, which does its own scrolling.
 */
export function useTabScroll(ref: RefObject<HTMLElement | null>, route: string, linked: boolean): void {
  const saved = useRef(new Map<string, number>())
  const linkedRef = useRef(linked)
  useLayoutEffect(() => { linkedRef.current = linked }, [linked])

  useEffect(() => onPlanReplaced(() => saved.current.clear()), [])

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const positions = saved.current
    const want = linkedRef.current ? 0 : positions.get(route) ?? 0
    el.scrollTop = want

    let holding = want > 0
    let frame = 0
    const until = performance.now() + HOLD_MS
    let height = el.scrollHeight
    let at = el.scrollTop
    const hold = () => {
      // Moved while the page kept its height: that was the user (or a link), so they win.
      const moved = el.scrollHeight === height && Math.abs(el.scrollTop - at) > 1
      if (moved || performance.now() > until) {
        holding = false
        positions.set(route, el.scrollTop)
        return
      }
      if (Math.abs(el.scrollTop - want) > 1) el.scrollTop = want
      height = el.scrollHeight
      at = el.scrollTop
      frame = requestAnimationFrame(hold)
    }
    if (holding) frame = requestAnimationFrame(hold)

    const onScroll = () => { if (!holding) positions.set(route, el.scrollTop) }
    el.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      cancelAnimationFrame(frame)
      el.removeEventListener('scroll', onScroll)
    }
  }, [ref, route])
}
