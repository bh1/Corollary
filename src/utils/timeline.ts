import type { FireInputs } from '../types/index'
import { rmdStartAge } from '../calc/rmd'
import { MC_OK_THRESHOLD } from '../constants/financial'
import { BEFORE_SS } from './terms'

export const LABEL_COLORS: Record<string, string> = {
  now:     'var(--milestone-now)',
  done:    'var(--milestone-reached)',
  soon:    'var(--milestone-retire)',
  dim:     'var(--text3)',
  rmd:     'var(--milestone-rmd)',
  ss:      'var(--milestone-ss)',
}

export interface Milestone {
  age: number
  label: string
  sub: string
  type: string
  /** The owner's age at the event, when it belongs to one person; `age` is always on Person 1's axis. */
  ownAge?: number
  /** Tab id to jump to when this milestone is clicked (Timeline tab only). */
  navTab?: string
  /** Hover explanation of what the milestone marks. */
  tip?: string
}

export interface TimelineMilestoneInputs {
  p1Age: number
  p1RetireAge: number
  p2RetireAge?: number
  p2Age?: number
  p1Name?: string
  p2Name?: string
  earliestFIRE: number | null
  coastAge?: number | null
}

// Builds the milestone list shared by the compact Dashboard widget (FIRETimeline) and the
// full Timeline tab, so the two views can never drift out of sync with each other.
export function buildTimelineMilestones({
  p1Age,
  p1RetireAge,
  p2RetireAge,
  p2Age,
  p1Name,
  p2Name,
  earliestFIRE,
  coastAge,
}: TimelineMilestoneInputs): Milestone[] {
  const minAge = p1Age || 25
  const maxAge = 90


  const milestones: Milestone[] = []

  milestones.push({ age: minAge, label: 'Today', sub: `Age ${minAge}`, type: 'now', tip: 'Your current age. Everything to the right is projected.' })

  if (coastAge && coastAge > minAge && coastAge < p1RetireAge) {
    milestones.push({ age: coastAge, label: `${coastAge}`, sub: 'CoastFIRE', type: 'done', navTab: 'coast', tip: 'The earliest age at which your portfolio is large enough that growth alone, with no further contributions, reaches your FIRE target ' + BEFORE_SS + ' by your planned retirement age.' })
  }

  if (earliestFIRE !== null && earliestFIRE !== p1RetireAge) {
    const type = earliestFIRE <= p1RetireAge ? 'soon' : 'dim'
    milestones.push({ age: earliestFIRE, label: `${earliestFIRE}`, sub: `Can retire (${Math.round(MC_OK_THRESHOLD * 100)}% success)`, type, navTab: 'fire', tip: `The earliest retirement age that works in at least ${Math.round(MC_OK_THRESHOLD * 100)}% of simulated markets. It can fall before or after your planned retirement age.` })
  }

  const p1Past = p1RetireAge > 0 && p1RetireAge < minAge
  milestones.push({ age: p1RetireAge, label: `${p1RetireAge}`, ownAge: p1RetireAge, sub: p1Name && p2RetireAge ? `${p1Name} ${p1Past ? 'retired' : 'retires'}` : p1Past ? 'Retired' : 'Planned retirement', type: 'soon', tip: p1Past ? `The age ${p1Name || 'Person 1'} stopped working.` : `The age you set for ${p1Name || 'Person 1'} to stop working.` })

  if (p2RetireAge && p2Age) {
    const p2RetireP1Age = p1Age + (p2RetireAge - p2Age)
    milestones.push({ age: p2RetireP1Age, label: `${p2RetireP1Age}`, ownAge: p2RetireAge, sub: `${p2Name || 'Person 2'} ${p2RetireAge < p2Age ? 'retired' : 'retires'} · age ${p2RetireAge}`, type: 'soon', tip: `When the second partner ${p2RetireAge < p2Age ? 'stopped' : 'stops'} working, placed on ${p1Name || 'Person 1'}'s age axis.` })
  }

  milestones.push({ age: maxAge, label: `${maxAge}`, sub: 'Age 90', type: 'dim', tip: "The right edge of the timeline, shown for scale. The plan itself runs to each person's life expectancy." })

  return milestones.sort((a, b) => a.age - b.age)
}

export const timelineText = (m: Milestone): string =>
  m.type === 'now' ? `Today · ${m.sub.toLowerCase()}` : /^Age \d+$/.test(m.sub) ? m.sub : `${m.label} ${m.sub.replace(` · age ${m.age}`, '')}`

export interface TimelineGroup { age: number; x: number; lane: number; items: Milestone[] }

const CHAR_PX = 7.4

/** Groups milestones by age and gives each group a first row so no two labels overlap. Every label runs right from its
 *  dot, below any later one it reaches, so no line crosses a label. The axis is shortened until the last ones fit. */
export function layoutTimeline(milestones: readonly Milestone[], minAge: number, maxAge: number, width: number): { groups: TimelineGroup[]; lanes: number; axis: number } {
  const span = Math.max(1, maxAge - minAge)
  const byAge = new Map<number, Milestone[]>()
  for (const m of milestones) byAge.set(m.age, [...(byAge.get(m.age) ?? []), m])
  const sized = [...byAge].sort(([a], [b]) => a - b).map(([age, items]) => ({
    age, items, at: Math.max(0, Math.min(1, (age - minAge) / span)),
    size: Math.max(...items.map(m => timelineText(m).length)) * CHAR_PX + 14,
  }))
  const axis = Math.max(width / 2, Math.min(width, ...sized.filter(g => g.at > 0).map(g => (width - g.size) / g.at)))
  const groups: TimelineGroup[] = sized.map(({ age, items, at }) => ({ age, items, x: at * axis, lane: 0 }))
  for (let i = groups.length - 2; i >= 0; i--) {
    const reached = groups.slice(i + 1).filter(g => g.x < groups[i].x + sized[i].size)
    groups[i].lane = Math.max(0, ...reached.map(g => g.lane + g.items.length))
  }
  return { groups, axis, lanes: Math.max(1, ...groups.map(g => g.lane + g.items.length)) }
}

// SS claiming age and RMD start age, expressed as P1-age milestones — kept separate from
// buildTimelineMilestones since the compact Dashboard widget doesn't surface them, only the
// full Timeline tab does.
export function buildLifeEventMilestones(I: FireInputs): Milestone[] {
  const p1Age = I.p1Age || 0
  const p2on = I.p2Enabled !== 0
  const milestones: Milestone[] = []

  if (I.p1SS > 0 && I.p1SSAge) {
    milestones.push({ age: I.p1SSAge, label: `${I.p1SSAge}`, ownAge: I.p1SSAge, sub: `${I.p1Name || 'P1'} ${I.p1SSAge < p1Age ? 'claimed' : 'claims'} SS`, type: 'ss', navTab: 'ssoptimizer', tip: I.p1SSAge < p1Age ? 'The age you started collecting Social Security.' : 'The age you plan to start collecting Social Security. Claiming later raises the monthly benefit.' })
  }
  if (p2on && I.p2SS > 0 && I.p2SSAge && I.p2Age) {
    const p2ClaimP1Age = p1Age + (I.p2SSAge - I.p2Age)
    milestones.push({ age: p2ClaimP1Age, label: `${p2ClaimP1Age}`, ownAge: I.p2SSAge, sub: `${I.p2Name || 'P2'} ${I.p2SSAge < I.p2Age ? 'claimed' : 'claims'} SS · age ${I.p2SSAge}`, type: 'ss', navTab: 'ssoptimizer', tip: `The age this partner ${I.p2SSAge < I.p2Age ? 'started' : 'plans to start'} collecting Social Security, placed on ${I.p1Name || 'Person 1'}'s age axis.` })
  }

  const p1RmdAge = rmdStartAge(I.p1BirthYear)
  milestones.push({ age: p1RmdAge, label: `${p1RmdAge}`, ownAge: p1RmdAge, sub: `${I.p1Name || 'P1'} RMDs ${p1RmdAge < p1Age ? 'began' : 'begin'}`, type: 'rmd', navTab: 'rmd', tip: 'Required minimum distributions begin. The IRS requires yearly withdrawals from pre-tax accounts from this age, set by birth year.' })

  if (p2on && I.p2Age) {
    const p2RmdAge = rmdStartAge(I.p2BirthYear)
    const p2RmdP1Age = p1Age + (p2RmdAge - I.p2Age)
    milestones.push({ age: p2RmdP1Age, label: `${p2RmdP1Age}`, ownAge: p2RmdAge, sub: `${I.p2Name || 'P2'} RMDs ${p2RmdAge < I.p2Age ? 'began' : 'begin'} · age ${p2RmdAge}`, type: 'rmd', navTab: 'rmd', tip: `Required minimum distributions begin for this partner, placed on ${I.p1Name || 'Person 1'}'s age axis.` })
  }

  return milestones.sort((a, b) => a.age - b.age)
}
