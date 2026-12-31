import React, { useLayoutEffect, useRef, useState } from 'react'
import { Tooltip } from '../../components/Tooltip'
import { LABEL_COLORS, layoutTimeline, timelineText, type Milestone } from '../../utils/timeline'

const LANE = 22
const TOP = 30

/** The milestones on one line. Those at the same age share a dot, and each label gets a row where it overlaps no other. */
export function TimelineSpine({ milestones, minAge, maxAge, onNav }: {
  milestones: Milestone[]
  minAge: number
  maxAge: number
  onNav?: (tab: string) => void
}): React.JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(640)
  useLayoutEffect(() => {
    const el = ref.current!
    const measure = () => { if (el.clientWidth) setWidth(el.clientWidth) }
    measure()
    // The card also narrows when the Tab inputs panel docks beside the tab, with no window resize.
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const { groups, lanes, axis } = layoutTimeline(milestones, minAge, maxAge, width)
  return (
    <div ref={ref} style={{ position: 'relative', height: TOP + lanes * LANE + 6, margin: '16px 8px 0' }}>
      <div className="timeline-line" style={{ top: 6, left: 0, width: axis }} />
      {groups.map(g => (
        <React.Fragment key={g.age}>
          <div style={{ position: 'absolute', left: g.x, top: 14, height: TOP - 14 + g.lane * LANE + 4, borderLeft: '1px solid var(--border2)' }} />
          <div className={`timeline-dot ${g.items[0].type}`} style={{ position: 'absolute', left: g.x, top: 0, transform: 'translateX(-50%)' }} />
          {g.items.map((m, i) => {
            const text = timelineText(m)
            const style: React.CSSProperties = { color: LABEL_COLORS[m.type] || 'var(--text3)', fontSize: 'var(--fs-sm)', fontWeight: 600, whiteSpace: 'nowrap' }
            const label = m.navTab && onNav
              ? <button className="btn-link" style={style} onClick={() => onNav(m.navTab!)}>{text}</button>
              : <span style={style}>{text}</span>
            return (
              <div key={text} style={{ position: 'absolute', top: TOP + (g.lane + i) * LANE, left: g.x + 5 }}>
                {m.tip ? <Tooltip text={m.tip}>{label}</Tooltip> : label}
              </div>
            )
          })}
        </React.Fragment>
      ))}
    </div>
  )
}
