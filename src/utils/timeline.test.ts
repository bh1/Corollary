import { describe, it, expect } from 'vitest'
import { buildTimelineMilestones, buildLifeEventMilestones, layoutTimeline, timelineText, type Milestone } from './timeline'
import { calcEarliestFIRE } from '../calc/engine'
import { DEF } from '../state/defaults'
import type { FireInputs } from '../types/index'

const CURRENT_YEAR = new Date().getFullYear()

const BASE: FireInputs = {
  ...DEF,
  currentYear: CURRENT_YEAR,
  p1Name: 'Alex',
  p1BirthYear: CURRENT_YEAR - 40,
  p1Age: 40,
  p1RetireAge: 65,
  p1LifeExp: 90,
  p1Salary: 120000,
  p1ContribRate: 0.15,
  p1Match: 0.04,
  p1Trad401kBalance: 400000,
  p1RothIraBalance: 150000,
  p1TaxableBalance: 200000,
  p1SS: 30000,
  p1SSAge: 67,
  p1HCCost: 12000,
  annualSpend: 70000,
  currentAnnualSpend: 70000,
  swr: 0.035,
  returnAccum: 0.07,
  returnRetire: 0.055,
  inflation: 0.03,
  p2Enabled: 0,
}

describe('buildTimelineMilestones', () => {
  it('always includes Today and Age 90 endpoints', () => {
    const earliestFIRE = calcEarliestFIRE(BASE)
    const m = buildTimelineMilestones({ p1Age: BASE.p1Age, p1RetireAge: BASE.p1RetireAge, earliestFIRE })
    expect(m[0]).toMatchObject({ label: 'Today', age: 40 })
    expect(m[m.length - 1]).toMatchObject({ sub: 'Age 90', age: 90 })
  })

  it('includes the planned retirement at p1RetireAge', () => {
    const m = buildTimelineMilestones({ p1Age: BASE.p1Age, p1RetireAge: BASE.p1RetireAge, earliestFIRE: null })
    expect(m.some(x => x.sub === 'Planned retirement' && x.age === 65)).toBe(true)
  })

  it('omits the can-retire age when it equals the planned retirement age', () => {
    const m = buildTimelineMilestones({ p1Age: BASE.p1Age, p1RetireAge: BASE.p1RetireAge, earliestFIRE: BASE.p1RetireAge })
    expect(m.some(x => x.sub.startsWith('Can retire'))).toBe(false)
  })

  it('labels the can-retire milestone with the success bar it is measured at', () => {
    const m = buildTimelineMilestones({ p1Age: BASE.p1Age, p1RetireAge: BASE.p1RetireAge, earliestFIRE: 58 })
    expect(m.find(x => x.sub === 'Can retire (85% success)')).toMatchObject({ age: 58, type: 'soon', navTab: 'fire' })
  })

  it('gives both partners’ retirements the retirement colour', () => {
    const m = buildTimelineMilestones({ p1Age: 50, p1RetireAge: 60, p2Age: 48, p2RetireAge: 61, p1Name: 'Alex', p2Name: 'Sam', earliestFIRE: null })
    expect(m.filter(x => /retires/.test(x.sub)).map(x => x.type)).toEqual(['soon', 'soon'])
  })

  it('is sorted by age', () => {
    const earliestFIRE = calcEarliestFIRE(BASE)
    const m = buildTimelineMilestones({ p1Age: BASE.p1Age, p1RetireAge: BASE.p1RetireAge, earliestFIRE })
    const ages = m.map(x => x.age)
    expect(ages).toEqual([...ages].sort((a, b) => a - b))
  })
})

describe('milestones already behind today', () => {
  const m = buildTimelineMilestones({ p1Age: 66, p1RetireAge: 62, p2Age: 64, p2RetireAge: 61, p1Name: 'Alex', p2Name: 'Sam', earliestFIRE: null })
  it('are worded in the past, with each person’s own age', () => {
    expect(m.find(x => x.sub === 'Alex retired')).toMatchObject({ age: 62, ownAge: 62 })
    expect(m.find(x => x.sub === 'Sam retired · age 61')).toMatchObject({ age: 63, ownAge: 61 })
    expect(buildTimelineMilestones({ p1Age: 66, p1RetireAge: 62, earliestFIRE: null }).some(x => x.sub === 'Retired')).toBe(true)
  })
  it('shows both partners when they retire in the same year', () => {
    const same = buildTimelineMilestones({ p1Age: 50, p1RetireAge: 60, p2Age: 48, p2RetireAge: 58, p1Name: 'Alex', p2Name: 'Sam', earliestFIRE: null })
    expect(same.filter(x => x.age === 60).map(x => x.sub).sort()).toEqual(['Alex retires', 'Sam retires · age 58'])
  })
  it('says a claimed benefit was claimed', () => {
    expect(buildLifeEventMilestones({ ...BASE, p1Age: 69 }).find(x => x.type === 'ss')?.sub).toBe('Alex claimed SS')
  })
})

describe('CoastFIRE milestone', () => {
  const at = (coastAge: number | null) => buildTimelineMilestones({
    p1Age: BASE.p1Age, p1RetireAge: BASE.p1RetireAge, earliestFIRE: null, coastAge,
  }).find(x => x.sub === 'CoastFIRE')

  it('marks the CoastFIRE age it is given, linked to the CoastFIRE tab', () => {
    expect(at(50)).toMatchObject({ age: 50, type: 'done', navTab: 'coast' })
  })

  it('omits the milestone when there is no coast age, or it is today or at/after retirement', () => {
    expect(at(null)).toBeUndefined()
    expect(at(BASE.p1Age)).toBeUndefined()
    expect(at(BASE.p1RetireAge)).toBeUndefined()
    expect(at(BASE.p1RetireAge + 3)).toBeUndefined()
  })
})

describe('buildLifeEventMilestones', () => {
  it('includes an SS claiming milestone at p1SSAge when p1SS is set', () => {
    const m = buildLifeEventMilestones(BASE)
    expect(m.some(x => x.type === 'ss' && x.age === BASE.p1SSAge && x.navTab === 'ssoptimizer')).toBe(true)
  })

  it('omits the SS milestone when p1SS is zero', () => {
    const m = buildLifeEventMilestones({ ...BASE, p1SS: 0 })
    expect(m.some(x => x.type === 'ss')).toBe(false)
  })

  it('includes an RMD milestone at age 75 for someone born in 1960 or later', () => {
    const I = { ...BASE, p1BirthYear: 1970, p1Age: CURRENT_YEAR - 1970 }
    const m = buildLifeEventMilestones(I)
    expect(m.some(x => x.type === 'rmd' && x.age === 75 && x.navTab === 'rmd')).toBe(true)
  })

  it('includes an RMD milestone at age 73 for someone born before 1960', () => {
    const I = { ...BASE, p1BirthYear: 1955, p1Age: CURRENT_YEAR - 1955 }
    const m = buildLifeEventMilestones(I)
    expect(m.some(x => x.type === 'rmd' && x.age === 73 && x.navTab === 'rmd')).toBe(true)
  })

  it('adds P2 SS and RMD milestones, expressed as P1-equivalent ages, when P2 is enabled', () => {
    const I: FireInputs = {
      ...BASE,
      p2Enabled: 1,
      p2Name: 'Sam',
      p2BirthYear: CURRENT_YEAR - 38,
      p2Age: 38,
      p2SS: 20000,
      p2SSAge: 67,
    }
    const m = buildLifeEventMilestones(I)
    // P2 is 2 years younger than P1 (40 vs 38), so P2 claiming SS at 67 lands at P1 age 69.
    expect(m.some(x => x.type === 'ss' && x.age === 69 && x.sub.includes('Sam'))).toBe(true)
    expect(m.some(x => x.type === 'rmd' && x.sub.includes('Sam'))).toBe(true)
  })

  it('omits P2 milestones when P2 is disabled', () => {
    const I: FireInputs = { ...BASE, p2Enabled: 0, p2SS: 20000, p2SSAge: 67, p2Age: 38 }
    const m = buildLifeEventMilestones(I)
    expect(m.some(x => x.sub.includes(I.p2Name || 'P2'))).toBe(false)
  })

  it('is sorted by age', () => {
    const I: FireInputs = { ...BASE, p2Enabled: 1, p2Name: 'Sam', p2BirthYear: CURRENT_YEAR - 38, p2Age: 38, p2SS: 20000, p2SSAge: 67 }
    const ages = buildLifeEventMilestones(I).map(x => x.age)
    expect(ages).toEqual([...ages].sort((a, b) => a - b))
  })
})

describe('milestone tips', () => {
  it('gives every milestone a hover explanation', () => {
    const m = [
      ...buildTimelineMilestones({
        p1Age: BASE.p1Age, p1RetireAge: BASE.p1RetireAge, p2Age: 38, p2RetireAge: 62, earliestFIRE: 58, coastAge: 50,
      }),
      ...buildLifeEventMilestones({ ...BASE, p2Enabled: 1, p2Age: 38, p2BirthYear: CURRENT_YEAR - 38, p2SS: 20000, p2SSAge: 67 }),
    ]
    expect(m.length).toBeGreaterThan(6)
    expect(m.filter(x => !x.tip).map(x => x.sub)).toEqual([])
  })
})

describe('layoutTimeline', () => {
  const at = (age: number, sub: string): Milestone => ({ label: `${age}`, sub, age, type: 'now' === sub ? 'now' : 'fire' })
  const busy = [at(30, 'now'), at(44, 'CoastFIRE'), at(61, 'Can retire (85% success)'), at(62, 'Morgan retires'), at(67, 'Morgan claims SS'), at(67, 'Casey claims SS'),
    at(75, 'Morgan starts required distributions'), at(75, 'Casey RMDs begin'), at(90, 'Age 90')]
  const box = (text: string, g: { x: number }) => [g.x, g.x + text.length * 7 + 5]

  it('puts milestones of the same age on one dot', () => {
    expect(layoutTimeline(busy, 30, 90, 900).groups.map(g => g.items.length)).toEqual([1, 1, 1, 1, 2, 2, 1])
  })

  it.each([480, 620, 900, 1200])('no two labels overlap, no line crosses a label and none runs past the edge at %d px', (width) => {
    const { groups } = layoutTimeline(busy, 30, 90, width)
    const labels = groups.flatMap(g => g.items.map((m, i) => ({ g, row: g.lane + i, span: box(timelineText(m), g) })))
    const bad: string[] = []
    for (const a of labels) if (a.span[1] > width) bad.push(`past the edge ${a.g.age}`)
    for (const a of labels) for (const b of labels) {
      if (a !== b && a.row === b.row && a.span[0] < b.span[1] && a.span[1] > b.span[0]) bad.push(`overlap ${a.g.age}/${b.g.age}`)
      if (a.g !== b.g && a.g.x > b.span[0] && a.g.x < b.span[1] && a.g.lane > b.row) bad.push(`line ${a.g.age} through ${b.g.age}`)
    }
    expect(bad).toEqual([])
  })
})
