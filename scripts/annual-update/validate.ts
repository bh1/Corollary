import type { Extracted, FieldValue } from './types.ts'
import { sameValue } from './types.ts'

/** Plausible year-over-year ratio per field family; anything outside is held back as `failed-validation`. */
const SCALAR_RATIO: [RegExp, [number, number]][] = [
  [/^acaFPL/, [1, 1.1]],
  [/^irmaaPart[BD]Surcharges$/, [0.95, 1.25]],
  [/./, [0.99, 1.15]],
]

const ratioBounds = (key: string): [number, number] => SCALAR_RATIO.find(([re]) => re.test(key))![1]

const ASCENDING_KEYS = /^(taxBrackets|ltcgBrackets|irmaa(MFJ|Single)Thresholds)/

function validateOne(key: string, proposed: FieldValue, current: FieldValue | undefined): string | null {
  const [lo, hi] = ratioBounds(key)
  if (Array.isArray(proposed)) {
    if (!proposed.every(Number.isFinite)) return 'contains a non-numeric value'
    if (Array.isArray(current) && current.length !== proposed.length) return `expected ${current.length} values, got ${proposed.length}`
    if (ASCENDING_KEYS.test(key) && proposed.some((v, i) => i > 0 && v <= proposed[i - 1])) return 'values must be strictly ascending'
    if (key === 'acaCapPcts') {
      const bands = proposed.slice(1, -1)
      if (bands.some((v, i) => i > 0 && v < bands[i - 1])) return 'applicable percentages must not decrease with income'
      if (bands.some(v => v <= 0 || v > 0.15)) return 'applicable percentage outside 0–15%'
      if (Array.isArray(current) && bands.some((v, i) => Math.abs(v - (current[i + 1] ?? v)) > 0.03)) return 'applicable percentage moved more than 3 points year over year'
      return null
    }
    if (Array.isArray(current)) {
      const bad = proposed.findIndex((v, i) => current[i] > 0 && (v / current[i] < lo || v / current[i] > hi))
      if (bad !== -1) return `entry ${bad + 1}: ${current[bad]} → ${proposed[bad]} is outside the plausible ${lo}–${hi}× change`
    }
    return null
  }
  if (!Number.isFinite(proposed) || proposed < 0) return 'not a non-negative number'
  if (typeof current === 'number' && current > 0) {
    const r = proposed / current
    if (r < lo || r > hi) return `${current} → ${proposed} is outside the plausible ${lo}–${hi}× change`
  }
  return null
}

/** Relationships between fields that must hold in the proposed set, whatever the dollar values. */
function crossChecks(p: Extracted, current: Extracted): [string, string][] {
  const num = (k: string): number | undefined => {
    const v = k in p ? p[k] : current[k]
    return typeof v === 'number' ? v : undefined
  }
  const problems: [string, string][] = []
  const mfj = num('stdDeductionMFJ')
  const single = num('stdDeductionSingle')
  if ('stdDeductionMFJ' in p || 'stdDeductionSingle' in p) {
    if (mfj !== undefined && single !== undefined && mfj !== 2 * single) problems.push(['stdDeductionMFJ', `MFJ standard deduction (${mfj}) is not twice the single one (${single})`])
  }
  const hoh = num('stdDeductionHoH')
  if (('stdDeductionHoH' in p || 'stdDeductionSingle' in p || 'stdDeductionMFJ' in p) && hoh !== undefined && single !== undefined && mfj !== undefined && !(single < hoh && hoh < mfj)) {
    problems.push(['stdDeductionHoH', `the head of household standard deduction (${hoh}) is not between the single (${single}) and joint (${mfj}) ones`])
  }
  const agedMfj = num('stdDeductionAgedAddlMFJ')
  const agedSingle = num('stdDeductionAgedAddlSingle')
  if ('stdDeductionAgedAddlMFJ' in p || 'stdDeductionAgedAddlSingle' in p) {
    if (agedMfj !== undefined && agedSingle !== undefined && agedSingle <= agedMfj) problems.push(['stdDeductionAgedAddlSingle', `the unmarried 65+ additional deduction (${agedSingle}) is not above the married one (${agedMfj})`])
  }
  const etLow = num('ssEarningsTestLower')
  const etHigh = num('ssEarningsTestHigher')
  if (('ssEarningsTestLower' in p || 'ssEarningsTestHigher' in p) && etLow !== undefined && etHigh !== undefined && etLow >= etHigh) {
    problems.push(['ssEarningsTestHigher', `the full-retirement-age-year earnings limit (${etHigh}) must be above the lower one (${etLow})`])
  }
  for (const [lo, hi] of [
    ['iraDeductionPhaseoutSingleLo', 'iraDeductionPhaseoutSingleHi'],
    ['iraDeductionPhaseoutMFJLo', 'iraDeductionPhaseoutMFJHi'],
    ['iraDeductionPhaseoutSpousalMFJLo', 'iraDeductionPhaseoutSpousalMFJHi'],
    ['rothPhaseoutSingleLo', 'rothPhaseoutSingleHi'],
    ['rothPhaseoutMFJLo', 'rothPhaseoutMFJHi'],
  ] as const) {
    if (!(lo in p) && !(hi in p)) continue
    const a = num(lo)
    const b = num(hi)
    if (a !== undefined && b !== undefined && a >= b) problems.push([lo, `phase-out start (${a}) must be below its end (${b})`])
  }
  const self = num('irsHsaSelfLimit')
  const family = num('irsHsaFamilyLimit')
  if (('irsHsaSelfLimit' in p || 'irsHsaFamilyLimit' in p) && self !== undefined && family !== undefined && family <= self) problems.push(['irsHsaFamilyLimit', 'family HSA limit must exceed self-only'])
  const k401 = num('irs401kLimit')
  const k415 = num('irs415cLimit')
  if (('irs401kLimit' in p || 'irs415cLimit' in p) && k401 !== undefined && k415 !== undefined && k415 <= k401) problems.push(['irs415cLimit', '§415(c) limit must exceed the 401(k) deferral limit'])
  const catchup = num('irs401kCatchupLimit')
  const superCatchup = num('irs401kSuperCatchupLimit')
  if (('irs401kCatchupLimit' in p || 'irs401kSuperCatchupLimit' in p) && catchup !== undefined && superCatchup !== undefined && superCatchup < catchup) problems.push(['irs401kSuperCatchupLimit', 'age 60–63 catch-up must be at least the age-50 catch-up'])
  return problems
}

/** Per-field problems for a proposed set of federal values, keyed by field name. Empty ⇒ everything is plausible. */
export function validateFederal(proposed: Extracted, current: Extracted): Record<string, string> {
  const errors: Record<string, string> = {}
  for (const [key, value] of Object.entries(proposed)) {
    if (sameValue(value, current[key])) continue
    const problem = validateOne(key, value, current[key])
    if (problem) errors[key] = problem
  }
  for (const [key, problem] of crossChecks(proposed, current)) errors[key] ??= problem
  return errors
}
