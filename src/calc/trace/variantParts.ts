import type { CalcInputs, ProjectionRow } from '../../types/index.js'
import { BARISTA_FIRE_INCOME, CHUBBY_FIRE_SPEND_MULT, CONSERVATIVE_FIRE_SWR, FAT_FIRE_SPEND_MULT, LEAN_FIRE_SPEND_MULT } from '../../constants/financial.js'
import { TIER_SPEND, conservativeSwr, fireTargetParts, fireTargetToday } from '../fire.js'
import { MEDICARE, portfolioNowNode, targetNode } from './parts.js'
import type { TraceNode } from './types.js'

export const VARIANT_KEYS = ['lean', 'barista', 'chubby', 'fat', 'flamingo', 'conservative'] as const
export type VariantKey = (typeof VARIANT_KEYS)[number]

export const VARIANT_NAME: Record<VariantKey, string> = {
  lean: 'LeanFIRE', barista: 'BaristaFIRE', chubby: 'ChubbyFIRE', fat: 'FatFIRE', flamingo: 'Flamingo FIRE', conservative: 'Conservative FIRE',
}

const SPEND_MULT = { lean: LEAN_FIRE_SPEND_MULT, chubby: CHUBBY_FIRE_SPEND_MULT, fat: FAT_FIRE_SPEND_MULT } as const
type ScaledKey = keyof typeof SPEND_MULT

const sum = (v: number[]): number => v.reduce((a, b) => a + b, 0)
const pctText = (m: number): string => `${parseFloat((m * 100).toFixed(3))}%`

/** The plan as each FIRE style lives it: its own spending or withdrawal rate, everything else unchanged. */
const variantHousehold = (I: CalcInputs, key: VariantKey): CalcInputs =>
  key === 'flamingo' ? I
    : key === 'conservative' ? { ...I, swr: conservativeSwr(I) }
      : { ...I, annualSpend: TIER_SPEND[key](I.annualSpend || 0) }

/** The portfolio each FIRE style needs today, with no Social Security counted: the plan's own target at that style's spending or rate, exactly as FIRE Summary's spending levels show it. */
export function variantTarget(I: CalcInputs, key: VariantKey): number {
  const target = fireTargetToday(variantHousehold(I, key))
  return key === 'flamingo' ? target / 2 : target
}

/** Today's portfolio as a share of a FIRE style's target. */
export const variantFunded = (I: CalcInputs, proj: readonly ProjectionRow[], key: VariantKey): number => {
  const target = variantTarget(I, key)
  return target > 0 ? proj[0].combined / target : 0
}

/** Today's healthcare, which every spending level carries in full: the Medicare cost from 65, the pre-Medicare cost before. */
export const healthcareToday = (I: CalcInputs): number => {
  const { p1hc, p2hc } = fireTargetParts(I, I.p1Age || 0, I.p2Age || 0, 1)
  return p1hc + p2hc
}

const spendLeaf = (I: CalcInputs): TraceNode => ({ id: 'spend', label: 'Spending in retirement', value: I.annualSpend || 0, format: 'dollar', source: { kind: 'input', key: 'annualSpend' } })

/** Both people's healthcare as it costs today, not grown: what every spending level adds. */
function healthcareNode(I: CalcInputs): TraceNode {
  const p2on = I.p2Enabled !== 0
  const parts = fireTargetParts(I, I.p1Age || 0, I.p2Age || 0, 1)
  const person = (p: 'p1' | 'p2', name: string, medicare: boolean, value: number): TraceNode => ({
    id: p === 'p1' ? 'hc1' : 'hc2', label: `${name}'s healthcare, ${medicare ? 'Medicare cost' : 'before Medicare'}`, value, format: 'dollar',
    source: { kind: 'input', key: `${p}${medicare ? 'MedicareCost' : 'HCCost'}` }, dependsOn: [`${p}BirthYear`],
  })
  return {
    id: 'hc', label: 'Healthcare', value: parts.p1hc + parts.p2hc, format: 'dollar',
    formula: p2on ? '{0} + {1}' : '{0}', compute: sum, tolerance: 0.01, alsoUses: [MEDICARE],
    note: 'Not scaled: every level carries the same healthcare',
    dependsOn: ['p2Enabled'],
    children: [person('p1', I.p1Name || 'Person 1', parts.p1Medicare, parts.p1Base), ...(p2on ? [person('p2', I.p2Name || 'Person 2', parts.p2Medicare, parts.p2Base)] : [])],
  }
}

function scaledSpendNode(I: CalcInputs, key: ScaledKey): TraceNode {
  const mult = SPEND_MULT[key]
  return {
    id: 'scaled', label: `Spending at ${pctText(mult)}`, value: (I.annualSpend || 0) * mult, format: 'dollar',
    formula: `{0} × ${pctText(mult)}`, compute: ([s]) => s * mult, tolerance: 0.01,
    note: `${VARIANT_NAME[key]} lives on ${pctText(mult)} of your retirement spend`,
    children: [spendLeaf(I)],
  }
}

const swrLeaf = (I: CalcInputs): TraceNode => ({ id: 'swr', label: 'Safe withdrawal rate', value: I.swr, format: 'pct', source: { kind: 'input', key: 'swr' } })

/** Yearly spending plus healthcare at a scaled level, shown under each gauge as the cost per year. */
export function variantAnnualNode(I: CalcInputs, key: ScaledKey): TraceNode {
  const hc = healthcareNode(I)
  const scaled = scaledSpendNode(I, key)
  return {
    id: `${key}Annual`, label: `${VARIANT_NAME[key]} yearly cost`, value: scaled.value + hc.value, format: 'dollar',
    formula: '{0} + {1}', compute: sum, tolerance: 0.01, children: [scaled, hc],
  }
}

/** The withdrawal rate Conservative FIRE uses: yours, but never above the conservative cap. */
export function conservativeSwrNode(I: CalcInputs): TraceNode {
  return {
    id: 'consSwr', label: 'Conservative withdrawal rate', value: conservativeSwr(I), format: 'pct',
    formula: `min({0}, ${pctText(CONSERVATIVE_FIRE_SWR)})`,
    compute: ([swr]) => conservativeSwr({ swr }),
    note: `Your rate, capped at ${pctText(CONSERVATIVE_FIRE_SWR)}`,
    children: [swrLeaf(I)],
  }
}

function baristaSpendNode(I: CalcInputs): TraceNode {
  return {
    id: 'draw', label: 'Spending after part-time income', value: TIER_SPEND.barista(I.annualSpend || 0), format: 'dollar',
    formula: 'max(0, {0} − {1})', compute: ([spend, income]) => Math.max(0, spend - income), tolerance: 0.01,
    children: [
      spendLeaf(I),
      { id: 'income', label: 'Part-time income', value: BARISTA_FIRE_INCOME, format: 'dollar', source: { kind: 'assumption', note: 'BaristaFIRE assumes this much part-time income, held flat in today\'s dollars' } },
    ],
  }
}

export function variantTargetNode(I: CalcInputs, proj: readonly ProjectionRow[], key: VariantKey): TraceNode {
  const label = `${VARIANT_NAME[key]} target`
  if (key === 'flamingo') {
    return {
      id: 'vtarget', label, value: variantTarget(I, key), format: 'dollar',
      formula: '{0} ÷ 2', compute: ([t]) => t / 2, tolerance: 0.5,
      note: 'Half of the plan\'s own target today, before Social Security',
      children: [targetNode(I, proj, 0, { label: 'FIRE target today, before Social Security' })],
    }
  }
  return {
    id: 'vtarget', label, value: variantTarget(I, key), format: 'dollar',
    formula: '({0} + {1}) ÷ {2}', compute: ([spend, hc, swr]) => (swr > 0 ? (spend + hc) / swr : 0), tolerance: 0.5,
    note: 'Before Social Security, worked out the way the plan\'s own target today is',
    children: [
      key === 'conservative' ? spendLeaf(I) : key === 'barista' ? baristaSpendNode(I) : scaledSpendNode(I, key),
      healthcareNode(I),
      key === 'conservative' ? conservativeSwrNode(I) : swrLeaf(I),
    ],
  }
}

export function variantFundedNode(I: CalcInputs, proj: readonly ProjectionRow[], key: VariantKey): TraceNode {
  return {
    id: 'vfunded', label: `${VARIANT_NAME[key]} funded`, value: variantFunded(I, proj, key), format: 'pct',
    formula: '{0} ÷ {1}', compute: ([portfolio, t]) => (t > 0 ? portfolio / t : 0), tolerance: 1e-6,
    note: 'Today\'s portfolio against this level\'s target',
    children: [portfolioNowNode(I, proj), variantTargetNode(I, proj, key)],
  }
}

export function variantSurplusNode(I: CalcInputs, proj: readonly ProjectionRow[], key: VariantKey): TraceNode {
  return {
    id: 'vsurplus', label: `Portfolio against the ${VARIANT_NAME[key]} target`, value: proj[0].combined - variantTarget(I, key), format: 'dollar',
    formula: '{0} − {1}', compute: ([x, y]) => x - y, tolerance: 0.01,
    note: 'Negative is still needed to reach this target; positive is the amount above it',
    children: [portfolioNowNode(I, proj), variantTargetNode(I, proj, key)],
  }
}
