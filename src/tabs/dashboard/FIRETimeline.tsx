import React from 'react'
import { buildTimelineMilestones } from '../../utils/timeline'
import { TimelineSpine } from './TimelineSpine'
import { CardTitle } from '../../components/CardTitle'

interface FIRETimelineProps {
  p1Age: number
  p1RetireAge: number
  p2RetireAge?: number
  p2Age?: number
  p1Name?: string
  p2Name?: string
  earliestFIRE: number | null
  coastAge?: number | null
  onViewFullTimeline?: () => void
}

export function FIRETimeline({ p1Age, p1RetireAge, p2RetireAge, p2Age, p1Name, p2Name, earliestFIRE, coastAge, onViewFullTimeline }: FIRETimelineProps): React.JSX.Element {
  const minAge = p1Age || 25
  const maxAge = 90

  const sorted = buildTimelineMilestones({ p1Age, p1RetireAge, p2RetireAge, p2Age, p1Name, p2Name, earliestFIRE, coastAge })

  return (
    <div className="card">
      <CardTitle style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}
        tip={`${p1RetireAge > 0 && p1Age >= p1RetireAge ? 'Your retirement ages on one line from today to age 90.' : 'Key ages in your plan on one line from today to age 90: CoastFIRE, the earliest age you can retire at and planned retirement.'} Hover a dot for what it marks.`}
        extra={onViewFullTimeline && (
          <button className="btn-link" onClick={onViewFullTimeline} style={{ fontSize: 12 }}>
            View full timeline →
          </button>
        )}>
        FIRE Milestone Timeline
      </CardTitle>
      <TimelineSpine milestones={sorted} minAge={minAge} maxAge={maxAge} />
    </div>
  )
}
