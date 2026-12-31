import { calcFPL, withStateAt } from '../../calc/engine'
import { ACA_FPL_CLIFF, MEDICARE_ELIGIBLE_AGE } from '../../constants/financial'
import { fmt$ } from '../../format/index'
import { inputsPath } from '../inputs/sections'
import type { FireInputs, ProjectionRow } from '../../types/index'

export type DrawOrder = 'normal' | 'roth-first' | 'taxable-then-roth'
export type PhaseOrder = DrawOrder | 'not-applied'

export interface DrawOption {
  id: DrawOrder | 'covered-roth-first'
  label: string
  order: string
  why: string
  watch: string
  active: boolean
}

export interface DrawPhase {
  kind: 'covered' | 'aca'
  order: PhaseOrder
  startYear: number
  endYear: number
  years: number
  p1Ages: [number, number]
  p2Ages: [number, number]
  who: string[]
  magiLo: number
  magiHi: number
  fplLo: number
  fplHi: number
  headroom: number | null
  overCliffYears: number
  netPremium: number
  avgDraw: number
  taxable: [number, number]
  roth: [number, number]
  k401: [number, number]
  taxableRunsOut: number | null
  summary: string
}

export interface DrawdownGuide {
  cliff: number
  phases: DrawPhase[]
  options: DrawOption[]
  gateNote: string
}

const COVERED_TOGGLE = "While on a partner's plan, draw Roth before taxable and 401(k)?"

const onMarketplaceWindow = (r: ProjectionRow, p2on: boolean): boolean =>
  (r.p1ret && r.p1age < MEDICARE_ELIGIBLE_AGE) || (p2on && r.p2ret && r.p2age < MEDICARE_ELIGIBLE_AGE)

const rowOrder = (I: FireInputs, r: ProjectionRow): PhaseOrder => {
  if (!r.acaApplies) return r.acaTaxFreeFirst ? 'roth-first' : 'normal'
  if (!I.acaTaxFreeFirst) return 'normal'
  if (!r.acaTaxFreeFirst) return 'not-applied'
  return I.acaTaxFreeFirst === 2 ? 'taxable-then-roth' : 'roth-first'
}

const taxable = (r: ProjectionRow): number => r.p1Taxable + r.p2Taxable
const roth = (r: ProjectionRow): number => r.p1Roth + r.p2Roth
const pretax = (r: ProjectionRow): number => r.p1k401 + r.p2k401

export const DRAW_OPTIONS: Omit<DrawOption, 'active'>[] = [
  {
    id: 'normal',
    label: 'Normal',
    order: 'Taxable, then 457(b), then 401(k) and IRA, then Roth, then HSA.',
    why: 'Spends the money taxed least first and lets Roth compound the longest. It is the usual tax-efficient order.',
    watch: 'Once taxable runs out, every 401(k) dollar counts in full toward ACA income. One large withdrawal can cross the 400% cliff and lose the whole subsidy for the year.',
  },
  {
    id: 'roth-first',
    label: 'Roth first',
    order: 'Roth, then taxable, then 457(b), then 401(k) and IRA, then HSA.',
    why: 'Roth withdrawals add nothing to ACA income, so spending can be large and income stays at wages and Social Security only. It is the surest way to stay under 400%.',
    watch: 'It spends your most flexible tax-free money first. Taxable and the 401(k) keep growing, so forced 401(k) withdrawals later are larger.',
  },
  {
    id: 'taxable-then-roth',
    label: 'Taxable, then Roth',
    order: 'Taxable, then Roth, then 457(b), then 401(k) and IRA, then HSA.',
    why: 'A taxable sale counts only its gain share as income, and gains are taxed at low rates. Roth keeps compounding and the 401(k) stays untouched while cheaper money remains.',
    watch: 'There is no income ceiling: each taxable dollar adds income. Check the headroom under the cliff in each year below. Dividends and interest count only as far as you enter them: the dividend estimate in the ACA inputs, or the dividend and interest yields under Balances.',
  },
  {
    id: 'covered-roth-first',
    label: "Roth first while on a partner's plan",
    order: "Applies only in years a retired person is on their working partner's employer plan: Roth first, as above.",
    why: 'Nobody is on a marketplace plan then, so income is not tested. But selling taxable now would use up the money you want for the ACA years that follow, so Roth pays instead.',
    watch: "It ends the year the partner retires. It needs the partner-plan setting under Healthcare costs, and it spends Roth in years when income would not have mattered.",
  },
]

export function buildDrawdownGuide(I: FireInputs, proj: ProjectionRow[]): DrawdownGuide {
  const p2on = I.p2Enabled !== 0
  const gainPct = Math.round((I.taxableGainFraction ?? 0.5) * 100)

  const start = proj.findIndex(r => onMarketplaceWindow(r, p2on))
  const cliff = calcFPL(withStateAt(I, Math.max(0, start))) * (ACA_FPL_CLIFF / 100)
  const window: ProjectionRow[] = []
  if (start >= 0) {
    for (let i = start; i < proj.length && onMarketplaceWindow(proj[i]!, p2on); i++) window.push(proj[i]!)
  }

  const groups: { kind: 'covered' | 'aca'; order: PhaseOrder; rows: ProjectionRow[] }[] = []
  for (const r of window) {
    const kind = r.acaApplies ? 'aca' : 'covered'
    const order = rowOrder(I, r)
    const last = groups[groups.length - 1]
    if (last && last.kind === kind && last.order === order) last.rows.push(r)
    else groups.push({ kind, order, rows: [r] })
  }

  const phases: DrawPhase[] = groups.map(({ kind, order, rows }) => {
    const first = rows[0]!
    const last = rows[rows.length - 1]!
    const magis = rows.map(r => r.acaMagi)
    const magiHi = kind === 'aca' ? Math.max(...magis) : 0
    const who = [
      (kind === 'aca' ? rows.some(r => r.p1OnAca) : rows.some(r => r.p1ret && r.p1age < MEDICARE_ELIGIBLE_AGE)) && I.p1Name,
      p2on && (kind === 'aca' ? rows.some(r => r.p2OnAca) : rows.some(r => r.p2ret && r.p2age < MEDICARE_ELIGIBLE_AGE)) && I.p2Name,
    ].filter((n): n is string => !!n)
    const startTaxable = taxable(first)
    const dry = rows.find(r => startTaxable > 0 && taxable(r) < 1_000)
    const base: DrawPhase = {
      kind, order,
      startYear: first.year, endYear: last.year, years: rows.length,
      p1Ages: [first.p1age, last.p1age], p2Ages: [first.p2age, last.p2age],
      who,
      magiLo: kind === 'aca' ? Math.min(...magis) : 0, magiHi,
      fplLo: kind === 'aca' ? Math.min(...rows.map(r => r.acaFplPct)) : 0,
      fplHi: kind === 'aca' ? Math.max(...rows.map(r => r.acaFplPct)) : 0,
      headroom: kind === 'aca' ? cliff - magiHi : null,
      overCliffYears: kind === 'aca' ? rows.filter(r => r.acaFplPct > 4).length : 0,
      netPremium: rows.reduce((s, r) => s + r.acaNetPremium, 0),
      avgDraw: rows.reduce((s, r) => s + r.netDraw, 0) / rows.length,
      taxable: [startTaxable, taxable(last)],
      roth: [roth(first), roth(last)],
      k401: [pretax(first), pretax(last)],
      taxableRunsOut: dry ? dry.year : null,
      summary: '',
    }
    return { ...base, summary: describe(I, base, gainPct, cliff) }
  })

  const active: Record<DrawOption['id'], boolean> = {
    normal: !I.acaTaxFreeFirst,
    'roth-first': I.acaTaxFreeFirst === 1,
    'taxable-then-roth': I.acaTaxFreeFirst === 2,
    'covered-roth-first': I.coveredYearsRothFirst === 1,
  }
  return {
    cliff,
    phases,
    options: DRAW_OPTIONS.map(o => ({ ...o, active: active[o.id] })),
    gateNote: `The ACA order applies only in a year someone is on a marketplace plan, a benchmark premium is entered, and the income already fixed for that year (wages, Social Security, bridge income, conversions) is under ${fmt$(cliff)}, the 400% cliff, and, outside a Medicaid-expansion state, at least 100% of the poverty line. Any other year uses the normal order.`,
  }
}

function describe(I: FireInputs, p: DrawPhase, gainPct: number, cliff: number): string {
  const names = p.who.join(' and ')
  const is = p.who.length > 1 ? 'are' : 'is'
  const range = p.startYear === p.endYear ? `${p.startYear}` : `${p.startYear}–${p.endYear}`
  const pctRange = p.fplLo === p.fplHi || Math.round(p.fplLo * 100) === Math.round(p.fplHi * 100)
    ? `${Math.round(p.fplHi * 100)}%` : `${Math.round(p.fplLo * 100)}–${Math.round(p.fplHi * 100)}%`
  const money = (lo: number, hi: number) => (Math.round(lo / 1000) === Math.round(hi / 1000) ? fmt$(Math.round(hi / 1000) * 1000) : `${fmt$(Math.round(lo / 1000) * 1000)} to ${fmt$(Math.round(hi / 1000) * 1000)}`)

  if (p.kind === 'covered') {
    const covered = (I.p1CoveredByPartnerPlan === 1 && p.who.includes(I.p1Name))
      ? [I.p1Name, I.p2Name] : [I.p2Name, I.p1Name]
    const lead = `${names} ${is} on ${covered[1]}'s employer plan while ${covered[1]} works, so there is no marketplace premium and the ACA does not test income in ${range}.`
    if (p.order === 'roth-first') {
      return `${lead} Spending beyond ${covered[1]}'s pay (about ${fmt$(p.avgDraw)} a year) comes from Roth, so nothing is sold from taxable and that money is still there when ACA years begin (taxable ${fmt$(p.taxable[0])} to ${fmt$(p.taxable[1])}).`
    }
    return `${lead} Spending beyond ${covered[1]}'s pay (about ${fmt$(p.avgDraw)} a year) comes out in the normal order, taxable first, so taxable falls from ${fmt$(p.taxable[0])} to ${fmt$(p.taxable[1])} before ACA years begin. To keep it for the ACA years, turn on "${COVERED_TOGGLE}" (${inputsPath('aca')}).`
  }

  const cliffLine = p.overCliffYears > 0
    ? `${p.overCliffYears} of ${p.years} years end over the ${fmt$(cliff)} cliff, which loses the whole subsidy in those years.`
    : `The tightest year leaves ${fmt$(p.headroom ?? 0)} under the ${fmt$(cliff)} cliff.`
  const incomeLine = `Income counted is ${money(p.magiLo, p.magiHi)} a year (${pctRange} of the poverty line). ${cliffLine}`

  if (p.order === 'roth-first') {
    return `${names} ${is} on a marketplace plan in ${range}. Roth pays for spending (about ${fmt$(p.avgDraw)} a year) and Roth withdrawals add nothing to income, so what counts is only wages, Social Security, bridge income and conversions. ${incomeLine} Roth goes from ${fmt$(p.roth[0])} to ${fmt$(p.roth[1])}.`
  }
  if (p.order === 'taxable-then-roth') {
    const dry = p.taxableRunsOut ? ` Taxable runs out in ${p.taxableRunsOut} and Roth takes over; the 401(k) stays untouched.` : ' The 401(k) stays untouched.'
    return `${names} ${is} on a marketplace plan in ${range}. Taxable is sold first (about ${fmt$(p.avgDraw)} a year) and only its gain share counts as income: ${gainPct}% of today's balance, then more as it grows, less after deposits such as sale proceeds.${dry} ${incomeLine} There is no income ceiling, so check that headroom each year.`
  }
  if (p.order === 'not-applied') {
    return `${names} ${is} on a marketplace plan in ${range}. The ACA withdrawal order is set but did not apply here: no benchmark premium is entered, income fixed before withdrawals is already over the cliff, or it is under 100% of the poverty line outside a Medicaid-expansion state. The normal order was used. ${incomeLine}`
  }
  const dry = p.taxableRunsOut ? ` Taxable runs out in ${p.taxableRunsOut}, after which every 401(k) dollar counts in full.` : ''
  return `${names} ${is} on a marketplace plan in ${range}. Withdrawals follow the normal order: taxable, then 401(k), then Roth.${dry} ${incomeLine}${p.overCliffYears > 0 ? ` To protect the credit, set the withdrawal order in ${inputsPath('aca')} to Roth first or Taxable, then Roth.` : ''}`
}
