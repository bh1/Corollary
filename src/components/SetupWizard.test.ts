import { describe, it, expect, vi } from 'vitest'
import setupWizardSource from './SetupWizard.tsx?raw'
import { CORE_STEPS, resolveSavedStep } from './SetupWizard'
import { lookupFieldDef } from '../tabs/inputFields'
import { hasKeyRenderer } from '../tabs/inputs/keyRenderers'

vi.mock('../state/storage', async (orig) => {
  const actual = await orig<typeof import('../state/storage')>()
  return { ...actual, storage: { loadActive: vi.fn(), saveActive: vi.fn().mockResolvedValue(undefined) } }
})

describe('SetupWizard Core steps', () => {
  it('has the five steps in order', () => {
    expect(CORE_STEPS.map(s => s.id)).toEqual(['about-you', 'your-income', 'your-savings', 'retirement-target', 'benefits'])
  })

  it('resolves every declared key to a key renderer or a FieldDef', () => {
    const unresolved = CORE_STEPS.flatMap(s =>
      [...(s.household ?? []), ...(s.person ?? []), ...(s.moreRows?.keys ?? [])]
        .map(k => k as string)
        .filter(key => !hasKeyRenderer(key) && !lookupFieldDef(key))
        .map(key => `${s.id}: ${key}`),
    )
    expect(unresolved).toEqual([])
  })

  it('asks for setup warnings only under the four keys getSetupWarning serves', () => {
    expect(CORE_STEPS.flatMap(s => (s.warningKey ? [s.warningKey] : []))).toEqual(['about-you', 'savings', 'fire-target', 'benefits'])
    expect(setupWizardSource.match(/getSetupWarning\(/g)).toHaveLength(1)
    expect(setupWizardSource).toContain('getSetupWarning(meta.warningKey, inputs)')
  })

  it('renders fields through the shared key-list renderer, not its own FieldRow calls', () => {
    expect(setupWizardSource).toContain('<KeyListView')
    for (const key of ['p1Name', 'p1Salary', 'p1Trad401kBalance', 'annualSpend', 'swr']) {
      expect(setupWizardSource).not.toContain(`fieldKey="${key}"`)
    }
  })
})

describe('Saved wizard step mapping', () => {
  it.each([
    ['about-you', 'about-you'],
    ['add-partner', 'about-you'],
    ['your-income', 'your-income'],
    ['partner-income', 'your-income'],
    ['your-savings', 'your-savings'],
    ['partner-savings', 'your-savings'],
    ['your-contributions', 'your-savings'],
    ['partner-contributions', 'your-savings'],
    ['retirement-target', 'retirement-target'],
    ['investment-assumptions', 'retirement-target'],
    ['no-such-step', 'about-you'],
  ])('%s resumes at %s', (saved, expected) => {
    expect(resolveSavedStep(saved)).toBe(expected)
  })

  it('returns null when nothing is saved', () => {
    expect(resolveSavedStep(null)).toBeNull()
  })
})

describe('Setup Wizard state step', () => {
  it('step 4 collects the state through the shared selector instead of a bare stateTaxRate row', () => {
    const step4 = CORE_STEPS.find(s => s.id === 'retirement-target')!
    expect(step4.household).toContain('stateTaxSelection')
    expect(step4.household).not.toContain('stateTaxRate')
    expect(hasKeyRenderer('stateTaxSelection')).toBe(true)
  })
})
