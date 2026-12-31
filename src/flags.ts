// Static, compile-time flags for hiding WIP UI from shipped builds. Not a runtime
// toggle — flip a value here and rebuild. Gate JSX with `{FLAGS.name && <Foo/>}`,
// or set `flag: 'name'` on a FieldDef to hide a single input field. Once a
// feature ships, flip it to true, then delete the entry and its `FLAGS.x &&` checks.
//
// Tab-level flags (`tab<Name>`) gate a whole tab via TabManifestEntry.flag in
// tabsManifest.ts — dashboard/inputs are intentionally unflagged (always-on
// fallback targets). Sub-feature flags (`<tabStem><Feature>`) gate an optional
// panel/view within an already-enabled tab.
export const FLAGS = {
  // Dashboard
  dashboardPortfolioChart: true,
  dashboardTimeline: true,

  // Tabs
  tabProjection: true,
  tabLifeEvents: true,
  tabFireSummary: true,
  tabCoastFire: true,
  tabScenarios: true,
  tabContrib: true,
  tabRoth: true,
  tabEarlyWithdrawal: true,
  tabTax: true,
  tabAca: true,
  tabSequence: true,
  tabVariable: true,
  tabInflation: true,
  tabRmd: true,
  tabSurvivor: true,
  tabNetWorth: true,
  tabRealEstate: true,
  tabCashFlow: true,
  tabRsu: true,
  tabSsOptimizer: true,
  tabGlossary: true,
  tabBullBear: true,
  tabCompare: true,
  tabTimeline: true,
  tabPlanOptimizer: true,

  // Scenarios
  scenariosTornado: true,

  // TaxWithdrawal
  taxIrmaaCallout: true,
  taxWaterfall: true,

  // SequenceRisk
  sequenceMonteCarlo: true,

  // CashFlow
  cashflowSankeyChart: true,
} as const satisfies Record<string, boolean>

export type FlagName = keyof typeof FLAGS
