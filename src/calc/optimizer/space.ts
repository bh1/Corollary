import { seppIsOn, withDerivedTaxRates } from '../tax.js'
import { earliestOpenClaim, fraYearAge, ownBenefitFactor, ssPIAParts } from '../ss.js'
import { alignedRetirement, earliestSearchHorizon } from '../analysis.js'
import { rothConverters } from '../roth.js'
import { rmdStartAge, singleLifeExpectancy } from '../rmd.js'
import { calcSEPPAmortization } from '../sepp.js'
import { bracketCeiling, drawOrderVariants, rothStrategyVariants, strategyGuard } from '../strategies.js'
import { EARLY_WITHDRAWAL_AGE } from '../../constants/financial.js'
import type { FireInputs, ProjectionRow } from '../../types/index.js'
import type { SSPartner } from '../ss.js'

/**
 * Every input a plan-optimizer candidate may set. Wider than `StrategyVariant.set` (Roth mode and draw order only): it also
 * carries retirement ages, the Roth conversion windows, each person's Social Security claim age with its benefit, the
 * spending objective 2 settles on (with its spend phases scaled alike), the whole 72(t) SEPP series, and 0% gain harvesting.
 */
export const CANDIDATE_KEYS = [
  'p1RetireAge', 'p2RetireAge',
  'rothMode', 'rothConvertFillTarget', 'rothConvertIrmaaCap',
  'p1RothConvertOn', 'p1RothConvertStartAge', 'p1RothConvertEndAge', 'p1RothConvertAmt',
  'p2RothConvertOn', 'p2RothConvertStartAge', 'p2RothConvertEndAge', 'p2RothConvertAmt',
  'p1SSAge', 'p1SS', 'p2SSAge', 'p2SS',
  'acaTaxFreeFirst', 'retirementPretaxFirst',
  'annualSpend', 'spendPhases',
  'sepp72tEnabled', 'sepp72tPerson', 'sepp72tSourceKind', 'sepp72tStartAge', 'sepp72tAnnualAmount', 'sepp72tAccountBalance', 'sepp72tAFR',
  'gainHarvestOn',
] as const satisfies readonly (keyof FireInputs)[]

export type CandidateKey = typeof CANDIDATE_KEYS[number]
export type CandidateSet = Partial<Pick<FireInputs, CandidateKey>>

export interface Candidate {
  id: string
  label: string
  /** Exactly the inputs this candidate changes; the current plan's is empty. Apply writes these to the plan. */
  set: CandidateSet
}

/** The plan a candidate is evaluated as: the live plan with the set on top and the derived tax rates recomputed, the same
 *  way every other injector of derived rates builds its inputs. Applying a candidate's set to the plan therefore
 *  reproduces exactly what was evaluated. */
export function applyCandidate(I: FireInputs, set: CandidateSet): FireInputs {
  return withDerivedTaxRates({ ...I, ...set })
}

/**
 * The claim ages worth trying for one person: 62, full retirement age rounded up to a whole year, 67 and 70, each at or
 * after today's age, plus the age the plan already uses. Empty when there is nothing to choose: no partner, no benefit,
 * or already claiming.
 */
export function ssClaimAges(I: FireInputs, who: SSPartner): number[] {
  const earliest = earliestOpenClaim(I, who)
  if (earliest === null) return []
  const { claimAge, fra } = ssPIAParts(I, who)
  const ages = new Set([claimAge, ...[earliest, fraYearAge(fra), 67, 70].filter(a => a >= earliest && a <= 70)])
  return [...ages].sort((a, b) => a - b)
}

/**
 * The set that moves one person's claim to `claimAge`. Social Security inputs hold the benefit already adjusted for the
 * claim age, so the age alone would silently change what the benefit means: the benefit is rewritten as the plan's own
 * PIA (from the stored pair) times the new age's factor, in whole dollars. Spousal and survivor benefits read the PIA
 * back from that pair, so they stay consistent. The plan's current age needs no change, so it gives an empty set.
 */
export function ssClaimSet(I: FireInputs, who: SSPartner, claimAge: number): CandidateSet {
  const { claimAge: current, fra, pia } = ssPIAParts(I, who)
  if (claimAge === current) return {}
  const benefit = Math.round(pia * ownBenefitFactor(claimAge, fra))
  return who === 'p1' ? { p1SSAge: claimAge, p1SS: benefit } : { p2SSAge: claimAge, p2SS: benefit }
}

const isRetired = (I: FireInputs, who: SSPartner): boolean =>
  ((who === 'p1' ? I.p1Age : I.p2Age) || 0) >= ((who === 'p1' ? I.p1RetireAge : I.p2RetireAge) || 0)

/**
 * The P1 retirement ages the optimizer may try, as whole years from today to the earliest-age search's horizon; null
 * when P1 has already retired, since there is no age to choose. A household candidate retires P2 on the same calendar
 * date (`retireSet`), as the Dashboard's earliest-age headline does.
 */
export function retireAgeRange(I: FireInputs): { lo: number; hi: number } | null {
  if (isRetired(I, 'p1')) return null
  const lo = Math.ceil(I.p1Age || 0)
  const hi = earliestSearchHorizon(I)
  return hi >= lo ? { lo, hi } : null
}

/** The set that retires P1 at `p1RetireAge` and P2 on the same calendar date; P2's age is left alone once P2 has retired or with no partner. */
export function retireSet(I: FireInputs, p1RetireAge: number): CandidateSet {
  const aligned = alignedRetirement(I, p1RetireAge)
  return I.p2Enabled !== 0 && !isRetired(I, 'p2') ? aligned : { p1RetireAge: aligned.p1RetireAge }
}

/** Each person's claim-age options, the current claim first (empty set). */
export function ssOptions(I: FireInputs, who: SSPartner): Candidate[] {
  const current = (who === 'p1' ? I.p1SSAge : I.p2SSAge) || 0
  return ssClaimAges(I, who)
    .sort((a, b) => (a === current ? -1 : b === current ? 1 : a - b))
    .map(age => ({ id: `${who}SS${age}`, label: age === current ? `${who} claims at ${age} (current)` : `${who} claims at ${age}`, set: ssClaimSet(I, who, age) }))
}

/** The withdrawal orders, the current one first. */
export function drawOptions(I: FireInputs): Candidate[] {
  return drawOrderVariants(I).map(v => ({ id: `draw:${v.id}`, label: v.label, set: v.set }))
}

const ROTH_START_OFFSETS = [0, 1, 2] as const
const ROTH_WINDOW_ENDS = ['rmd', 'ss', 'five'] as const

/**
 * Roth conversion windows as offsets from each converter's retirement age (start = retire + 0, 1 or 2, never before
 * today), ending at the RMD start age, the person's Social Security claim, or five years after the start (`endAge` is
 * exclusive). Every converter takes the same offset and end rule. `I` must already carry the candidate's retirement ages
 * and claim ages, since the windows follow them. Converters are the plan's own; a plan with none on gets each person
 * whose projected pre-tax 401(k) at the window's start is above zero (`rows` is the plan's own projection, a proxy for
 * the candidate's). The current plan's absolute windows come first as the empty set, so it is evaluated exactly as entered.
 */
export function rothWindowOptions(I: FireInputs, rows: readonly ProjectionRow[]): Candidate[] {
  const out: Candidate[] = [{ id: 'window:current', label: 'Conversion window as entered', set: {} }]
  const people = (['p1', 'p2'] as const).filter(p => p === 'p1' || I.p2Enabled !== 0)
  const own = rothConverters(I).map(c => c.person)
  const pretaxAt = (who: SSPartner, age: number): number => {
    const row = rows.find(r => (who === 'p1' ? r.p1age : r.p2age) === age) ?? rows[rows.length - 1]
    return row ? (who === 'p1' ? row.p1k401 : row.p2k401) : 0
  }
  const seen = new Set<string>()
  for (const offset of ROTH_START_OFFSETS) {
    for (const end of ROTH_WINDOW_ENDS) {
      const set: CandidateSet = {}
      const parts: string[] = []
      let skip = false
      for (const who of people) {
        const age = Math.ceil((who === 'p1' ? I.p1Age : I.p2Age) || 0)
        const start = Math.max(age, ((who === 'p1' ? I.p1RetireAge : I.p2RetireAge) || 0) + offset)
        const stop = end === 'rmd' ? rmdStartAge(who === 'p1' ? I.p1BirthYear : I.p2BirthYear)
          : end === 'ss' ? (who === 'p1' ? I.p1SSAge : I.p2SSAge) || 0
            : start + 5
        const converts = own.length > 0 ? own.includes(who) : pretaxAt(who, start) > 0
        if (!converts) continue
        // One of the plan's own converters that cannot take this rule would keep its old window; drop the rule instead.
        if (stop <= start) {
          if (own.includes(who)) skip = true
          continue
        }
        Object.assign(set, who === 'p1'
          ? { p1RothConvertOn: 1, p1RothConvertStartAge: start, p1RothConvertEndAge: stop }
          : { p2RothConvertOn: 1, p2RothConvertStartAge: start, p2RothConvertEndAge: stop })
        parts.push(`${who} ${start}–${stop - 1}`)
      }
      const key = JSON.stringify(set)
      if (skip || parts.length === 0 || seen.has(key)) continue
      seen.add(key)
      out.push({ id: `window:+${offset}:${end}`, label: `Convert ${parts.join(', ')}`, set })
    }
  }
  return out
}

/**
 * The Roth strategies for a plan that already carries its window (`rothStrategyVariants` on the windowed plan, since the
 * fill targets and the IRMAA variant depend on the window). A window turned on fresh has no fixed amount, so its
 * "current" strategy converts nothing; the search drops candidates that evaluate the same. `rothStrategyVariants` offers
 * nothing when today's pre-tax balances are 0, but `rothWindowOptions` opens a window on the projected balance, so a
 * saver with no pre-tax money yet still gets the three bracket fills.
 */
export function rothOptions(windowed: FireInputs): Candidate[] {
  const current: Candidate = { id: 'roth:current', label: 'Conversions as entered', set: {} }
  const variants = rothStrategyVariants(windowed)
  if (variants.length > 0) return variants.map(v => ({ id: `roth:${v.id}`, label: v.label, set: v.set }))
  if (strategyGuard(windowed) !== 'noPretax') return [current]
  const fills = ([12, 22, 24] as const)
    .map(b => ({ b, ceiling: bracketCeiling(windowed, b) }))
    .filter(f => f.ceiling > 0)
    .map(f => ({ id: `roth:bracket${f.b}`, label: `Fill the ${f.b}% bracket`, set: { rothMode: 'fill', rothConvertFillTarget: f.ceiling, rothConvertIrmaaCap: 0 } as CandidateSet }))
  return [current, ...fills]
}

/** Whether the plan needs early access: its own projection pays an early-withdrawal penalty in a year someone is under 59½. */
export function needsEarlyAccess(rows: readonly ProjectionRow[], I: FireInputs): boolean {
  return rows.some(r => r.earlyWithdrawalPenalty > 0
    && (r.p1age < EARLY_WITHDRAWAL_AGE || (I.p2Enabled !== 0 && r.p2age < EARLY_WITHDRAWAL_AGE)))
}

/**
 * A 72(t) series for a plan that needs early access, sized from that plan's own projection (`rows`, the SEPP-off sibling):
 * owned by whichever person retires before 59½ with the larger pre-tax balance entering their retirement year, drawn from
 * their 401(k) or Traditional IRA (whichever is larger), starting at their retirement age, with the fixed-amortization
 * payment on that balance at the plan's AFR (5% when blank) over the IRS single life expectancy. Null when nobody
 * retires before 59½ with pre-tax money, or the plan already has a series on.
 */
export function seppSet(I: FireInputs, rows: readonly ProjectionRow[]): CandidateSet | null {
  if (seppIsOn(I)) return null
  const afr = I.sepp72tAFR || 0.05
  let best: { who: SSPartner; kind: 'trad401k' | 'tradIra'; start: number; balance: number } | null = null
  for (const who of (['p1', 'p2'] as const).filter(p => p === 'p1' || I.p2Enabled !== 0)) {
    const start = Math.max(Math.ceil((who === 'p1' ? I.p1Age : I.p2Age) || 0), (who === 'p1' ? I.p1RetireAge : I.p2RetireAge) || 0)
    if (start >= EARLY_WITHDRAWAL_AGE) continue
    const entering = rows.find(r => (who === 'p1' ? r.p1age : r.p2age) === start - 1) ?? rows[0]
    if (!entering) continue
    const k401 = who === 'p1' ? entering.p1k401 : entering.p2k401
    const ira = who === 'p1' ? entering.p1TradIra : entering.p2TradIra
    const kind = k401 >= ira ? 'trad401k' : 'tradIra'
    const balance = Math.max(k401, ira)
    if (balance > 0 && (!best || balance > best.balance)) best = { who, kind, start, balance }
  }
  if (!best) return null
  const amount = calcSEPPAmortization(best.balance, afr, singleLifeExpectancy(best.start))
  return {
    sepp72tEnabled: 1, sepp72tPerson: best.who, sepp72tSourceKind: best.kind, sepp72tStartAge: best.start,
    sepp72tAnnualAmount: Math.round(amount), sepp72tAccountBalance: Math.round(best.balance), sepp72tAFR: afr,
  }
}

/** The SEPP options: as entered first, then a series sized for the plan (when it needs early access and has none), or off (when it has one). */
export function seppOptions(I: FireInputs, rows: readonly ProjectionRow[]): Candidate[] {
  const out: Candidate[] = [{ id: 'sepp:current', label: seppIsOn(I) ? 'SEPP as entered' : 'No SEPP', set: {} }]
  if (seppIsOn(I)) {
    out.push({ id: 'sepp:off', label: 'No SEPP', set: { sepp72tEnabled: 0 } })
  } else if (needsEarlyAccess(rows, I)) {
    const set = seppSet(I, rows)
    if (set) out.push({ id: 'sepp:on', label: `72(t) SEPP of $${(set.sepp72tAnnualAmount ?? 0).toLocaleString('en-US')} a year from ${set.sepp72tPerson}'s ${set.sepp72tSourceKind === 'tradIra' ? 'IRA' : '401(k)'}`, set })
  }
  return out
}

/**
 * Gain harvesting switched the other way from the plan's setting. Empty unless some year has everyone retired and taxable
 * money left, since the projection harvests only in such settled years (all retired, no bridge income, no home sale).
 * The rows carry no unrealized gain, so a taxable balance with none still gets a twin; it scores as its parent and the
 * confirm stage keeps one of the two.
 */
export function harvestOptions(I: FireInputs, rows: readonly ProjectionRow[]): Candidate[] {
  if (!rows.some(r => r.bothRet && (r.p1Taxable || 0) + (r.p2Taxable || 0) > 0)) return []
  const on = I.gainHarvestOn === 1
  return [{ id: on ? 'harvest:off' : 'harvest:on', label: on ? 'No gain harvesting' : 'Harvest gains at 0%', set: { gainHarvestOn: on ? 0 : 1 } }]
}
