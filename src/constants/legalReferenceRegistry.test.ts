import { describe, it, expect } from 'vitest'
import financialSrc from './financial.ts?raw'
import rmdSrc from '../calc/rmd.ts?raw'
import stateTaxSrc from './stateIncomeTax.ts?raw'
import acaExpansionSrc from './acaMedicaidExpansion.ts?raw'
import { LEGAL_REFERENCES, STATUTORY_RECHECK_INTERVAL_YEARS, isReviewDue, type LegalReference } from './legalReferenceRegistry'

// Legally-sourced constants live mostly in financial.ts, but a couple of IRS lifetime
// tables (RMD_TABLE, SEPP_SINGLE_LIFE_TABLE) live in rmd.ts instead — scanned alongside it
// so the drift check isn't blind to constants outside financial.ts.
const SOURCE_FILES: [name: string, src: string][] = [
  ['financial.ts', financialSrc],
  ['rmd.ts', rmdSrc],
  ['stateIncomeTax.ts', stateTaxSrc],
  ['acaMedicaidExpansion.ts', acaExpansionSrc],
]

// The registry (src/constants/legalReferenceRegistry.ts) is only useful if it can't
// silently drift from financial.ts — a new legally-sourced constant added there (a new IRS
// limit, a new statutory threshold) must be filed under either this test's own
// NON_LEGAL_CONSTANTS allowlist (a deliberate "this is a modeling/UX default, not a legal
// citation" call) or a registry entry, so nothing new can slip through unclassified.

// Every export in financial.ts that is a modeling assumption or a UX sanity-check
// threshold rather than a citable legal fact — SWR/investment/Monte Carlo defaults,
// Guyton-Klinger guardrail tuning, FIRE-variant multipliers, and most of the
// warning-thresholds section. A handful of genuinely statutory facts that happen to live in that same
// section (SS_FULL_RETIREMENT_AGE, SURVIVOR_BENEFIT_MIN_AGE/FACTOR, ACA_FPL_CLIFF,
// SEPP_AFR_SAFE_HARBOR) are deliberately NOT here — they're registered instead.
const NON_LEGAL_CONSTANTS = [
  'SIMPLE_DEFAULT_MATCH_RATE',
  'MAX_PROJECTION_AGE', 'MAX_MORTGAGE_TERM_YEARS', 'MAX_LIST_ENTRIES', 'MAX_BRACKETS', 'MAX_LABEL_CHARS',
  'SWR_DEFAULT', 'SWR_CAUTION',
  'DEFAULT_RETURN_ACCUM', 'DEFAULT_RETURN_RETIRE', 'DEFAULT_INFLATION', 'DEFAULT_STD_DEV',
  'HEALTHCARE_INFLATION_EXCESS_DEFAULT', 'HOUSING_INFLATION_EXCESS_DEFAULT', 'ACA_INDEXING_INCOME_GROWTH_DEFAULT',
  'MC_DEFAULT_ITERATIONS', 'MC_CHUNKS', 'MC_DEFAULT_SEED', 'MC_BOOTSTRAP_BLOCK_LENGTH',
  'BAD_SEQUENCE_RETURN', 'CONSERVATIVE_SCENARIO_RETURN', 'OPTIMISTIC_SCENARIO_RETURN',
  'SENSITIVITY_RATE_SWING', 'SENSITIVITY_STD_DEV_SWING', 'SENSITIVITY_PCT_SWING',
  'SENSITIVITY_AGE_SWING', 'SENSITIVITY_LIFE_SWING', 'SENSITIVITY_LIFE_MAX',
  'GUARD_FLOOR_DEFAULT', 'GUARD_CEILING_DEFAULT', 'GK_SPEND_CUT', 'GK_SPEND_RAISE',
  'GK_MIN_SPEND_MULTIPLE', 'GK_MAX_SPEND_MULTIPLE', 'VANGUARD_RAISE_CAP_DEFAULT', 'VANGUARD_CUT_CAP_DEFAULT',
  'LEAN_FIRE_SPEND_MULT', 'BARISTA_FIRE_INCOME', 'CHUBBY_FIRE_SPEND_MULT', 'FAT_FIRE_SPEND_MULT', 'CONSERVATIVE_FIRE_SWR',
  'SURVIVOR_SPEND_PCT_DEFAULT', 'TAXABLE_GAIN_FRACTION_DEFAULT',
  'SAVINGS_RATE_LOW', 'SAVINGS_GAP_MIN', 'SAVINGS_GAP_LATER_MIN', 'MC_CAUTION_THRESHOLD', 'MC_OK_THRESHOLD', 'FUNDED_FRACTION_OK', 'SWR_WIZARD_HIGH',
  'ZERO_BALANCES_CHECK_AGE', 'SPEND_INCOME_RATIO_HIGH',
  'MORTGAGE_RATE_SUSPECT', 'DEBT_RATE_SUSPECT', 'VEHICLE_RATE_SUSPECT', 'HSA_SPEND_VS_HC_COST_MULTIPLE',
  'SALARY_GROWTH_SUSPECT', 'RETURN_ASSUMPTION_HIGH',
  'INFLATION_SUSPECT_LOW', 'INFLATION_SUSPECT_HIGH',
]

const exportNamesOf = (src: string): string[] =>
  [...src.matchAll(/^export const ([A-Z_][A-Z0-9_]*)/gm)].map(m => m[1]!)

describe('legal reference registry / source-file consistency', () => {
  it('classifies every tracked-file export as either legally-tracked or explicitly non-legal', () => {
    const exportNames = SOURCE_FILES.flatMap(([, src]) => exportNamesOf(src))
    expect(exportNames.length).toBeGreaterThan(0)

    const registered = new Set(LEGAL_REFERENCES.flatMap(r => r.fields).filter(f => /^[A-Z0-9_]+$/.test(f)))
    const nonLegal = new Set(NON_LEGAL_CONSTANTS)

    const unclassified = exportNames.filter(name => !registered.has(name) && !nonLegal.has(name))
    expect(unclassified).toEqual([])

    // Catches the allowlist itself going stale — a name removed from its source file should
    // be removed from NON_LEGAL_CONSTANTS too, not linger as a phantom entry. (All of
    // NON_LEGAL_CONSTANTS today lives in financial.ts — rmd.ts's only two exports are both
    // registered — but this checks every tracked file, not just financial.ts, so it still
    // catches drift if that ever changes.)
    const exportSet = new Set(exportNames)
    const staleAllowlistEntries = NON_LEGAL_CONSTANTS.filter(name => !exportSet.has(name))
    expect(staleAllowlistEntries).toEqual([])
  })

  it('every registry field that looks like a source-file constant actually exists there', () => {
    const exportNames = new Set(SOURCE_FILES.flatMap(([, src]) => exportNamesOf(src)))
    const allCapsFields = LEGAL_REFERENCES.flatMap(r => r.fields).filter(f => /^[A-Z0-9_]+$/.test(f))
    const missing = allCapsFields.filter(f => !exportNames.has(f))
    expect(missing).toEqual([])
  })

  it('has no duplicate ids and every entry has a working shape', () => {
    const ids = LEGAL_REFERENCES.map(r => r.id)
    expect(new Set(ids).size).toBe(ids.length)
    for (const ref of LEGAL_REFERENCES) {
      expect(ref.fields.length).toBeGreaterThan(0)
      expect(ref.sourceUrl).toMatch(/^https:\/\//)
      const doc = ref.documentUrl && /\/irs-drop\/(rp|n)-(\d{2})-(\d+)\.pdf$/.exec(ref.documentUrl)
      if (ref.documentUrl) expect(ref.citation).toContain(doc ? `${doc[1] === 'rp' ? 'Rev. Proc.' : 'Notice'} 20${doc[2]}-${Number(doc[3])}` : 'an irs-drop document')
      expect(ref.lastVerifiedYear).toBeGreaterThan(2000)
    }
  })
})

describe('isReviewDue', () => {
  const ref = (category: LegalReference['category'], lastVerifiedYear: number, reviewEveryYears?: number): LegalReference => ({
    id: 'test', description: '', fields: ['X'], citation: '', sourceUrl: 'https://example.com',
    category, coveredByWizard: false, lastVerifiedYear, reviewEveryYears,
  })

  it('annual-indexed is due once the verified year is behind', () => {
    expect(isReviewDue(ref('annual-indexed', 2026), 2026)).toBe(false)
    expect(isReviewDue(ref('annual-indexed', 2025), 2026)).toBe(true)
  })

  it('statutory-fixed is due only past the recheck interval', () => {
    expect(STATUTORY_RECHECK_INTERVAL_YEARS).toBe(3)
    expect(isReviewDue(ref('statutory-fixed', 2023), 2026)).toBe(false)
    expect(isReviewDue(ref('statutory-fixed', 2022), 2026)).toBe(true)
  })

  it('reviewEveryYears overrides the category interval', () => {
    expect(isReviewDue(ref('statutory-fixed', 2026, 1), 2026)).toBe(false)
    expect(isReviewDue(ref('statutory-fixed', 2025, 1), 2026)).toBe(true)
  })

  it('the ACA structural schedule and Medicaid-expansion list are reviewed yearly', () => {
    const byId = new Map(LEGAL_REFERENCES.map(r => [r.id, r]))
    expect(byId.get('aca-structural-schedule')?.reviewEveryYears).toBe(1)
    expect(byId.get('aca-medicaid-expansion-states')?.reviewEveryYears).toBe(1)
  })
})
