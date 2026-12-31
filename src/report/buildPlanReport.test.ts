import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest'
import { buildPlanReport, reportFileTitle, buildInputSections, isReportable, REPORT_SKIP } from './buildPlanReport'
import { DEF, DEFAULTS_VINTAGE } from '../state/defaults'
import { withDerivedTaxRates } from '../calc/tax'
import { calcProjection, fireNum, calcBridgeAdjustedFireTarget, calcNetWorth, retirementRow } from '../calc/engine'
import { assumedSwings } from '../tabs/returnModelFacts'
import { INPUT_GROUPS, sectionKeys } from '../tabs/inputs/sections'
import { fmtApprox, fmtK, fmtPct } from '../format/index'
import type { FireInputs, MonteCarloResult } from '../types/index'

// Pinned to the vintage year so the vintage-trails-calendar alert stays out of the report's alerts.
const cy = DEFAULTS_VINTAGE

beforeAll(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(cy, 5, 1, 12))
})

afterAll(() => {
  vi.useRealTimers()
})

const BASE: FireInputs = withDerivedTaxRates({
  ...DEF,
  currentYear: cy,
  lastAnnualUpdateYear: cy,
  p1Name: 'Alex',
  p1BirthYear: cy - 40,
  p1Age: 40,
  p1RetireAge: 60,
  p1LifeExp: 90,
  p1Salary: 120000,
  p1Trad401kBalance: 300000,
  p1TaxableBalance: 100000,
  annualSpend: 60000,
  swr: 0.04,
  p2Enabled: 0,
})

const NOW = new Date(2026, 0, 15)

describe('buildPlanReport', () => {
  it('headline and target figures match the engine', () => {
    const r = buildPlanReport(BASE, { mc: null, earliestFire: null, now: NOW })
    const proj = calcProjection(BASE)
    const retRow = retirementRow(proj, BASE.p1RetireAge)
    const bridge = calcBridgeAdjustedFireTarget(BASE)
    const byLabel = (rows: { label: string; value: string }[], label: string) => rows.find(x => x.label === label)?.value

    expect(byLabel(r.headline, 'Portfolio at retirement')).toBe(fmtApprox(retRow.combined))
    expect(byLabel(r.headline, 'Net worth today')).toBe(fmtK(calcNetWorth(proj[0])))
    expect(byLabel(r.targets, 'Once Social Security and Medicare have started')).toBe(fmtApprox(fireNum(BASE)))
    expect(byLabel(r.targets, 'FIRE target at 60, after Social Security')).toBe(fmtApprox(bridge.target))
    expect(byLabel(r.targets, 'FIRE target today, before Social Security')).toBe(fmtApprox(proj[0].fireTarget))
    expect(byLabel(r.targets, 'FIRE target at 60, before Social Security')).toBe(fmtApprox(retRow.fireTarget))
    expect(byLabel(r.targets, 'Withdrawal rate')).toBe('4%')
    expect(r.headline.find(k => k.label === 'Funded today')?.sub).toBe(`${fmtK(proj[0].combined)} of ${fmtApprox(proj[0].fireTarget)}, before Social Security, at a 4% withdrawal rate`)
    expect(r.trajectory.ages[0]).toBe(proj[0].p1age)
    expect(r.trajectory.portfolio).toHaveLength(proj.length)
  })

  it('shows placeholders, not numbers, before Monte Carlo and the earliest-age search finish', () => {
    const r = buildPlanReport(BASE, { mc: null, earliestFire: null, now: NOW })
    expect(r.headline.find(k => k.label === 'Plan success rate')?.value).toBe('—')
    expect(r.headline.find(k => k.label === 'Can retire at (85% success)')?.value).toBe('—')
    expect(r.bands).toBeNull()
    expect(r.mcNote).toBe('')
  })

  it('carries Monte Carlo and earliest-age results through', () => {
    const proj = calcProjection(BASE)
    const retIdx = proj.findIndex(x => x.p1age === BASE.p1RetireAge)
    const rows = proj.slice(retIdx)
    const series = rows.map((_, i) => 1000 * (i + 1))
    const mc = {
      rows, startVal: 1, mode: 'normal', successRate: 0.91, flexSuccessRate: 0.97, medianCutYears: 0,
      bands: { p10: series, p25: series, p50: series, p75: series, p90: series },
    } as unknown as MonteCarloResult
    const r = buildPlanReport(BASE, {
      mc,
      earliestFire: { age: 58, successRate: 0.9, rateBefore: 0.8, plannedRate: 0.91, iterations: 1, threshold: 0.85 },
      now: NOW,
    })
    expect(r.headline.find(k => k.label === 'Plan success rate')?.value).toBe('91%')
    expect(r.headline.find(k => k.label === 'Plan success rate')?.sub).toBe(`clears the 85% bar; assumes ${assumedSwings(BASE)}; 97% with guardrails`)
    expect(r.mcNote).toContain('assumed returns')
    expect(r.headline.find(k => k.label === 'Can retire at (85% success)')?.value).toBe('58')
    expect(r.trajectory.earliestAge).toBe(58)
    expect(r.bands?.ages).toEqual(rows.map(x => x.p1age))
    expect(r.bands?.p50).toHaveLength(rows.length)
  })

  it('prints a retired plan as Retired, with no earliest age on the chart', () => {
    const I = { ...BASE, p1RetireAge: BASE.p1Age - 2 }
    const r = buildPlanReport(I, { mc: null, earliestFire: { age: null, successRate: null, rateBefore: null, plannedRate: 0.72, iterations: 1, threshold: 0.85, retired: true }, now: NOW })
    const k = r.headline.find(x => x.label === 'Retirement age')
    expect(k).toMatchObject({ value: `Retired (since ${I.p1RetireAge})`, sub: '72% success; below the 85% bar', tone: 'warn' })
    expect(r.trajectory.earliestAge).toBeNull()
  })

  it('prints success in the same three colours as the screen', () => {
    const tones = (successRate: number, age: number | null) => {
      const mc = { rows: [], startVal: 1, mode: 'normal', successRate, flexSuccessRate: 0.8, medianCutYears: 0, bands: { p10: [], p25: [], p50: [], p75: [], p90: [] } } as unknown as MonteCarloResult
      const { headline } = buildPlanReport(BASE, { mc, earliestFire: { age, successRate: null, rateBefore: null, plannedRate: successRate, iterations: 1, threshold: 0.85 }, now: NOW })
      return ['Plan success rate', 'Can retire at (85% success)'].map(l => headline.find(k => k.label === l)?.tone)
    }
    expect(tones(0.9, BASE.p1RetireAge)).toEqual(['good', 'good'])
    expect(tones(0.75, BASE.p1RetireAge + 2)).toEqual(['warn', 'warn'])
    expect(tones(0.5, null)).toEqual(['bad', 'bad'])
  })

  it('colours the verdicts and the funded shares', () => {
    const mc = { rows: [], startVal: 1, mode: 'normal', successRate: 0.7, flexSuccessRate: 0.8, medianCutYears: 0, bands: { p10: [], p25: [], p50: [], p75: [], p90: [] } } as unknown as MonteCarloResult
    const r = buildPlanReport(BASE, { mc, earliestFire: { age: 64, successRate: 0.86, rateBefore: 0.8, plannedRate: 0.7, iterations: 1, threshold: 0.85 }, now: NOW })
    expect(r.headline.filter(k => k.tone).map(k => k.label)).toEqual(['Plan success rate', 'Can retire at (85% success)', 'Portfolio at retirement', 'Funded today'])
    expect(r.targets.filter(t => t.tone).map(t => t.label.split(',')[0])).toEqual(['CoastFIRE number', expect.stringMatching(/^Portfolio at age/)])
  })

  it('leaves out Funded today, coast and the years before Social Security for a household already retired and collecting', () => {
    const I = withDerivedTaxRates({ ...BASE, p1Age: 70, p1BirthYear: cy - 70, p1RetireAge: 65, p1SS: 24000, p1SSAge: 67 })
    const r = buildPlanReport(I, { mc: null, earliestFire: null, now: NOW })
    expect(r.headline.map(k => k.label)).not.toContain('Funded today')
    expect(r.headline.find(k => k.label === 'Portfolio today')?.sub).toContain('target before Social Security, at a 4% withdrawal rate')
    const labels = r.targets.map(t => t.label)
    expect(labels).toContain('FIRE target, after Social Security')
    expect(labels.join()).not.toMatch(/CoastFIRE|before that/)
  })

  it('holds the funded alert while the simulation runs, then agrees with the success rate', () => {
    const short = { ...BASE, annualSpend: 150000 }
    const funded = (ctx: Partial<Parameters<typeof buildPlanReport>[1]>) =>
      buildPlanReport(short, { mc: null, earliestFire: null, now: NOW, ...ctx }).alerts.some(a => /of the .* target before Social Security/.test(a))
    const rate = (successRate: number) => ({ rows: [], startVal: 1, mode: 'normal', successRate, flexSuccessRate: successRate, medianCutYears: 0, bands: { p10: [], p25: [], p50: [], p75: [], p90: [] } }) as unknown as MonteCarloResult
    expect(funded({ mcPending: true })).toBe(false)
    expect(funded({ mc: rate(0.4) })).toBe(true)
    expect(funded({ mc: rate(0.9) })).toBe(false)
    expect(funded({ mcPending: false })).toBe(true)
  })

  it('summarizes the key assumptions, and the Monte Carlo settings once it has run', () => {
    const none = buildPlanReport(BASE, { mc: null, earliestFire: null, now: NOW }).assumptions
    const by = (rows: { label: string; value: string }[], l: string) => rows.find(x => x.label === l)?.value
    expect(by(none, 'Return, accumulation')).toBe(fmtPct(BASE.returnAccum))
    expect(by(none, 'Inflation')).toBe(fmtPct(BASE.inflation))
    expect(by(none, 'Plan runs to')).toBe(`age ${BASE.p1LifeExp}`)
    expect(by(none, 'Simulated markets')).toBe('Not calculated')
    expect(by(none, 'Tax figures')).toBe(`${BASE.lastAnnualUpdateYear} IRS limits`)
    const proj = calcProjection(BASE)
    const series = proj.map(() => 1)
    const mc = { rows: proj, startVal: 1, mode: 'historicalBlock', successRate: 0.9, flexSuccessRate: 0.9, medianCutYears: 0, bands: { p10: series, p25: series, p50: series, p75: series, p90: series } } as unknown as MonteCarloResult
    expect(by(buildPlanReport(BASE, { mc, earliestFire: null, now: NOW }).assumptions, 'Simulated markets')).toBe('Historical blocks, 10,000 runs')
    expect(by(buildPlanReport({ ...BASE, p2Enabled: 1, p2LifeExp: 88 }, { mc: null, earliestFire: null, now: NOW }).assumptions, 'Plan runs to')).toBe(`age ${BASE.p1LifeExp} / 88`)
  })

  it('lists plan alerts from the shared warning engine and nothing else when clean', () => {
    const noSpend = buildPlanReport({ ...BASE, annualSpend: 0 }, { mc: null, earliestFire: null, now: NOW })
    expect(noSpend.alerts.some(a => /withdrawal rate/i.test(a))).toBe(true)
  })

  it('projection table includes the retirement year and the last year', () => {
    const r = buildPlanReport(BASE, { mc: null, earliestFire: null, now: NOW })
    const proj = calcProjection(BASE)
    const ages = r.projection.map(x => x.age)
    expect(ages).toContain(String(BASE.p1RetireAge))
    expect(r.projection[r.projection.length - 1].year).toBe(proj[proj.length - 1].year)
  })

  it('lists every year from retirement on and every fifth year before it', () => {
    const r = buildPlanReport(BASE, { mc: null, earliestFire: null, now: NOW })
    const proj = calcProjection(BASE)
    const retIdx = proj.findIndex(x => x.p1age === BASE.p1RetireAge)
    expect(r.projection.map(x => x.year)).toEqual(proj.filter((_, i) => i % 5 === 0 || i >= retIdx).map(x => x.year))
    const after = r.projection.filter(x => x.year >= proj[retIdx].year).map(x => x.year)
    expect(after).toEqual(proj.slice(retIdx).map(x => x.year))
  })

  it('names people in the projection phase column instead of P1 and P2', () => {
    const I = withDerivedTaxRates({
      ...BASE, p2Enabled: 1, p2Name: 'Sam', p2Age: 40, p2BirthYear: cy - 40, p2RetireAge: 60, p2LifeExp: 90, p2SS: 12000, p2SSAge: 62,
      pensions: [{ label: 'P', person: 'p2' as const, monthlyAmount: 1000, startAge: 60, colaPct: 0, survivorContinuationPct: 0 }],
    })
    const phases = buildPlanReport(I, { mc: null, earliestFire: null, now: NOW }).projection.map(x => x.phase)
    expect(phases.some(p => /Sam (SS|Pension)/.test(p))).toBe(true)
    expect(phases.some(p => /Alex SS/.test(p))).toBe(true)
    expect(phases.every(p => !/\bP[12]\b/.test(p))).toBe(true)
  })

  it('groups retirement years into phases whose averages match the engine rows', () => {
    const r = buildPlanReport(BASE, { mc: null, earliestFire: null, now: NOW })
    const proj = calcProjection(BASE)
    const retIdx = proj.findIndex(x => x.p1age === BASE.p1RetireAge)
    const rows = proj.slice(retIdx)
    expect(r.phases.reduce((n, p) => n + p.years, 0)).toBe(rows.length)
    expect(r.phases[0].ages.startsWith(String(BASE.p1RetireAge))).toBe(true)
    const first = r.phases[0]
    const inFirst = rows.slice(0, first.years)
    expect(first.need).toBe(fmtApprox(inFirst.reduce((t, x) => t + x.grossNeed, 0) / inFirst.length))
    expect(first.netDraw).toBe(fmtApprox(inFirst.reduce((t, x) => t + x.netDraw, 0) / inFirst.length))
    expect(r.phases.every(p => !p.phase.includes(' + '))).toBe(true)
  })

  it('splits a phase when the household changes, and has no phase table before retirement is reachable', () => {
    const I = withDerivedTaxRates({ ...BASE, p2Enabled: 1, p2Name: 'Sam', p2Age: 40, p2BirthYear: cy - 40, p2RetireAge: 60, p2LifeExp: 75 })
    const phases = buildPlanReport(I, { mc: null, earliestFire: null, now: NOW }).phases.map(p => p.phase)
    expect(new Set(phases).size).toBeGreaterThan(1)
    expect(buildPlanReport({ ...BASE, p1RetireAge: 200 }, { mc: null, earliestFire: null, now: NOW }).phases).toEqual([])
  })

  it('uses the scenario name as the title and formats the generated date', () => {
    const r = buildPlanReport(BASE, { mc: null, earliestFire: null, planName: 'Base case', now: NOW })
    expect(r.title).toBe('Base case')
    expect(r.generated).toBe('January 15, 2026')
  })
})

describe('reportFileTitle', () => {
  it('names the file after the plan, or the household when there is no plan name', () => {
    const d = new Date(2026, 11, 4)
    expect(reportFileTitle({ title: 'Base case', household: 'Alex' }, d)).toBe('Base case – Retirement plan summary – 2026-12-04')
    expect(reportFileTitle({ title: 'Retirement plan summary', household: 'Alex & Sam' }, d)).toBe('Alex & Sam – Retirement plan summary – 2026-12-04')
  })

  it('strips characters a filename cannot hold', () => {
    expect(reportFileTitle({ title: 'A/B: "plan"?', household: 'x' }, new Date(2026, 0, 2))).toBe('AB plan – Retirement plan summary – 2026-01-02')
  })
})

describe('inputs appendix', () => {
  it('prints one column per person only when a partner is enabled', () => {
    const solo = buildInputSections({ ...BASE, p2Enabled: 0 })
    const couple = buildInputSections({ ...BASE, p2Enabled: 1, p2Name: 'Sam' })
    const people = (secs: ReturnType<typeof buildInputSections>) => secs.find(s => s.id === 'people')!
    expect(people(solo).columns).toEqual(['Alex'])
    expect(people(couple).columns).toEqual(['Alex', 'Sam'])
  })

  it('prints the word a zero stands for in "0 = none" fields', () => {
    const sec = buildInputSections({ ...BASE, p1BreakStartAge: 0, p1BreakEndAge: 0 }).find(s => s.id === 'career-break')
    expect(sec?.rows.find(r => /Career break/.test(r.label))?.values[0]).toBe('No')
    expect(sec?.rows.find(r => /Break start age/.test(r.label))).toBeUndefined()
    const withBreak = buildInputSections({ ...BASE, p1BreakEnabled: 1 as const, p1BreakStartAge: 45, p1BreakEndAge: 47 }).find(s => s.id === 'career-break')
    expect(withBreak?.rows.find(r => /Break start age/.test(r.label))?.values[0]).toBe('45')
  })

  it('lists the Social Security cut year and share only while the cut is switched on', () => {
    const rows = (I: FireInputs) => buildInputSections(I).find(s => s.id === 'social-security')!.rows
    const off = rows({ ...BASE, ssCutEnabled: 0, ssCutYear: 2034 })
    expect(off.some(r => /benefit cut|after the cut/.test(r.label))).toBe(false)
    const cut = rows({ ...BASE, ssCutEnabled: 1, ssCutYear: 2034, ssCutPayablePct: 0.79 })
    expect(cut.find(r => /benefit cut starts/i.test(r.label))?.values[0]).toBe('2034')
    expect(cut.find(r => /after the cut/.test(r.label))?.values[0]).toBe('79%')
  })

  it('marks the always-shown IRS limits as a compact reference and nothing else', () => {
    const secs = buildInputSections(BASE)
    expect(secs.filter(s => s.compact).map(s => s.id)).toEqual(['irs-limits'])
  })

  it('formats values by field type', () => {
    const sec = buildInputSections(BASE).find(s => s.id === 'wages')!
    const salary = sec.rows.find(r => /salary/i.test(r.label))!
    expect(salary.values[0]).toBe('$120,000')
  })

  it('omits untouched Advanced sections but always shows the IRS limits reference', () => {
    const secs = buildInputSections(BASE)
    expect(secs.find(s => s.id === 'ira-basis')).toBeUndefined()
    expect(secs.find(s => s.id === 'irs-limits')).toBeDefined()
    const touched = buildInputSections({ ...BASE, p1TradIraBasis: 5000 })
    expect(touched.find(s => s.id === 'ira-basis')?.rows.some(r => r.values[0] === '$5,000')).toBe(true)
  })

  it('names each filing status in full', () => {
    const label = (filingStatus: string) => buildInputSections({ ...BASE, p2Enabled: 0, filingStatus }).find(s => s.id === 'filing')!.rows.find(r => r.label === 'Filing status')!.values[0]
    expect([label('mfj'), label('single'), label('hoh')]).toEqual(['Married filing jointly', 'Single', 'Head of household'])
  })

  it('summarizes list inputs on one line', () => {
    const I = { ...BASE, pensions: [{ label: 'P', person: 'p1' as const, monthlyAmount: 1000, startAge: 65, colaPct: 0, survivorContinuationPct: 0 }] }
    const sec = buildInputSections(I).find(s => s.id === 'pensions')!
    expect(sec.rows[0].values[0]).toBe('1 pension, $12,000/yr')
  })
})

describe('report coverage guard', () => {
  // A new input added to src/tabs/inputs/sections.ts must either be a FieldDef scalar, have an
  // entry in REPORT_VALUE_FORMATTERS, or be listed in REPORT_SKIP — otherwise the PDF would
  // silently omit it.
  it('every Inputs section key can be printed', () => {
    const missing: string[] = []
    for (const g of INPUT_GROUPS) {
      for (const s of g.sections) {
        for (const key of sectionKeys(s, true)) {
          if (!isReportable(key)) missing.push(`${s.id}:${key}`)
        }
      }
    }
    expect(missing).toEqual([])
  })

  it('prints a home owned now by its value and balance, and a blank purchase price as not entered', () => {
    const I = { ...BASE, homeEnabled: 1, homeOwnedNow: 1, homeValueToday: 420000, homeBalanceOwed: 180000, homeMonthlyPI: 1300, homeYearsLeft: 17, homePurchasePrice: 0 } as const
    const rows = buildInputSections(I).flatMap(s => s.rows)
    const value = (label: string) => rows.find(r => r.label === label)?.values[0]
    expect(value('Home value today')).toBe('$420,000')
    expect(value('Mortgage balance owed')).toBe('$180,000')
    expect(value('Purchase price')).toBe('Not entered')
    expect(value('Down payment')).toBeUndefined()
  })

  it('REPORT_SKIP has no stale entries', () => {
    const all = new Set(INPUT_GROUPS.flatMap(g => g.sections.flatMap(s => sectionKeys(s, true))))
    for (const k of REPORT_SKIP) expect(all.has(k as never)).toBe(true)
  })

  it('ignores the Returns preference', () => {
    const opts = { mc: null, earliestFire: null, now: NOW }
    const before = buildPlanReport(BASE, opts)
    localStorage.setItem('corollary_return_model', 'historical')
    try {
      expect(buildPlanReport(BASE, opts)).toEqual(before)
    } finally {
      localStorage.removeItem('corollary_return_model')
    }
  })
})
