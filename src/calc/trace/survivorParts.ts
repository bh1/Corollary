import type { CalcInputs } from '../../types/index.js'
import { RIB_LIM_PIA_SHARE, SURVIVOR_BENEFIT_MIN_AGE, SURVIVOR_BENEFIT_MIN_FACTOR } from '../../constants/financial.js'
import { survivorScenario } from '../survivor.js'
import { ownBenefitFactor, ssCutFactor } from '../ss.js'
import type { ProjectionRow } from '../../types/index.js'
import { MEDICARE } from './parts.js'
import { survivorSpendNode } from './summaryParts.js'
import type { TraceNode, TraceSource } from './types.js'

type Scenario = ReturnType<typeof survivorScenario>
const nameOf = (I: CalcInputs, p: 'p1' | 'p2'): string => (p === 'p1' ? I.p1Name : I.p2Name) || (p === 'p1' ? 'Person 1' : 'Person 2')
const MIN_FACTOR: TraceSource = { kind: 'constant', name: 'SURVIVOR_BENEFIT_MIN_FACTOR' }
const RIB: TraceSource = { kind: 'constant', name: 'RIB_LIM_PIA_SHARE' }

/** The share of the deceased's benefit a survivor gets for the age the widow(er) benefit starts, against their full retirement age for survivors. */
function factorNode(I: CalcInputs, S: Scenario, p: string): TraceNode {
  const birthKey = `${S.surv}BirthYear` as keyof CalcInputs
  const lifeKey = `${S.surv}LifeExp` as keyof CalcInputs
  const start = S.ss.startAge
  const base = { id: `${p}factor`, label: 'Share of the benefit for the age it starts', value: S.ss.factor, format: 'factor' as const }
  if (start >= S.survFRA) {
    return { ...base, source: { kind: 'derived', from: [birthKey, lifeKey], note: `Starts at ${start}, at or after full retirement age for survivors (${S.survFRA.toFixed(2)}), so there is no reduction` } }
  }
  if (start <= SURVIVOR_BENEFIT_MIN_AGE) {
    return { ...base, source: { kind: 'derived', from: [birthKey, lifeKey], note: `Starts at ${start}, the earliest survivor benefits can start, so the lowest rate applies` }, alsoUses: [MIN_FACTOR] }
  }
  return {
    ...base,
    formula: `${SURVIVOR_BENEFIT_MIN_FACTOR} + ({0} − ${SURVIVOR_BENEFIT_MIN_AGE}) ÷ ({1} − ${SURVIVOR_BENEFIT_MIN_AGE}) × (1 − ${SURVIVOR_BENEFIT_MIN_FACTOR})`,
    compute: ([age, fra]) => (age >= fra ? 1 : age <= SURVIVOR_BENEFIT_MIN_AGE ? SURVIVOR_BENEFIT_MIN_FACTOR : SURVIVOR_BENEFIT_MIN_FACTOR + (age - SURVIVOR_BENEFIT_MIN_AGE) / (fra - SURVIVOR_BENEFIT_MIN_AGE) * (1 - SURVIVOR_BENEFIT_MIN_FACTOR)),
    tolerance: 1e-9, alsoUses: [MIN_FACTOR],
    note: 'Rising along a line from the lowest rate at 60 to the full amount at full retirement age',
    children: [
      {
        id: `${p}start`, label: 'Age the survivor benefit starts', value: start, format: 'age',
        source: { kind: 'derived', from: [birthKey, lifeKey, `${S.surv}SS` as keyof CalcInputs, `${S.surv}SSAge` as keyof CalcInputs], note: `Of the ages from ${S.ss.widowAge < SURVIVOR_BENEFIT_MIN_AGE ? SURVIVOR_BENEFIT_MIN_AGE : S.ss.widowAge} to full retirement age, the one that pays ${nameOf(I, S.surv)} the most to life expectancy, own benefit included` },
      },
      { id: `${p}fra`, label: 'Full retirement age for survivors', value: S.survFRA, format: 'age', source: { kind: 'derived', from: [birthKey], note: 'From the birth year' } },
    ],
  }
}

/** What the survivor collects once both benefits have started: the greater of their own benefit and the deceased's, reduced for starting it early. */
export function survivorSSNode(I: CalcInputs, proj: readonly ProjectionRow[], dies: 'p1' | 'p2', p = ''): TraceNode {
  const S = survivorScenario(I, proj, dies)
  const survKey = `${S.surv}SS` as keyof CalcInputs
  const decKey = `${dies}SS` as keyof CalcInputs
  const decClaimKey = `${dies}SSAge` as keyof CalcInputs
  const decBirthKey = `${dies}BirthYear` as keyof CalcInputs
  const own: TraceNode = { id: `${p}own`, label: `${nameOf(I, S.surv)}'s own benefit`, value: S.survSS, format: 'dollar', source: { kind: 'input', key: survKey } }
  const dec = (id: string): TraceNode => ({ id: `${p}${id}`, label: `${nameOf(I, dies)}'s benefit`, value: S.decSS, format: 'dollar', source: { kind: 'input', key: decKey } })
  const root = { id: `${p}survSS`, label: `${nameOf(I, S.surv)}'s survivor benefit`, value: S.ss.result, format: 'dollar' as const }
  const decFactor = ownBenefitFactor(S.decClaim, S.decFRA)
  const claimFactor = (id: string): TraceNode => ({ id: `${p}${id}`, label: 'Claiming-age adjustment on that benefit', value: decFactor, format: 'factor', source: { kind: 'derived', from: [decClaimKey, decBirthKey], note: `${nameOf(I, dies)} claims at ${S.decClaim}; full retirement age ${S.decFRA.toFixed(2)}` } })
  if (!S.ss.claimed) {
    const deathAge = S.ss.deceasedDeathAge
    return {
      ...root, formula: 'max({0}, {1} × {2})', compute: ([o, d, f]) => Math.max(o, d * f), tolerance: 0.01,
      note: `${nameOf(I, dies)} dies at ${deathAge}, before claiming at ${S.decClaim}, so the survivor benefit starts from their PIA`, alsoUses: [MIN_FACTOR],
      children: [
        own,
        {
          id: `${p}base`, label: `${nameOf(I, dies)}'s PIA, with delayed credits earned before death`, value: S.ss.base, format: 'dollar',
          formula: '{0} ÷ {1} × {2}', compute: ([b, f, c]) => (f > 0 ? b / f : b) * c, tolerance: 0.01,
          children: [
            dec('baseDec'), claimFactor('baseFactor'),
            { id: `${p}credit`, label: 'Delayed credits earned before death', value: S.ss.credit, format: 'factor', source: { kind: 'derived', from: [decBirthKey, `${dies}LifeExp` as keyof CalcInputs, 'p1RetireAge'], note: S.ss.credit > 1 ? `Credits for the years past full retirement age up to ${Math.min(deathAge, 70)}` : 'Died at or before full retirement age, so none' } },
          ],
        },
        factorNode(I, S, p),
      ],
    }
  }
  if (!S.ss.rib) {
    return {
      ...root, formula: 'max({0}, {1} × {2})', compute: ([o, d, f]) => Math.max(o, d * f), tolerance: 0.01,
      note: 'A survivor tops up their own benefit, never replaces it', alsoUses: [MIN_FACTOR],
      children: [own, dec('dec'), factorNode(I, S, p)],
      dependsOn: [decClaimKey, decBirthKey],
    }
  }
  const pia = (id: string): TraceNode => ({
    id: `${p}${id}`, label: `${nameOf(I, dies)}'s full-retirement-age benefit (PIA)`, value: S.ss.pia as number, format: 'dollar',
    formula: '{0} ÷ {1}', compute: ([b, f]) => (f > 0 ? b / f : b), tolerance: 0.01,
    children: [dec(`${id}Dec`), claimFactor(`${id}Factor`)],
  })
  return {
    ...root, formula: 'max({0}, min({1} × {2}, {3}))', compute: ([o, pi, f, l]) => Math.max(o, Math.min(pi * f, l)), tolerance: 0.01,
    note: 'The deceased claimed before full retirement age, so the survivor starts from their PIA, capped by the widow(er) limit',
    alsoUses: [MIN_FACTOR, RIB],
    children: [
      own, pia('pia'), factorNode(I, S, p),
      {
        id: `${p}limit`, label: 'Widow(er) limit', value: S.ss.limit as number, format: 'dollar',
        formula: 'max({0}, {1} × {2})', compute: ([b, share, pi]) => Math.max(b, share * pi), tolerance: 0.01,
        children: [dec('limDec'), { id: `${p}ribShare`, label: 'Share of PIA the survivor can get', value: RIB_LIM_PIA_SHARE, format: 'pct', source: RIB }, pia('pia2')],
      },
    ],
  }
}

/** The larger of the two benefits entered. */
export function survivorSSMaxNode(I: CalcInputs): TraceNode {
  const a = I.p1SS || 0
  const b = I.p2SS || 0
  return {
    id: 'ssMax', label: 'Survivor SS benefit, up to', value: Math.max(a, b), format: 'dollar',
    formula: 'max({0}, {1})', compute: ([x, y]) => Math.max(x, y), tolerance: 0.01,
    note: 'The greater of the two benefits, before any reduction for the survivor\'s own claiming age',
    children: [
      { id: 'p1ss', label: `${nameOf(I, 'p1')}'s benefit`, value: a, format: 'dollar', source: { kind: 'input', key: 'p1SS' } },
      { id: 'p2ss', label: `${nameOf(I, 'p2')}'s benefit`, value: b, format: 'dollar', source: { kind: 'input', key: 'p2SS' } },
    ],
  }
}

/** The first full year after a death: survivor spending, healthcare, IRMAA and income tax as a single filer, less their Social Security and pensions. */
export function survivorYear1DrawNode(I: CalcInputs, proj: readonly ProjectionRow[], dies: 'p1' | 'p2'): TraceNode {
  const S = survivorScenario(I, proj, dies)
  const survName = nameOf(I, S.surv)
  const hcKey = (S.medicare ? `${S.surv}MedicareCost` : `${S.surv}HCCost`) as keyof CalcInputs
  const age = S.survAge
  const cut = S.row ? ssCutFactor(I, S.row.year) : 1
  const pensionLeaf = (id: string, label: string, value: number, count: number, note: string): TraceNode => ({
    id, label, value, format: 'dollar',
    source: { kind: 'derived', from: ['pensions'], note: count > 0 ? note : 'No pension entered for this' },
  })
  const hcCost: TraceNode = {
    id: 'hc', label: `${survName}'s healthcare, ${S.medicare ? 'Medicare cost' : 'before Medicare'}`, value: S.hcCost, format: 'dollar',
    source: { kind: 'input', key: hcKey }, alsoUses: [MEDICARE],
    note: age === undefined ? 'No year after retirement is projected, so the Medicare cost is used' : `${survName} is ${age} that year`,
    dependsOn: [`${S.surv}BirthYear` as keyof CalcInputs, 'p1RetireAge', 'healthcareInflationExcess'],
  }
  const kids: TraceNode[] = [
    survivorSpendNode(I),
    S.hcGrowth === 1 ? hcCost : {
      id: 'hc', label: `${survName}'s healthcare, grown to that year`, value: S.hc, format: 'dollar',
      formula: '{0} × {1}', compute: ([cost, g]) => cost * g, tolerance: 0.01,
      children: [
        { ...hcCost, id: 'hcCost' },
        {
          id: 'hcGrowth', label: `Healthcare growth over ${S.yearsFromToday} year${S.yearsFromToday === 1 ? '' : 's'}`, value: S.hcGrowth, format: 'factor',
          formula: '(1 + {0}) ^ {1}', compute: ([excess, years]) => Math.pow(1 + excess, years),
          note: 'Healthcare grows faster than general inflation',
          children: [
            { id: 'hcExcess', label: 'Healthcare inflation above general', value: I.healthcareInflationExcess || 0, format: 'pct', source: { kind: 'input', key: 'healthcareInflationExcess' } },
            { id: 'hcYears', label: 'Years from today', value: S.yearsFromToday, format: 'years', source: { kind: 'derived', from: ['p1RetireAge', 'p1BirthYear'], note: 'The first full year after retirement' } },
          ],
        },
      ],
    },
    S.ssYear1 === S.ss.result && S.ssYear1 > 0
      ? survivorSSNode(I, proj, dies, 'y_')
      : {
        id: 'ss', label: `${survName}'s Social Security`, value: S.ssYear1, format: 'dollar',
        source: { kind: 'derived', from: [`${S.surv}SSAge` as keyof CalcInputs, `${S.surv}BirthYear` as keyof CalcInputs, 'p1RetireAge', ...(cut < 1 ? ['ssCutYear', 'ssCutPayablePct'] as const : [])], note: age === undefined ? 'No year after retirement is projected' : `${survName} is ${age}: the survivor benefit starts at ${S.ss.startAge} and their own at ${S.survClaim}, whichever pays more once started${cut < 1 ? `, times the ${Math.round(cut * 1000) / 10}% still paid after the benefit cut` : ''}` },
      },
    pensionLeaf('own', `${survName}'s own pension`, S.ownPension, S.ownPensionCount, 'Each pension, grown by its cost-of-living share, once the survivor is old enough'),
    pensionLeaf('inh', `${nameOf(I, dies)}'s pension, continued`, S.inheritedPension, S.inheritedPensionCount, 'The deceased\'s pension at its survivor share, with the same cost-of-living growth'),
  ]
  kids.push(
    {
      id: 'irmaa', label: 'IRMAA surcharge, filing single', value: S.irmaa, format: 'dollar', opaque: true,
      source: { kind: 'derived', from: ['p1RetireAge'], note: 'Priced from the survivor\'s income that year at the single-filer IRMAA tiers; part of the draw itself, so solved together with the tax' },
    },
    {
      id: 'tax', label: `${survName}'s income tax, filing single`, value: S.tax, format: 'dollar', opaque: true,
      source: { kind: 'derived', from: ['pensions', 'stateTaxSelection'], note: `Federal and state tax on pensions, taxable Social Security and the ${Math.round(S.pretaxShare * 100)}% pre-tax share of the draw, as a single filer; solved together with the draw` },
    },
  )
  return {
    id: 'draw', label: `${survName}'s year-1 draw`, value: S.draw, format: 'dollar',
    formula: 'max(0, {0} + {1} + {5} + {6} − {2} − {3} − {4})', compute: ([sp, hc, ss, own, inh, irmaa, tax]) => Math.max(0, sp + hc + irmaa + tax - ss - own - inh), tolerance: 0.05,
    note: 'The first full year after retirement, if the other partner had passed at retirement',
    dependsOn: ['inflation', 'p1RetireAge', 'p1BirthYear', 'p2BirthYear'],
    children: kids,
  }
}
