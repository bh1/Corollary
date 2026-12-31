import type { FireInputs } from '../../types/index'
import { seppIsOn } from '../../calc/tax'
import { PMI_CANCEL_LTV } from '../../constants/financial'

export type InputKey = keyof FireInputs
export type PersonPrefix = 'p1' | 'p2'
export type PersonSuffix = { [K in InputKey]: K extends `p1${infer S}` ? S : never }[InputKey]
export type VehicleSuffix = { [K in InputKey]: K extends `v1${infer S}` ? S : never }[InputKey]
export type Tier = 'S' | 'A'

export interface HouseholdEntry {
  key: InputKey
  /** Shown above the people's rows, because it decides what they are. Other household rows follow them. */
  first?: true
  /** The one person the value is about, whose column it goes in. Without it the value spans the columns. */
  owner?: (inputs: FireInputs) => PersonPrefix
  /** Its control sits in another entry's row, so it has none of its own. */
  inRowOf?: InputKey
  tier?: 'A'
  visible?: (inputs: FireInputs) => boolean
  extraKeys?: InputKey[]
}

export interface PersonEntry {
  key: PersonSuffix
  tier?: 'A'
  visible?: (inputs: FireInputs, person: PersonPrefix) => boolean
  extraKeys?: InputKey[]
}

export interface VehicleEntry {
  key: VehicleSuffix
  tier?: 'A'
}

export interface InputsSection {
  id: string
  label: string
  tier: Tier
  household: HouseholdEntry[]
  person: PersonEntry[]
  vehicle: VehicleEntry[]
  /** Edited on this tab instead of the Inputs tab; the manifest still lists its keys for Compare and the Plan Summary. */
  host?: 'aca'
}

export interface InputsGroup {
  id: string
  label: string
  sections: InputsSection[]
}

export const PERSON_PREFIXES: readonly PersonPrefix[] = ['p1', 'p2']
export const VEHICLE_PREFIXES = ['v1', 'v2'] as const

function section(
  id: string,
  label: string,
  tier: Tier,
  lists: { household?: (InputKey | HouseholdEntry)[]; person?: (PersonSuffix | PersonEntry)[]; vehicle?: VehicleSuffix[] },
): InputsSection {
  return {
    id,
    label,
    tier,
    household: (lists.household ?? []).map(e => (typeof e === 'string' ? { key: e } : e)),
    person: (lists.person ?? []).map(e => (typeof e === 'string' ? { key: e } : e)),
    vehicle: (lists.vehicle ?? []).map(key => ({ key })),
  }
}

const a = <K extends string>(key: K) => ({ key, tier: 'A' as const })

const homeOn = (i: FireInputs) => Number(i.homeEnabled) === 1
const homeOwned = (i: FireInputs) => homeOn(i) && Number(i.homeOwnedNow) === 1
const homeBuying = (i: FireInputs) => homeOn(i) && !homeOwned(i)
const homeOwing = (i: FireInputs) => homeOwned(i) && i.homeBalanceOwed > 0
const partnerOn = (i: FireInputs) => Number(i.p2Enabled) !== 0
const bridgeOn = (i: FireInputs, p: PersonPrefix) => Number(i[`${p}BridgeEnabled`]) === 1
const seppOn = (i: FireInputs) => seppIsOn(i)
const onBreak = (i: FireInputs, p: PersonPrefix) => Number(i[`${p}BreakEnabled`]) === 1
const insOn = (i: FireInputs, p: PersonPrefix) => Number(i[`${p}LifeInsEnabled`]) === 1
const ssCutOn = (i: FireInputs) => Number(i.ssCutEnabled) === 1
/** A row that only shows once a switch or choice above it is on, so it is indented under it. */
export const isUnderSwitch = (e: { visible?: HouseholdEntry['visible'] | PersonEntry['visible'] }): boolean => e.visible !== undefined && e.visible !== partnerOn
const seppOwner = (i: FireInputs): PersonPrefix => (partnerOn(i) && i.sepp72tPerson === 'p2' ? 'p2' : 'p1')
const magiManual = (i: FireInputs) => Number(i.acaMagiAuto) !== 1
const fillOn = (i: FireInputs) => i.rothMode === 'fill'
const rothOn = (i: FireInputs, p: PersonPrefix) => Number(i[`${p}RothConvertOn`]) === 1

export const INPUT_GROUPS: readonly InputsGroup[] = [
  {
    id: 'household',
    label: 'Household',
    sections: [
      section('people', 'People', 'S', {
        household: [{ key: 'p2Enabled', first: true, extraKeys: ['filingStatus'] }],
        person: ['Name', 'BirthYear'],
      }),
      section('filing', 'Filing status & state', 'S', {
        household: [
          'filingStatus', { key: 'stateTaxSelection', extraKeys: ['stateTaxRate'] },
          { key: 'stateMoveSelection' as const, tier: 'A' as const, extraKeys: ['stateMoveAge' as const] },
        ],
      }),
    ],
  },
  {
    id: 'income',
    label: 'Income',
    sections: [
      section('wages', 'Wages', 'S', {
        person: ['Salary', 'Bonus', 'SalaryGrowth', a('SalaryCap')],
      }),
      section('rsu-grants', 'RSU grants', 'A', { person: ['RsuGrants'] }),
      section('self-employment', 'Self-employment', 'A', { person: ['NetSEEarnings'] }),
      section('pensions', 'Pensions', 'S', { household: ['pensions'] }),
      section('social-security', 'Social Security', 'S', {
        household: [a('ssCutEnabled'), { key: 'ssCutYear', visible: ssCutOn }, { key: 'ssCutPayablePct', visible: ssCutOn }],
        person: ['SS', 'SSAge'],
      }),
    ],
  },
  {
    id: 'savings',
    label: 'Saving',
    sections: [
      section('workplace', 'Workplace plan', 'S', {
        person: [
          'ContribRate',
          'Match',
          a('MegaBackdoorContrib'),
          a('457bContribRate'),
          a('NormalRetirementAge'),
          a('457bUnderutilizedRoom'),
        ],
      }),
      section('iras', 'IRAs', 'S', {
        person: ['TradIraContrib', 'RothContrib', a('CoveredByWorkplacePlan'), a('TradIraConvertAmt')],
      }),
      section('hsa', 'HSA', 'S', {
        household: ['hsaCoverageType'],
        person: ['HSAEmployee', 'HSAEmployer', a('HSAQualifiedMedicalSpend')],
      }),
      section('self-employed-plans', 'Self-employed plans', 'A', {
        person: ['Solo401kContribRate', 'SEEmployerRate', 'SimpleContrib', 'SimpleMatchRate', 'SimpleFirstContribYear'],
      }),
    ],
  },
  {
    id: 'accounts',
    label: 'Balances',
    sections: [
      section('balances', 'Balances', 'S', {
        household: [a('taxableGainFraction'), { key: 'taxableQualifiedYield' as const, tier: 'A' as const }, { key: 'taxableOrdinaryYield' as const, tier: 'A' as const }],
        person: [
          'Trad401kBalance',
          'Roth401kBalance',
          'TradIraBalance',
          'RothIraBalance',
          'HsaBalance',
          'TaxableBalance',
          'CashBalance',
          a('457bBalance'),
          a('Solo401kBalance'),
          a('SepIraBalance'),
          a('SimpleIraBalance'),
        ],
      }),
      section('ira-basis', 'IRA basis & Roth history', 'A', {
        person: ['TradIraBasis', 'RothContribBasis', 'RothFirstContributionYear', 'RothConversions'],
      }),
      section('inherited', 'Inherited IRAs & deferred comp', 'A', {
        person: ['InheritedIraEntries', 'NqdcDeferrals'],
      }),
      section('ira-exceptions', 'Early-withdrawal exceptions', 'A', {
        person: ['Rule55', 'IraFirstHomeBuyerAmt', 'IraHigherEdAmt', 'IraMedicalAmt', 'IraHealthInsUnemployedAmt'],
      }),
    ],
  },
  {
    id: 'plan',
    label: 'Retirement',
    sections: [
      section('timing', 'Timing', 'S', { person: ['RetireAge', 'LifeExp'] }),
      section('spending', 'Spending', 'S', {
        household: ['currentAnnualSpend', 'annualSpend', 'swr', 'spendPhases'],
      }),
      section('healthcare', 'Healthcare costs', 'S', {
        person: ['HCCost', 'MedicareCost', { key: 'CoveredByPartnerPlan', tier: 'A', visible: partnerOn }],
        household: [a('irmaaLifeChangeAppeal')],
      }),
      section('assumptions', 'Assumptions', 'S', {
        household: [
          'returnAccum',
          'returnRetire',
          'inflation',
          a('returnStdDev'),
          a('healthcareInflationExcess'),
          a('housingInflationExcess'),
          a('bequestTarget'),
        ],
      }),
    ],
  },
  {
    id: 'home',
    label: 'Home & debts',
    sections: [
      section('home', 'Home', 'S', {
        household: [
          'currentAnnualRent',
          'homeEnabled',
          { key: 'homeOwnedNow', visible: homeOn },
          ...(['homeValueToday', 'homeBalanceOwed'] as const).map(key => ({ key, visible: homeOwned })),
          ...(['homeMonthlyPI', 'homeYearsLeft'] as const).map(key => ({ key, visible: homeOwing })),
          { key: 'homePmiMonthly', visible: i => homeOwing(i) && (i.homePmiMonthly > 0 || i.homeBalanceOwed > PMI_CANCEL_LTV * (i.homePurchasePrice || i.homeValueToday)) },
          { key: 'homePurchasePrice', visible: homeOn },
          ...(['homeDownPct', 'homeMortgageRate', 'homeMortgageTerm', 'homePmiPct', 'homePurchaseP1Age'] as const).map(key => ({ key, visible: homeBuying })),
          ...(['homePropertyTaxPct', 'homeInsuranceMaint', 'homeInsurance', 'homeAppreciation', 'homeKeepAtRetire'] as const).map(key => ({ key, visible: homeOn })),
          { key: 'homeExtraMonthlyPayment', visible: i => homeBuying(i) || homeOwing(i) },
        ],
      }),
      section('debts', 'Debts', 'S', { person: ['DebtBalance', 'DebtMonthlyPayment', 'DebtRate'] }),
      section('vehicles', 'Vehicles', 'S', { vehicle: ['Label', 'LoanBalance', 'MonthlyPayment', 'LoanRate'] }),
    ],
  },
  {
    id: 'life',
    label: 'Life events',
    sections: [
      section('life-expenses', 'Life expenses', 'S', { household: ['lifeExpenses'] }),
      section('windfalls', 'Windfalls', 'S', { household: ['windfalls'] }),
      section('long-term-care', 'Long-term care', 'S', { household: ['longTermCareEvents'] }),
      section('career-break', 'Career break', 'S', {
        person: [
          'BreakEnabled',
          { key: 'BreakStartAge', visible: onBreak },
          { key: 'BreakEndAge', visible: onBreak },
          { key: 'BreakIncome', visible: onBreak },
          { key: 'BreakReturnSalary', visible: onBreak },
        ],
      }),
      section('life-insurance', 'Life insurance', 'S', {
        person: ['LifeInsEnabled', { key: 'LifeInsuranceBenefit', visible: insOn }, { key: 'LifeInsEndAge', visible: insOn }],
      }),
    ],
  },
  {
    id: 'advanced',
    label: 'Strategies',
    sections: [
      section('roth-strategy', 'Roth conversions', 'A', {
        household: [{ key: 'rothMode', first: true }, { key: 'rothConvertFillTarget', first: true, visible: fillOn }, { key: 'rothConvertIrmaaCap', first: true, visible: fillOn }],
        person: ['RothConvertOn', { key: 'RothConvertStartAge', visible: rothOn }, { key: 'RothConvertEndAge', visible: rothOn }, { key: 'RothConvertAmt', visible: rothOn }],
      }),
      section('gain-harvest', 'Gain harvesting', 'A', { household: ['gainHarvestOn'] }),
      section('spend-rule', 'Spending rule', 'A', {
        household: ['spendRule', 'guardFloor', 'guardCeiling', 'abwReturn', 'vanguardRaiseCap', 'vanguardCutCap'],
      }),
      section('bridge', 'Bridge income', 'A', {
        person: ['BridgeEnabled', { key: 'BridgeIncome', visible: bridgeOn }, { key: 'BridgeType', visible: bridgeOn }, { key: 'BridgeStartAge', visible: bridgeOn }, { key: 'BridgeEndAge', visible: bridgeOn }],
      }),
      section('sepp', '72(t) SEPP', 'A', {
        household: [
          'sepp72tEnabled',
          { key: 'sepp72tPerson', inRowOf: 'sepp72tEnabled', visible: i => seppOn(i) && partnerOn(i) },
          ...(['sepp72tSourceKind', 'sepp72tStartAge', 'sepp72tAnnualAmount', 'sepp72tAccountBalance', 'sepp72tAFR'] as const).map(key => ({ key, visible: seppOn, owner: seppOwner })),
        ],
      }),
      { ...section('aca', 'ACA inputs', 'A', {
        household: [
          'acaHouseholdSize',
          'acaStateExpanded',
          'benchmarkPremium',
          'acaQuoteP1',
          { key: 'acaQuoteP2', inRowOf: 'acaQuoteP1', visible: partnerOn },
          'acaQuoteOther',
          'acaIndexingIncomeGrowth',
          'acaMagiAuto',
          { key: 'acaMAGI', visible: magiManual },
          'acaCapitalGains',
          'acaTaxFreeFirst',
          { key: 'coveredYearsRothFirst', visible: partnerOn },
          'retirementPretaxFirst',
        ],
      }), host: 'aca' },
      section('survivor', 'Survivor planning', 'A', { household: ['survivorSpendPct'] }),
      section('irs-limits', 'IRS limits', 'A', {
        household: [
          'irs401kLimit',
          'irsIraLimit',
          'irsIraCatchupLimit',
          'irs415cLimit',
          'irsHsaSelfLimit',
          'irsHsaFamilyLimit',
          'irsHsaCatchupLimit',
          'irsSimpleLimit',
          'irsSimpleCatchupLimit',
          'irsSimpleSuperCatchupLimit',
          'irs401aSeventeenLimit',
        ],
      }),
    ],
  },
]

const SECTION_BY_ID = new Map(INPUT_GROUPS.flatMap(g => g.sections.map(s => [s.id, s] as const)))
const GROUP_BY_SECTION_ID = new Map(INPUT_GROUPS.flatMap(g => g.sections.map(s => [s.id, g] as const)))
const GROUP_BY_ID = new Map(INPUT_GROUPS.map(g => [g.id, g] as const))

export function getSection(id: string): InputsSection | undefined {
  return SECTION_BY_ID.get(id)
}

export function getGroupOfSection(sectionId: string): InputsGroup | undefined {
  return GROUP_BY_SECTION_ID.get(sectionId)
}

export interface KeyHome {
  sectionId: string
  /** An Advanced-only entry inside a Simple section: hidden until it holds a value, is touched or Show more fields is used. */
  advancedEntry: boolean
}

/** The manifest entry whose control edits an input. */
export interface FieldHome extends KeyHome {
  entryKey: InputKey
}

// Reverse of sectionKeys: where an input is edited. A key listed twice keeps its first home.
const KEY_HOME = new Map<InputKey, KeyHome>()
// The same for links, which need the control itself: an entry of its own beats riding along in another
// entry's (filing status follows the partner toggle but has its own select in Filing status & state).
const FIELD_HOME = new Map<InputKey, FieldHome>()
for (const g of INPUT_GROUPS) {
  for (const s of g.sections) {
    const add = (key: InputKey, extra: InputKey[] | undefined, entryTier: 'A' | undefined) => {
      const home = { sectionId: s.id, advancedEntry: s.tier === 'S' && entryTier === 'A' }
      for (const k of [key, ...(extra ?? [])]) {
        if (!KEY_HOME.has(k)) KEY_HOME.set(k, home)
        const field = FIELD_HOME.get(k)
        if (!field || (k === key && field.entryKey !== k)) FIELD_HOME.set(k, { ...home, entryKey: key })
      }
    }
    for (const e of s.household) add(e.key, e.extraKeys, e.tier)
    for (const p of PERSON_PREFIXES) for (const e of s.person) add(personKey(p, e.key), e.extraKeys, e.tier)
    for (const v of VEHICLE_PREFIXES) for (const e of s.vehicle) add(`${v}${e.key}` as InputKey, undefined, e.tier)
  }
}

export function keyHome(key: string): KeyHome | undefined {
  return KEY_HOME.get(key as InputKey)
}

export function fieldHome(key: string): FieldHome | undefined {
  return FIELD_HOME.get(key as InputKey)
}

/** Deep-link ids that name an Advanced-only entry inside a Simple section: they open that
 *  section and reveal the entry, which is otherwise tucked behind "Show more fields". An input
 *  key is a valid id for such an entry, so a link can name the exact field. */
const ADVANCED_ENTRY_TARGETS: Record<string, string> = {
  ...Object.fromEntries([...KEY_HOME].filter(([, h]) => h.advancedEntry).map(([k, h]) => [k, h.sectionId])),
}

/** The id to hand `onNav('inputs', …)` for an input: its section, or the key itself when
 *  the entry stays behind Show more fields until it holds a value. */
export function inputsTargetFor(key: string): string | undefined {
  const home = fieldHome(key)
  return home && (home.advancedEntry ? key : home.sectionId)
}

/** Where a deep link lands, and whether it must reveal hidden advanced fields (an advanced-only section or entry). */
export function resolveSectionTarget(id: string): { sectionId: string; reveal: boolean } {
  const sectionId = ADVANCED_ENTRY_TARGETS[id] ?? id
  return { sectionId, reveal: id in ADVANCED_ENTRY_TARGETS || SECTION_BY_ID.get(sectionId)?.tier === 'A' }
}

export function getGroup(id: string): InputsGroup | undefined {
  return GROUP_BY_ID.get(id)
}

export function personKey(person: PersonPrefix, suffix: PersonSuffix): InputKey {
  return `${person}${suffix}` as InputKey
}

export function enabledPersons(p2Enabled: boolean): readonly PersonPrefix[] {
  return p2Enabled ? PERSON_PREFIXES : PERSON_PREFIXES.slice(0, 1)
}

export function sectionKeys(s: InputsSection, p2Enabled: boolean): InputKey[] {
  const persons = enabledPersons(p2Enabled)
  return [
    ...s.household.flatMap(e => [e.key, ...(e.extraKeys ?? [])]),
    ...persons.flatMap(p => s.person.flatMap(e => [personKey(p, e.key), ...(e.extraKeys ?? [])])),
    ...VEHICLE_PREFIXES.flatMap(v => s.vehicle.map(e => `${v}${e.key}` as InputKey)),
  ]
}

// Section ids win over group ids: 'home' names both, and the section path is the specific one.
export function inputsPath(id: string): string {
  const s = SECTION_BY_ID.get(id)
  const g = GROUP_BY_SECTION_ID.get(id)
  if (s && g) {
    if (g.sections.length === 1 && s.label === g.label) return `Inputs → ${g.label}`
    return `Inputs → ${g.label} → ${s.label}`
  }
  const group = GROUP_BY_ID.get(id)
  if (!group) throw new Error(`Unknown Inputs section or group: ${id}`)
  return `Inputs → ${group.label}`
}
