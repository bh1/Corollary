import React, { useMemo } from 'react'
import type { TabProps } from '../types/index'
import { calcProjection, coastCrossing } from '../calc/engine'
import { TabDescription } from '../components/TabDescription'
import { CardTitle } from '../components/CardTitle'
import { TimelineSpine } from './dashboard/TimelineSpine'
import { buildTimelineMilestones, buildLifeEventMilestones, type Milestone } from '../utils/timeline'

export function Timeline({ inputs: I, onNav, earliestFire }: TabProps): React.JSX.Element {
  const p2on = I.p2Enabled !== 0

  const proj         = useMemo(() => calcProjection(I), [I])
  const coastAge     = useMemo(() => coastCrossing(I, proj, true)?.p1age ?? null, [I, proj])
  // A retired household has no earliest age to mark: nothing models going back to work.
  const earliestFIRE = earliestFire?.retired ? null : earliestFire?.age ?? null

  const p1Age = I.p1Age || 0
  const p1RetireAge = I.p1RetireAge

  const milestones = useMemo<Milestone[]>(() => {
    const fireMilestones = buildTimelineMilestones({
      p1Age,
      p1RetireAge,
      p2RetireAge: p2on ? I.p2RetireAge : undefined,
      p2Age: p2on ? (I.p2Age || 0) : undefined,
      p1Name: I.p1Name,
      p2Name: I.p2Name,
      earliestFIRE,
      coastAge,
    })
    const lifeEventMilestones = buildLifeEventMilestones(I)
    return [...fireMilestones, ...lifeEventMilestones].sort((a, b) => a.age - b.age)
  }, [I, p1Age, p1RetireAge, p2on, earliestFIRE, coastAge])

  const minAge = p1Age || 25
  const maxAge = 90

  return (
    <div>
      <TabDescription tab="timeline" />

      <div className="card sec">
        <CardTitle>Full plan timeline</CardTitle>
        <TimelineSpine milestones={milestones} minAge={minAge} maxAge={maxAge} onNav={onNav} />
      </div>

      <div className="card sec">
        <CardTitle>Milestone list</CardTitle>
        <div tabIndex={0} role="region" aria-label="Milestone list table" className="tw">
          <table>
            <thead>
              <tr>
                <th>Age</th>
                <th style={{ textAlign: 'left' }}>Milestone</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {milestones.map((m) => (
                <tr key={m.label + m.age + m.type + m.sub}>
                  <td>{m.age}</td>
                  <td style={{ textAlign: 'left' }}>{m.type === 'now' ? 'Today' : m.sub}</td>
                  <td>
                    {m.navTab && (
                      <button className="btn-link" onClick={() => onNav(m.navTab!)}>
                        View →
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}
