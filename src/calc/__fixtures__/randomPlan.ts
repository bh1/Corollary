import { AVERAGE_COUPLE_PRESET, DEF } from '../../state/defaults.js'
import { materializeStateSnapshot } from '../../state/stateTaxSnapshot.js'
import { STATE_INCOME_TAX_TABLE } from '../../constants/stateIncomeTax.js'
import type { FireInputs, StateCode } from '../../types/index.js'

// A seeded generator, so a failure names the plan that broke it and replays exactly.
export function rng(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6D2B79F5) >>> 0
    let t = s
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const STATES = Object.keys(STATE_INCOME_TAX_TABLE) as StateCode[]

export function randomPlan(seed: number): FireInputs {
  const r = rng(seed)
  const between = (a: number, b: number) => a + (b - a) * r()
  const logBetween = (a: number, b: number) => Math.exp(between(Math.log(a), Math.log(b)))
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)] as T
  const balance = () => Math.round(logBetween(1000, 3_000_000))
  const p1Age = Math.round(between(30, 72))
  const p2Age = Math.max(25, p1Age + Math.round(between(-8, 8)))
  const retire = Math.round(between(Math.min(p1Age, 55), 70))
  const state = pick<StateCode | 'custom' | null>([...STATES, 'custom', null])
  return {
    ...DEF, ...AVERAGE_COUPLE_PRESET, currentYear: 2026,
    p1NqdcDeferrals: (AVERAGE_COUPLE_PRESET.p1NqdcDeferrals ?? []).map(d => ({ ...d, payoutYear: 2034 })),
    p1InheritedIraEntries: (AVERAGE_COUPLE_PRESET.p1InheritedIraEntries ?? []).map(e => ({ ...e, decedentDeathYear: 2024 })),
    p1RothConversions: (AVERAGE_COUPLE_PRESET.p1RothConversions ?? []).map(c => ({ ...c, year: 2023 })),
    p1RothFirstContributionYear: 2019, p2RothFirstContributionYear: 2021, p1SimpleFirstContribYear: 2026, p2SimpleFirstContribYear: 2026,
    p1Age, p2Age, p1BirthYear: 2026 - p1Age, p2BirthYear: 2026 - p2Age,
    p1RetireAge: Math.max(p1Age, retire), p2RetireAge: Math.max(p2Age, retire + Math.round(between(-4, 4))),
    p2Enabled: r() < 0.8 ? 1 : 0, filingStatus: pick(['mfj', 'single', 'hoh'] as const),
    p1Salary: r() < 0.3 ? 0 : Math.round(logBetween(20000, 300000)), p2Salary: r() < 0.4 ? 0 : Math.round(logBetween(20000, 200000)),
    p1Trad401kBalance: balance(), p2Trad401kBalance: balance(), p1RothIraBalance: balance(), p2RothIraBalance: balance(),
    p1TaxableBalance: balance(), p2TaxableBalance: balance(), p1CashBalance: balance(), p2CashBalance: balance(),
    p1HsaBalance: Math.round(between(0, 100000)),
    annualSpend: Math.round(logBetween(30000, 250000)), currentAnnualSpend: Math.round(logBetween(30000, 250000)),
    p1SS: Math.round(between(0, 55000)), p2SS: Math.round(between(0, 40000)), p1SSAge: Math.round(between(62, 70)), p2SSAge: Math.round(between(62, 70)),
    returnAccum: between(0, 0.1), returnRetire: between(0, 0.09), inflation: between(0, 0.05),
    p1LifeExp: Math.round(between(75, 100)), p2LifeExp: Math.round(between(75, 100)),
    taxableGainFraction: between(0, 0.9), benchmarkPremium: r() < 0.5 ? 0 : Math.round(between(6000, 30000)), acaTaxFreeFirst: pick([0, 1, 2] as const),
    rothConvertFillTarget: r() < 0.5 ? 0 : Math.round(between(30000, 250000)), p1RothConvertAmt: r() < 0.3 ? Math.round(between(10000, 120000)) : 0,
    p1RothConvertOn: 1 as const, p1RothConvertStartAge: Math.round(between(50, 65)), p1RothConvertEndAge: Math.round(between(65, 80)), rothMode: pick(['fill', 'fixed'] as const),
    rothConvertIrmaaCap: pick([0, 1] as const),
    retirementPretaxFirst: pick([0, 1] as const),
    ssCutYear: r() < 0.3 ? 2034 : 0, ssCutPayablePct: between(0.5, 1), ssCutEnabled: pick([0, 1] as const),
    stateTaxSelection: state === 'custom' || state === null ? state : materializeStateSnapshot(state),
  }
}
