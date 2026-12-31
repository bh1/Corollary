import { describe, it, expect } from 'vitest'
// Vite's `?raw` import (declared by the `vite/client` types referenced from src/vite-env.d.ts)
// reads the file as a plain string at test time — avoids a Node.js type-definitions
// dependency (@types/node isn't installed) just for a static string-presence check.
import wizardSrc from './AnnualUpdateWizard.tsx?raw'
import typesSrc from '../types/index.ts?raw'
import { STATE_INCOME_TAX_TABLE } from '../constants/stateIncomeTax'

// Static source scan, not a render test: the risk this guards against is a new annually-indexed
// input field getting added to FireInputs (a new account type's contribution limit, a new
// phase-out band) without a matching field ever being wired into a wizard step — the kind of
// silent gap a user would only discover by noticing a stale value months later.

describe('AnnualUpdateWizard field coverage', () => {
  it('references every irs*Limit/irs*Catchup field declared on FireInputs', () => {
    // These are always IRS annual contribution limits by this codebase's own naming
    // convention (see the irs401kLimit/irsSimpleLimit/irsHsaSelfLimit family) — auto-discovered
    // so a newly added account type's limit fails this test until a wizard step covers it,
    // rather than relying on someone remembering to extend a hardcoded list.
    const fieldNames = [...typesSrc.matchAll(/^\s*(irs[A-Za-z0-9]*(?:Limit|Catchup[A-Za-z0-9]*))\s*:\s*number/gm)]
      .map(m => m[1])
    expect(fieldNames.length).toBeGreaterThan(0)
    const missing = fieldNames.filter(name => !wizardSrc.includes(name))
    expect(missing).toEqual([])
  })

  it('references every other documented annually-indexed input', () => {
    // Not auto-discoverable by a naming convention as reliable as the irs* prefix above
    // (stdDeductionMFJ, ssWageBase, etc. don't share one) — enumerated by hand against the
    // yearly figures in TaxInputs/HealthcareInputs/IRMAAInputs.
    const fields = [
      'stdDeductionMFJ', 'stdDeductionSingle', 'ssWageBase',
      'taxBracketsMFJ', 'taxBracketsSingle', 'ltcgBracketsMFJ', 'ltcgBracketsSingle',
      'rothPhaseoutSingleLo', 'rothPhaseoutSingleHi', 'rothPhaseoutMFJLo', 'rothPhaseoutMFJHi',
      'iraDeductionPhaseoutSingleLo', 'iraDeductionPhaseoutSingleHi',
      'iraDeductionPhaseoutMFJLo', 'iraDeductionPhaseoutMFJHi',
      'iraDeductionPhaseoutSpousalMFJLo', 'iraDeductionPhaseoutSpousalMFJHi',
      'acaFPLBase', 'acaFPLPerPerson', 'acaCapPcts',
      'irmaaMFJThresholds', 'irmaaSingleThresholds', 'irmaaPartBSurcharges', 'irmaaPartDSurcharges',
      'stateTaxSelection',
    ]
    const missing = fields.filter(name => !wizardSrc.includes(name))
    expect(missing).toEqual([])
  })
})

describe('AnnualUpdateWizard State Income Tax step', () => {
  const labels = [...wizardSrc.matchAll(/^\s{4}label: '([^']+)',$/gm)].map(m => m[1])

  it('has 11 steps with State Income Tax between Investment Assumptions and HSA', () => {
    expect(labels).toHaveLength(11)
    expect(labels.indexOf('State Income Tax')).toBe(7)
    expect(labels.indexOf('Investment Assumptions')).toBe(6)
    expect(labels.indexOf('HSA Contribution Limits')).toBe(8)
    expect(labels.indexOf('Self-Employed Plan Limits')).toBe(9)
    expect(labels.indexOf('Done')).toBe(10)
  })

  it('renders each step block at the index of its STEPS entry', () => {
    const blocks = [...wizardSrc.matchAll(/\{\/\* ── Step (\d+): ([^─]+?) ── \*\/\}/g)]
    const byIndex = new Map(blocks.map(m => [Number(m[1]), m[2]!.toLowerCase()]))
    expect(byIndex.get(7)).toContain('state')
    expect(byIndex.get(8)).toContain('hsa')
    expect(byIndex.get(9)).toContain('self-employed')
    expect(byIndex.get(10)).toContain('done')
    for (const i of [7, 8, 9, 10]) {
      expect(wizardSrc).toContain(`{!isSplash && step === ${i} && (`)
      if (i !== 10) expect(wizardSrc).toContain(`STEPS[${i}].intro`)
    }
    expect(wizardSrc).not.toContain('step === 11')
  })

  it("shows Done's own intro, not a fixed index", () => {
    expect(wizardSrc).toContain('STEPS[TOTAL - 1].intro')
    const done = wizardSrc.slice(wizardSrc.indexOf('Step 10: Done'), wizardSrc.indexOf('Official sources for the current step'))
    expect(done).toContain('STEPS[TOTAL - 1].intro')
    expect(done).not.toMatch(/STEPS\[\d+\]/)
  })

  it('removes stateTaxRate from the Investment step and renders the shared selector', () => {
    const invStart = wizardSrc.indexOf('Step 6: Investment assumptions')
    const invEnd = wizardSrc.indexOf('Step 7: State income tax')
    expect(invStart).toBeGreaterThan(0)
    expect(invEnd).toBeGreaterThan(invStart)
    expect(wizardSrc.slice(invStart, invEnd)).not.toContain('stateTaxRate')
    expect(wizardSrc).toContain('<StateTaxSelect')
    expect(wizardSrc).not.toContain('fieldKey="stateTaxRate"')
  })

  it('adopts the bundled year on the State step Next handler only', () => {
    expect(wizardSrc).toMatch(/if \(step === 7\) \{\s*const adopted = adoptBundledYear\(inputs\.stateTaxSelection\)/)
    expect(wizardSrc).toContain("update('stateTaxSelection', adopted)")
    expect(wizardSrc).toContain('onClick={next}')
    expect(wizardSrc).not.toContain('onClick={advance}')
  })

  it('wires Restore bundled, the stale/edited banner and the per-state source link', () => {
    expect(wizardSrc).toContain('restoreBundledState(snapshot)')
    expect(wizardSrc).toContain('Restore bundled')
    expect(wizardSrc).toContain('isStateTaxStale(snapshot)')
    expect(wizardSrc).toContain('isStateTaxEdited(snapshot)')
    expect(wizardSrc).toContain('stateRow.sourceUrl')
  })

  it('labels the state link as the Social Security page and drops it when it duplicates a step source', () => {
    expect(wizardSrc).toContain('state page for Social Security treatment')
    expect(wizardSrc).not.toContain('revenue department`')
    expect(wizardSrc).toContain('!STEPS[step].sources.some(x => x.url === stateSource.url)')
    expect(wizardSrc).toContain('https://taxfoundation.org/data/all/state/state-income-tax-rates-2026/')
  })

  it('prompts unset and Custom users to pick a state, with copy for each', () => {
    expect(wizardSrc).toContain('{!isStateTaxSnapshot(inputs.stateTaxSelection) && (')
    expect(wizardSrc).toContain("inputs.stateTaxSelection === 'custom'")
    expect(wizardSrc).toContain('You are on a flat rate. Pick your state')
    expect(wizardSrc).toContain('Until you do, income is taxed at the flat rate shown below.')
    expect(wizardSrc).not.toContain('isStateTaxChosen')
  })

  it('routes every bracket and deduction input through editStateTaxFigure, skipping no-op writes', () => {
    expect(wizardSrc).toContain('editStateTaxFigure(selection, status, target, raw)')
    expect(wizardSrc).toContain('if (next !== selection)')
    const writes = [...wizardSrc.matchAll(/update\('stateTaxSelection', ([^)]*\)?)\)/g)].map(m => m[1])
    expect(writes.every(w => /^(next|adopted|restoreBundledState\(snapshot\))$/.test(w!))).toBe(true)
    expect(wizardSrc).toContain("target={{ kind: 'over', index: i }}")
    expect(wizardSrc).toContain("target={{ kind: 'rate', index: i }}")
    expect(wizardSrc).toContain("target={{ kind: 'deduction' }}")
  })

  it('hides the deduction input for states that use the federal standard deduction', () => {
    expect(wizardSrc).toContain('const usesFederal = snapshot.figures.usesFederalStdDeduction')
    expect(wizardSrc).toMatch(/usesFederal \? \(/)
    expect(wizardSrc.indexOf('uses the federal standard deduction')).toBeLessThan(wizardSrc.indexOf("target={{ kind: 'deduction' }}"))
    const federalStates = Object.values(STATE_INCOME_TAX_TABLE).filter(r => r.figures.usesFederalStdDeduction)
    expect(federalStates.length).toBeGreaterThan(0)
  })
})

describe('AnnualUpdateWizard year', () => {
  it('shows and stamps DEFAULTS_VINTAGE, never the wall clock', () => {
    expect(wizardSrc).toContain('const year = DEFAULTS_VINTAGE')
    expect(wizardSrc).toContain('{year} Annual Update')
    expect(wizardSrc).toContain("update('lastAnnualUpdateYear', year)")
    expect(wizardSrc).not.toContain('getFullYear')
  })
})
