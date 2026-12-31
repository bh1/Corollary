import { describe, it, expect, vi, afterAll } from 'vitest'
import { renderToString } from 'react-dom/server'
import { createElement } from 'react'
import { Dashboard, buildFireHeroTips, buildAtRetirementTip } from './tabs/Dashboard'
import { calcBridgeAdjustedFireTarget, calcProjection, retirementRow } from './calc/engine'
import { buildAfterSSTargetTip, buildTargetTip } from './utils/targetText'
import { deriveAges, useInputsStore } from './state/store'
import { DEF, AVERAGE_COUPLE_PRESET } from './state/defaults'
import { calcEffectiveTaxRate } from './calc/tax'
import { fmtPct, fmt$, fmtApprox, fmtK, fmtWholePct } from './format/index'
import type { FireInputs, TabProps } from './types/index'

// Mirrors what App boots with after "Load sample scenario": the average-couple
// preset merged over defaults, plus the effectiveTaxRate field App grafts on.
const base = deriveAges({ ...DEF, ...AVERAGE_COUPLE_PRESET })
const fixture = { ...base, effectiveTaxRate: calcEffectiveTaxRate(base) }

const noop = () => {}
const props: TabProps = {
  inputs: fixture,
  update: noop,
  onNav: noop,
  reset: noop,
  onLaunchWizard: noop,
  loadPreset: noop,
}

// SemiGauge calls getCC() in its render body, which reads
// getComputedStyle(document.documentElement). That is the only synchronous DOM contact in
// the tree — charts build their config inside useEffect, which renderToString never runs.
const installShim = () => {
  vi.stubGlobal('document', { documentElement: {} })
  vi.stubGlobal('getComputedStyle', () => ({ getPropertyValue: () => '' }))
}

const coreOnly = (): typeof fixture => {
  const cy = new Date().getFullYear()
  const core = deriveAges({
    ...DEF,
    lastAnnualUpdateYear: cy,
    p1Name: 'Alex', p1BirthYear: cy - 45, p1RetireAge: 55, p1LifeExp: 90,
    p2Name: 'Sam', p2BirthYear: cy - 43, p2RetireAge: 57, p2LifeExp: 92,
    p1Salary: 110000, p2Salary: 70000, p1ContribRate: 0.1, p2ContribRate: 0.08,
    p1Trad401kBalance: 250000, p2Trad401kBalance: 120000,
    currentAnnualSpend: 80000, annualSpend: 80000, swr: 0.04,
  })
  return { ...core, effectiveTaxRate: calcEffectiveTaxRate(core) }
}

describe('Dashboard render smoke', () => {
  afterAll(() => {
    vi.unstubAllGlobals()
    expect(typeof document).toBe('undefined')
  })

  it('renders populated, currency-formatted balances without throwing', () => {
    installShim()
    const html = renderToString(createElement(Dashboard, { ...props }))

    expect(html).not.toMatch(/NaN|Infinity/)
    const now = calcProjection(fixture)[0]
    expect(now.p1Total).toBeGreaterThan(0)
    expect(html).toContain(fmtK(now.p1Total))
    expect(html).toContain(fmtK(now.p2Total))
  })

  it('renders under each Returns setting without throwing', async () => {
    installShim()
    const { setReturnModel } = await import('./state/returnModel')
    try {
      for (const model of ['historical', 'both'] as const) {
        setReturnModel(model)
        const html = renderToString(createElement(Dashboard, { ...props }))
        expect(html).not.toMatch(/NaN|Infinity/)
      }
    } finally {
      setReturnModel('assumed')
    }
  })

  it('gives no age the FIRE target is reached, which reads like a retirement age', () => {
    installShim()
    const text = renderToString(createElement(Dashboard, { ...props })).replace(/<[^>]+>/g, '|')
    expect(text).toContain('Funded today')
    expect(text).not.toMatch(/reached at \d/i)
  })

  it('shows how far past a target the plan is, not $0', () => {
    installShim()
    const text = (inputs: FireInputs) => renderToString(createElement(Dashboard, { ...props, inputs })).replace(/<[^>]+>/g, '|').replace(/\|+/g, '|')
    const retRow = retirementRow(calcProjection(fixture), fixture.p1RetireAge)
    expect(retRow.combined).toBeGreaterThan(retRow.fireTarget)
    expect(text(fixture)).toContain(`${fmtApprox(retRow.combined - retRow.fireTarget)}|Above target`)

    const rich = { ...fixture, p1Trad401kBalance: 2e7 }
    const now = calcProjection(rich)[0]
    const richText = text(rich)
    expect(richText).toContain(`${fmtApprox(now.combined - now.fireTarget)}|Above target`)
    expect(richText).not.toContain('|$0|Above target')
  })

  it('renders without throwing with plan alerts', () => {
    installShim()
    const html = renderToString(createElement(Dashboard, { ...props }))
    expect(html).not.toMatch(/NaN|Infinity/)
  })

  // renderToString reads the store's initial snapshot, so the seeded notice is set there too.
  it('mounts the figure update banner above the Needs attention box', () => {
    installShim()
    const initial = useInputsStore.getInitialState()
    const notice = { entries: [], ruleNotes: ['A rule changed.'], stateLine: null, vintage: 2099 }
    useInputsStore.setState({ figureNotice: notice })
    initial.figureNotice = notice
    try {
      const html = renderToString(createElement(Dashboard, { ...props, inputs: coreOnly() }))
      expect(html).toContain('Updated for 2099 tax figures')
      expect(html.indexOf('Updated for 2099 tax figures')).toBeLessThan(html.indexOf('plan-alerts'))
    } finally {
      initial.figureNotice = null
      useInputsStore.setState({ figureNotice: null })
    }
  })

  it('shows the per-person gap alert for a Core-only profile', () => {
    installShim()
    const inputs = coreOnly()
    const html = renderToString(createElement(Dashboard, { ...props, inputs }))
    expect(html).toContain('Still blank — Alex: Social Security and healthcare costs')
    expect(html).toContain('Sam: Social Security and healthcare costs')
    expect(html).toContain('Add Social Security →')
  })
})

// The hero's TipIcon tooltips only ever mount into document.body via a portal on hover/
// focus (see packages/ui/src/components/Tooltip.tsx), so their text never reaches a
// renderToString smoke test — buildFireHeroTips is tested directly instead, against a
// fixture whose returnStdDev/bequestTarget/life-expectancy values are deliberately
// non-default, so a regression back to a hardcoded "35-year retirement"-style string
// would fail this rather than pass silently for matching the default by coincidence.
describe('FIRE hero tooltip copy', () => {
  it('states the actual std dev, per-partner life expectancy, and "any money left" when no bequest target is set', () => {
    const { tipPlanSuccess } = buildFireHeroTips(fixture, true)
    expect(tipPlanSuccess).toContain(fmtPct(fixture.returnStdDev))
    expect(tipPlanSuccess).toContain(`${fixture.p1Name} to age ${fixture.p1LifeExp}`)
    expect(tipPlanSuccess).toContain(`${fixture.p2Name} to age ${fixture.p2LifeExp}`)
    expect(tipPlanSuccess).toContain('with any money left')
    expect(tipPlanSuccess).not.toMatch(/35-year|mean ~7%|std dev 12%/)
  })

  it('states the bequest target when one is set, and omits the partner clause when solo', () => {
    const soloBequest: typeof fixture = { ...fixture, p2Enabled: 0, returnStdDev: 0.16, bequestTarget: 250000 }
    const { tipPlanSuccess } = buildFireHeroTips(soloBequest, false)
    expect(tipPlanSuccess).toContain(fmtPct(0.16))
    expect(tipPlanSuccess).toContain(`at or above ${fmt$(250000)} (your bequest target)`)
    expect(tipPlanSuccess).not.toContain(`${fixture.p2Name} to age`)
  })

  it('ties the success rate to the age you can retire at only once that age is known', () => {
    expect(buildFireHeroTips(fixture, true).tipPlanSuccess).not.toContain('age you can retire at')
    expect(buildFireHeroTips(fixture, true, { age: null, successRate: null, rateBefore: null, plannedRate: null, iterations: 10000, threshold: 0.85 }).tipPlanSuccess).not.toContain('age you can retire at')
    const withAge = buildFireHeroTips(fixture, true, { age: 59, successRate: 0.889, rateBefore: 0.841, plannedRate: 0.971, iterations: 10000, threshold: 0.85 })
    expect(withAge.tipPlanSuccess).toContain('The age you can retire at, on this card and FIRE Summary, is the earliest where this same simulation reaches 85%: 59.')
  })

  it('explains the age you can retire at as the success bar', () => {
    const { tipYearsToFire } = buildFireHeroTips(fixture, true)
    expect(tipYearsToFire).toContain('at least 85% of 10,000 random market sequences')
    expect(tipYearsToFire).toContain('only the lower bound')
    expect(tipYearsToFire).toContain('This asks whether your plan survives, not when your portfolio reaches a FIRE target.')
  })

  it('quotes the rates around the earliest age once the search has resolved', () => {
    const { tipYearsToFire } = buildFireHeroTips(fixture, true, { age: 59, successRate: 0.889, rateBefore: 0.841, plannedRate: 0.971, iterations: 10000, threshold: 0.85 })
    expect(tipYearsToFire).toContain('At 59 it succeeds 89%; at 58 it drops to 84%.')
    expect(tipYearsToFire).toContain(`Your planned age ${fixture.p1RetireAge} succeeds 97%.`)
  })
})

describe('Dashboard funded target', () => {
  const proj = calcProjection(fixture)
  const now = proj[0]
  const retRow = retirementRow(proj, fixture.p1RetireAge)
  const html = (inputs: FireInputs = fixture, extra: Partial<TabProps> = {}) => {
    installShim()
    return renderToString(createElement(Dashboard, { ...props, inputs, ...extra })).replace(/<!-- -->/g, '')
  }

  it('measures today against today\'s target and retirement against that year\'s, and names the basis and rate', () => {
    const out = html()
    expect(out).toContain(`Funded today: ${fmtWholePct(now.pctFunded)} of the target, before Social Security`)
    expect(out).toContain(`Funded at retirement: ${fmtWholePct(retRow.pctFunded)} of the target, before Social Security`)
    expect(out).not.toMatch(/of the CoastFIRE number|LeanFIRE|FatFIRE/)
    expect(out).toContain('at a 4% withdrawal rate')
    expect(out).toContain(fmtApprox(now.fireTarget))
    expect(out).toContain('FIRE target today')
    expect(out).toContain(fmtApprox(retRow.fireTarget))
    expect(out).toContain(`FIRE target at ${fixture.p1RetireAge}`)
    expect(out).not.toContain('of the target, after Social Security')
  })

  it('keeps the FIRE target where it is when Social Security changes', () => {
    const targets = (out: string) => [now.fireTarget, retRow.fireTarget].map(t => out.split(`>${fmtApprox(t)}<`).length)
    const before = targets(html())
    expect(Math.min(...before)).toBeGreaterThan(1)
    expect(targets(html({ ...fixture, p1SS: 60_000, p2SS: 45_000, p1SSAge: 62 }))).toEqual(before)
    expect(targets(html({ ...fixture, p1SS: 0, p2SS: 0 }))).toEqual(before)
  })

  it('gives no verdict or years to goal under a funded gauge', () => {
    const earliestFire = { age: fixture.p1Age + 12, successRate: 0.9, rateBefore: 0.8, plannedRate: 0.95, iterations: 10000, threshold: 0.85 }
    expect(html(fixture, { earliestFire })).not.toMatch(/to goal|Already funded|Fully Funded|Getting Close|Early Stage|Funded of Goal|✓/i)
  })

  it('drops "at retirement" once Person 1 has retired, leaving one Funded today gauge', () => {
    const I = deriveAges({ ...DEF, ...AVERAGE_COUPLE_PRESET, p1BirthYear: new Date().getFullYear() - 67, p1RetireAge: 63 })
    const out = html({ ...I, effectiveTaxRate: calcEffectiveTaxRate(I) })
    expect(out).toContain('Funded today')
    expect(out).not.toMatch(/coastfire|(funded|portfolio) at retirement|at retirement (<|\()|→ .{0,40}at retire|target at \d/i)
  })

  it('the target tooltip works from the yearly need to the target the screen shows', () => {
    const today = buildTargetTip(fixture, now)
    expect(today).toContain('The portfolio needed today, before Social Security.')
    expect(today).toContain(`${fmtK(fixture.annualSpend)} of spending`)
    expect(today).toContain(`at a 4% withdrawal rate, is ${fmtK(now.fireTarget)}.`)
    expect(today).toContain('It counts no Social Security')
    const later = buildTargetTip(fixture, retRow)
    expect(later).toContain(`when ${fixture.p1Name} is ${fixture.p1RetireAge}, before Social Security`)
    expect(later).toContain(`is ${fmtK(retRow.fireTarget)}.`)
  })

  it('explains the separate line after Social Security from the yearly need', () => {
    const { target } = calcBridgeAdjustedFireTarget(fixture)
    const tip = buildAfterSSTargetTip(fixture)
    expect(tip).toContain(`when ${fixture.p1Name} retires at ${fixture.p1RetireAge}, after Social Security`)
    expect(tip).toContain(`for a target of ${fmtK(target)}`)
    expect(tip).toContain('It leaves out swings in returns')
    expect(buildAfterSSTargetTip({ ...fixture, p1SS: 1_000_000 })).toContain('Social Security covers the whole need')
    const retired = buildAfterSSTargetTip({ ...fixture, p1Age: 70, p2Age: 70, p1RetireAge: 65, p2RetireAge: 65 })
    expect(retired).toContain('The portfolio needed today')
    expect(retired).toContain('Nothing is added for the years before that.')
  })

  it('leaves a turned-off P2 out of the retirement tooltip', () => {
    expect(buildAtRetirementTip(fixture, true, retRow)).toContain(`${fixture.p2Name} `)
    expect(buildAtRetirementTip(fixture, false, retRow)).not.toContain(`${fixture.p2Name} `)
    expect(buildAtRetirementTip(fixture, true, retRow)).toContain(`= ${fmtK(retRow.combined)}`)
  })
})
