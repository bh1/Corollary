import { describe, it, expect, vi, afterAll } from 'vitest'
import { renderToString } from 'react-dom/server'
import { createElement } from 'react'
import { Projection } from './tabs/Projection'
import { CoastFire } from './tabs/CoastFire'
import { FireSummary } from './tabs/FireSummary'
import { InflationSensitivity } from './tabs/InflationSensitivity'
import { calcBridgeAdjustedFireTarget, calcProjection, grossFireNum, planCoastFIRE, retirementRow } from './calc/engine'
import { deriveAges } from './state/store'
import { DEF, AVERAGE_COUPLE_PRESET } from './state/defaults'
import { calcEffectiveTaxRate } from './calc/tax'
import { fmtApprox, fmtPct, fmtWholePct } from './format/index'
import type { FireInputs, TabProps } from './types/index'

const withTax = (d: FireInputs): FireInputs => ({ ...d, effectiveTaxRate: calcEffectiveTaxRate(d) })

const sample = withTax(deriveAges({ ...DEF, ...AVERAGE_COUPLE_PRESET }))

const cy = new Date().getFullYear()
const medicareAge = withTax(deriveAges({
  ...DEF, ...AVERAGE_COUPLE_PRESET,
  p1BirthYear: cy - 67, p2BirthYear: cy - 66, p1RetireAge: 68, p2RetireAge: 67,
  p1HCCost: 14400, p1MedicareCost: 2800, p2HCCost: 14400, p2MedicareCost: 2800,
  p1Trad401kBalance: 500000, p2Trad401kBalance: 300000,
}))

const noop = () => {}
const propsFor = (inputs: FireInputs): TabProps => ({
  inputs, update: noop, onNav: noop, reset: noop, onLaunchWizard: noop, loadPreset: noop,
})

const installShim = () => {
  vi.stubGlobal('document', { documentElement: {} })
  vi.stubGlobal('getComputedStyle', () => ({ getPropertyValue: () => '' }))
}

const render = (Tab: (p: TabProps) => React.JSX.Element, inputs: FireInputs): string => {
  installShim()
  return renderToString(createElement(Tab, propsFor(inputs)))
}

const segmentAfter = (html: string, label: string): string => {
  const i = html.indexOf(`>${label}<`)
  if (i < 0) throw new Error(`no "${label}" in render output`)
  const rest = html.slice(i + label.length + 2)
  const next = rest.search(/class="(?:kl|sl)"/)
  return next < 0 ? rest : rest.slice(0, next)
}

describe('today target on Projection, CoastFIRE and FIRE Summary', () => {
  afterAll(() => {
    vi.unstubAllGlobals()
    expect(typeof document).toBe('undefined')
  })

  const proj = calcProjection(medicareAge)
  const target = proj[0].fireTarget

  it('uses a household that is already on Medicare, where the two targets differ', () => {
    expect(medicareAge.p1Age).toBeGreaterThanOrEqual(65)
    expect(fmtApprox(target)).not.toBe(fmtApprox(grossFireNum(medicareAge)))
  })

  it('the Projection target tile equals the first-year target before Social Security, not grossFireNum', () => {
    const html = render(Projection, medicareAge)
    const seg = segmentAfter(html, 'FIRE target today, before Social Security')
    expect(seg).toContain(fmtApprox(target))
    expect(seg).not.toContain(fmtApprox(grossFireNum(medicareAge)))
  })

  it('the CoastFIRE tab’s FIRE target uses the first-year target, and the tab repeats no funded figure', () => {
    const html = render(CoastFire, medicareAge)
    const seg = segmentAfter(html, 'FIRE target today')
    expect(seg).toContain(fmtApprox(target))
    expect(seg.replace(/<!-- -->/g, '')).toContain('before Social Security, at a')
    expect(html).not.toMatch(/funded/i)
    expect(html).not.toContain(fmtApprox(grossFireNum(medicareAge)))
  })

  it('FIRE Summary measures against the target before Social Security and lists the one after it', () => {
    const html = render(FireSummary, medicareAge)
    const after = calcBridgeAdjustedFireTarget(medicareAge).target
    expect(after).toBeLessThan(target)
    expect(html).toContain(`>${fmtApprox(target)}<`)
    expect(html).toContain(`>${fmtApprox(after)}<`)
    expect(html).toContain(`>${fmtApprox(Math.abs(proj[0].combined - target))}<`)
    expect(html).toContain(`>${fmtWholePct(proj[0].combined / target)}<`)
    expect(html).not.toContain(`>${fmtApprox(grossFireNum(medicareAge))}<`)
  })

  it('agrees with grossFireNum for someone under 65', () => {
    const p = calcProjection(sample)
    expect(p[0].fireTarget).toBeCloseTo(grossFireNum(sample), 0)
  })
})

describe('InflationSensitivity funded column', () => {
  afterAll(() => vi.unstubAllGlobals())

  it.each([['under 65', sample], ['on Medicare', medicareAge]])('divides the retirement portfolio by the retirement-year target (%s)', (_name, inputs) => {
    const html = render(InflationSensitivity, inputs)
    for (const inf of [0.02, 0.025, 0.03, 0.035, 0.04, 0.05]) {
      const p = calcProjection({ ...inputs, inflation: inf })
      const row = retirementRow(p, inputs.p1RetireAge)
      expect(row.pctFunded).toBeCloseTo(row.combined / row.fireTarget, 2)
      const tr = html.replace(/<!-- -->/g, '').split('<tr').find(t => t.includes(`<td>${fmtPct(inf)}</td>`) || t.includes(`<td>★ ${fmtPct(inf)}</td>`)) as string
      expect(tr).toBeDefined()
      expect(tr).toContain(`>${fmtApprox(row.fireTarget)}<`)
      expect(tr).toContain(fmtApprox(row.combined))
      expect(tr).toContain(`>${fmtWholePct(row.pctFunded)}<`)
    }
  })

  it('does not show today gross target when it differs from the retirement-year target', () => {
    const html = render(InflationSensitivity, medicareAge)
    const p = calcProjection(medicareAge)
    const row = p.find(r => r.p1age === medicareAge.p1RetireAge) as (typeof p)[number]
    expect(fmtApprox(row.fireTarget)).not.toBe(fmtApprox(grossFireNum(medicareAge)))
    expect(html).not.toContain(`>${fmtApprox(grossFireNum(medicareAge))}<`)
  })
})

describe('CoastFIRE still needed and above it', () => {
  afterAll(() => vi.unstubAllGlobals())

  it('shows a positive amount still needed', () => {
    const proj = calcProjection(sample)
    const gap = planCoastFIRE(sample, proj) - proj[0].combined
    expect(gap).toBeGreaterThan(0)
    const html = render(CoastFire, sample)
    expect(html).toContain(`Still needed: ${fmtApprox(gap)}`)
    expect(html).not.toMatch(/Still needed: -|Still needed: \$-/)
  })

  it('shows a positive amount above it', () => {
    const rich = withTax(deriveAges({ ...DEF, ...AVERAGE_COUPLE_PRESET, p1Trad401kBalance: 4000000, p2Trad401kBalance: 2000000 }))
    const proj = calcProjection(rich)
    const surplus = proj[0].combined - planCoastFIRE(rich, proj)
    expect(surplus).toBeGreaterThan(0)
    const html = render(CoastFire, rich)
    expect(html).toContain(`${fmtApprox(surplus)} above the CoastFIRE number`)
    expect(html).not.toContain('Still needed')
  })
})
