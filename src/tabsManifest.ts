import React, { lazy } from 'react'
import type { TabProps } from './types/index'
import { FLAGS, type FlagName } from './flags'

// Each tab module is `src/tabs/<path>.tsx` exporting `function <path>` — the sweep in
// tabs.smoke.test.ts enforces that convention, so `path` doubles as the named export.
const lazyTab = (path: string): React.LazyExoticComponent<React.ComponentType<TabProps>> =>
  lazy((): Promise<{ default: React.ComponentType<TabProps> }> =>
    import(`./tabs/${path}.tsx`).then((m: Record<string, React.ComponentType<TabProps>>) => ({ default: m[path] }))
  )

// route: nav id and TABS key · path: module basename under src/tabs/
// flag: omitted ⇒ always enabled (dashboard, inputs — the app's fallback/home targets)
// eager: imported normally by App.tsx and absent from TABS (the Dashboard, the first screen of every launch). It is not
// imported here because the Dashboard's warnings read this manifest, and that would be a circular import. (The pattern
// above still matches it, so a build notes one ineffective dynamic import.)
export interface TabManifestEntry {
  route: string
  path: string
  eager?: true
  flag?: FlagName
}

export const MANIFEST: readonly TabManifestEntry[] = [
  { route: 'dashboard', path: 'Dashboard', eager: true },
  { route: 'inputs', path: 'Inputs' },
  { route: 'projection', path: 'Projection', flag: 'tabProjection' },
  { route: 'lifeevents', path: 'LifeEvents', flag: 'tabLifeEvents' },
  { route: 'fire', path: 'FireSummary', flag: 'tabFireSummary' },
  { route: 'coast', path: 'CoastFire', flag: 'tabCoastFire' },
  { route: 'scenarios', path: 'Scenarios', flag: 'tabScenarios' },
  { route: 'contrib', path: 'ContribOptimizer', flag: 'tabContrib' },
  { route: 'roth', path: 'RothLadder', flag: 'tabRoth' },
  { route: 'earlywithdrawal', path: 'EarlyWithdrawal', flag: 'tabEarlyWithdrawal' },
  { route: 'tax', path: 'TaxWithdrawal', flag: 'tabTax' },
  { route: 'aca', path: 'ACAHealthcare', flag: 'tabAca' },
  { route: 'sequence', path: 'SequenceRisk', flag: 'tabSequence' },
  { route: 'variable', path: 'VariableSpend', flag: 'tabVariable' },
  { route: 'inflation', path: 'InflationSensitivity', flag: 'tabInflation' },
  { route: 'rmd', path: 'RMDProjections', flag: 'tabRmd' },
  { route: 'survivor', path: 'SurvivorPlanning', flag: 'tabSurvivor' },
  { route: 'networth', path: 'NetWorthWaterfall', flag: 'tabNetWorth' },
  { route: 'realestate', path: 'RealEstate', flag: 'tabRealEstate' },
  { route: 'cashflow', path: 'CashFlow', flag: 'tabCashFlow' },
  { route: 'rsu', path: 'RSU', flag: 'tabRsu' },
  { route: 'ssoptimizer', path: 'SSOptimizer', flag: 'tabSsOptimizer' },
  { route: 'optimizer', path: 'PlanOptimizer', flag: 'tabPlanOptimizer' },
  { route: 'glossary', path: 'Glossary', flag: 'tabGlossary' },
  { route: 'bullbear', path: 'BullBear', flag: 'tabBullBear' },
  { route: 'compare', path: 'Compare', flag: 'tabCompare' },
  { route: 'timeline', path: 'Timeline', flag: 'tabTimeline' },
]

export const TABS: Record<string, React.ComponentType<TabProps>> = Object.fromEntries(
  MANIFEST.filter(t => !t.eager && (!t.flag || FLAGS[t.flag])).map((t): [string, React.ComponentType<TabProps>] => [t.route, lazyTab(t.path)])
)

// Single choke point for "is this nav target reachable" — reads the unfiltered
// MANIFEST, since a disabled route must resolve to false, not "not found ⇒ true".
export function isTabEnabled(route: string): boolean {
  const entry = MANIFEST.find(t => t.route === route)
  if (!entry) return false
  return !entry.flag || FLAGS[entry.flag]
}

/** Every tab's one name: the sidebar, the top bar, the command palette, links and the tab-inputs panel all read it. */
export const TAB_TITLES: Record<string, string> = {
  dashboard:  'Dashboard',
  inputs:     'Inputs',
  projection: 'Projection',
  lifeevents: 'Life Events',
  fire:       'FIRE Summary',
  coast:      'CoastFIRE',
  scenarios:  'What-If Scenarios',
  bullbear:   'Bull / Bear',
  contrib:    'Contributions',
  roth:       'Roth Ladder',
  earlywithdrawal: 'Early Withdrawal Penalties',
  tax:        'Withdrawal Sequencing',
  aca:        'ACA & Healthcare',
  ssoptimizer: 'Social Security Optimizer',
  optimizer:  'Plan Optimizer',
  sequence:   'Sequence Risk',
  variable:   'Variable Spending',
  inflation:  'Inflation',
  rmd:        'RMD Projections',
  survivor:   'Survivor Planning',
  networth:   'Net Worth',
  realestate: 'Real Estate',
  cashflow:   'Cash Flow',
  rsu:        'RSU',
  timeline:   'Timeline',
  glossary:   'Glossary',
  compare:    'Compare Scenarios',
}

/** Other names people look a tab up by, for the command palette and the Glossary search: older titles and plain words. */
export const TAB_KEYWORDS: Record<string, readonly string[]> = {
  projection: ['Year-by-Year Projection'],
  lifeevents: ['Life Events & Major Expenses'],
  coast:      ['CoastFIRE Analysis'],
  bullbear:   ['Bull / Bear Stress Test'],
  contrib:    ['Contribution Optimizer'],
  roth:       ['Roth Conversion Ladder'],
  earlywithdrawal: ['Early Withdrawal Penalties & 72(t) SEPP', 'Taking money before 59½'],
  sequence:   ['Sequence of Returns Risk'],
  inflation:  ['Inflation Sensitivity'],
}

/** The question each tab answers: the line at the top of the tab and the sidebar's hover text. One sentence, at most
 *  15 words, true for a single person, a couple and someone already retired. */
export const TAB_QUESTIONS: Record<string, string> = {
  dashboard:  'Will your money last, and where does the plan stand today?',
  inputs:     'Which facts about your life and money does the plan use?',
  cashflow:   'Where does this year\'s money come from, and where does it go?',
  rsu:        'Which stock grants are in your plan, and how much vests each year?',
  realestate: 'What does your home cost each year, and how does its equity grow?',
  lifeevents: 'Which debts, one-time costs and windfalls are in your plan?',
  networth:   'How does everything you own, less what you owe, change over the years?',
  projection: 'What happens to your money in each year of the plan?',
  fire:       'How does your portfolio compare with what your plan needs?',
  coast:      'Could growth alone reach your FIRE target if you stopped saving today?',
  scenarios:  'What changes if you retire at another age, or one assumption moves?',
  bullbear:   'What if markets do much better, or much worse, than you assume?',
  timeline:   'When does each milestone in your plan happen?',
  contrib:    'How much would a higher or lower 401(k) contribution rate change your portfolio?',
  roth:       'What does moving pre-tax money to a Roth cost in tax each year?',
  earlywithdrawal: 'What does taking retirement money before 59½ cost, and which ways avoid the penalty?',
  tax:        'Which accounts pay for each year of retirement, and what tax is due?',
  aca:        'What does health insurance cost before Medicare starts at 65?',
  ssoptimizer: 'What does each Social Security claiming age pay over a lifetime?',
  optimizer:  'Which mix of dates, claims, conversions and withdrawals best meets one goal?',
  sequence:   'What if the bad market years come first?',
  variable:   'What if your spending rises and falls with the market?',
  inflation:  'How much does your plan depend on the inflation rate you assume?',
  rmd:        'How much must you take from pre-tax accounts each year, and from what age?',
  survivor:   'If one partner dies, does the money last for the other?',
  compare:    'How do your plans differ, side by side?',
}
