import { describe, it, expect } from 'vitest'
import { BASE } from '../calc/__fixtures__/baseInputs'
import { withDerivedTaxRates } from '../calc/engine'
import { computeDrivers } from '../calc/trace/drivers'
import { TRACE_METRICS } from '../calc/trace/metrics'
import { DEF } from '../state/defaults'
import { lookupFieldDef } from '../tabs/inputFields'
import { INPUT_GROUPS, PERSON_PREFIXES, VEHICLE_PREFIXES, personKey } from '../tabs/inputs/sections'
import { buildNudges, TOGGLE_KEYS } from './nudges'
import { describeKey } from './labels'
import type { FireInputs } from '../types/index'

const metric = TRACE_METRICS.coastFire
const run = (over: Partial<FireInputs> = {}) => {
  const I = withDerivedTaxRates({ ...BASE, ...over })
  return { I, ...computeDrivers(I, metric.compute, buildNudges(I), metric.epsilon) }
}
const keys = (r: ReturnType<typeof run>) => r.drivers.map(d => String(d.key))
const effect = (r: ReturnType<typeof run>, key: string) => r.drivers.find(d => d.key === key)?.delta

// Derived from an input that is nudged: it follows its birth year, so it is never a driver itself.
const DERIVED = ['p1Age', 'p2Age']

describe('CoastFIRE drivers', () => {
  it('finds the inputs the number is built from, with the right sign', () => {
    const r = run()
    expect(keys(r)).toEqual(expect.arrayContaining([
      'returnAccum', 'inflation', 'swr', 'annualSpend', 'p1RetireAge', 'p1BirthYear', 'p2Enabled', 'p1HCCost', 'p2HCCost',
    ]))
    expect(effect(r, 'returnAccum')!).toBeLessThan(0)
    expect(effect(r, 'inflation')!).toBeGreaterThan(0)
    expect(effect(r, 'swr')!).toBeLessThan(0)
    expect(effect(r, 'annualSpend')!).toBeGreaterThan(0)
    expect(effect(r, 'p1RetireAge')!).toBeLessThan(0)
    expect(effect(r, 'p1BirthYear')!).toBeGreaterThan(0)
    expect(effect(r, 'p2Enabled')!).toBeLessThan(0)
  })

  it('leaves out inputs that cannot move it', () => {
    const r = run()
    for (const k of ['p1Salary', 'p2Salary', 'p1Trad401kBalance', 'p1ContribRate', 'p1LifeExp', 'p2RetireAge', 'p1Name']) {
      expect(keys(r), k).not.toContain(k)
    }
  })

  it('ranks by size of effect', () => {
    const ratios = run().drivers.map(d => Math.abs(d.ratio))
    expect(ratios).toEqual([...ratios].sort((a, b) => b - a))
  })

  it('moves the age with the birth year it nudges', () => {
    const I = withDerivedTaxRates(BASE)
    const n = buildNudges(I).find(x => x.key === 'p1BirthYear')!
    const next = n.apply(I)
    expect(next.p1BirthYear).toBe(I.p1BirthYear - 1)
    expect(next.p1Age).toBe(I.p1Age + 1)
    expect(n.how).toBe('1 year older')
  })

  it('has no discount to move once retirement is not ahead', () => {
    const r = run({ p1RetireAge: BASE.p1Age - 2 })
    expect(keys(r)).not.toContain('returnAccum')
    expect(keys(r)).not.toContain('inflation')
    expect(keys(r)).toEqual(expect.arrayContaining(['swr', 'annualSpend']))
  })

  it('treats a blank retirement age the same way', () => {
    const r = run({ p1RetireAge: 0 })
    expect(keys(r)).not.toContain('returnAccum')
    expect(keys(r)).toContain('swr')
  })

  it('switches from the pre-Medicare to the Medicare cost when retiring at 65 or later', () => {
    const r = run({ p1RetireAge: 66 })
    expect(keys(r)).toContain('p1MedicareCost')
    expect(keys(r)).not.toContain('p1HCCost')
    expect(keys(r)).toContain('p2HCCost')
  })

  it('offers no partner input while the partner is off, and offers to turn them on', () => {
    const r = run({ p2Enabled: 0 })
    expect(keys(r).filter(k => k.startsWith('p2') && k !== 'p2Enabled')).toEqual([])
    expect(r.drivers.find(d => d.key === 'p2Enabled')?.how).toBe('turned on')
  })

  it('scales a nonzero input by 10% and steps a blank one by a fixed amount', () => {
    expect(run().drivers.find(d => d.key === 'returnAccum')!.how).toBe('10% higher')
    expect(run({ healthcareInflationExcess: 0.02 }).drivers.find(d => d.key === 'healthcareInflationExcess')!.how).toBe('10% higher')
    expect(run().drivers.find(d => d.key === 'healthcareInflationExcess')!.how).toBe('1 point higher')
  })

  it('misses nothing: no numeric input outside the nudged set moves it, except derived ages', () => {
    const I = withDerivedTaxRates(BASE)
    const nudged = new Set(buildNudges(I).map(n => String(n.key)))
    const base = metric.compute(I)
    const hidden = Object.entries(I).flatMap(([k, v]) => {
      if (typeof v !== 'number' || nudged.has(k)) return []
      const moved = [v === 0 ? 1000 : v * 1.1, v + 1].some(nv => Math.abs(metric.compute({ ...I, [k]: nv }) - base) >= metric.epsilon)
      return moved ? [k] : []
    })
    expect(hidden.filter(k => !DERIVED.includes(k))).toEqual([])
    expect(hidden).toContain('p1Age')
  })

  it('finds the partner\'s birth year when it decides the Medicare switch', () => {
    const r = run({ p1RetireAge: 60, p2BirthYear: 1982, p2Age: 44 })
    expect(keys(r)).toContain('p2BirthYear')
    expect(effect(r, 'p2BirthYear')!).toBeLessThan(0)
  })

  it('checks the whole plan quickly enough to run on open', () => {
    const t0 = performance.now()
    run()
    expect(performance.now() - t0).toBeLessThan(2000)
  })
})

describe('nudge policy', () => {
  const manifestKeys = [...new Set(INPUT_GROUPS.flatMap(g => g.sections.flatMap(s => [
    ...s.household.flatMap(e => [e.key, ...(e.extraKeys ?? [])]),
    ...PERSON_PREFIXES.flatMap(p => s.person.flatMap(e => [personKey(p, e.key), ...(e.extraKeys ?? [])])),
    ...VEHICLE_PREFIXES.flatMap(v => s.vehicle.map(e => `${v}${e.key}`)),
  ])))] as string[]

  it('lists every numeric input with no field definition as a toggle', () => {
    for (const k of manifestKeys) {
      if (typeof (DEF as unknown as Record<string, unknown>)[k] !== 'number' || lookupFieldDef(k)) continue
      expect(TOGGLE_KEYS.has(k), `${k} has no field definition, so it must be a toggle`).toBe(true)
    }
  })

  it('only lists real inputs as toggles', () => {
    for (const k of TOGGLE_KEYS) expect(Object.keys(DEF), k).toContain(k)
  })

  it('gives every nudged input a name and an Inputs location', () => {
    const I = withDerivedTaxRates(BASE)
    for (const n of buildNudges(I)) {
      const d = describeKey(I, String(n.key))
      expect(d, String(n.key)).not.toBeNull()
      expect(d!.label.length).toBeGreaterThan(0)
      expect(d!.path.startsWith('Inputs → '), String(n.key)).toBe(true)
    }
  })

  it('never nudges a derived age or a text field', () => {
    const ks = buildNudges(withDerivedTaxRates(BASE)).map(n => String(n.key))
    for (const k of [...DERIVED, 'p1Name', 'filingStatus', 'currentYear']) expect(ks).not.toContain(k)
  })
})
