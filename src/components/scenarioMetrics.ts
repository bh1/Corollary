import { useEffect, useReducer } from 'react'
import type { FireInputs, ScenarioMeta } from '../types/index'
import { calcScenarios } from '../calc/engine'
import { withDerivedTaxRates } from '../calc/tax'
import { storage } from '../state/storage'
import { DEF } from '../state/defaults'
import { deriveAges } from '../state/store'
import { cachedMetrics, keepMetrics, type ScenarioMetrics } from '../state/scenarioMetricsCache'

/** Null while a retirement age is still missing, since nothing can be projected yet. */
export function metricsOf(data: FireInputs): ScenarioMetrics | null {
  const inputs = deriveAges({ ...DEF, ...data })
  const withTax = withDerivedTaxRates(inputs)
  const [out] = calcScenarios(withTax, [{ label: '', overrides: {} }])
  if (!out) return null
  return { retireAge: withTax.p1RetireAge, annualSpend: withTax.annualSpend, pctFunded: out.pctFunded }
}

export function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
}

/** id -> metrics. A scenario already worked out shows at once; the rest are read from the file together. */
export function useScenarioMetrics(scenarios: ScenarioMeta[]): Map<number, ScenarioMetrics> {
  const [, redraw] = useReducer((n: number) => n + 1, 0)
  useEffect(() => {
    let live = true
    const missing = scenarios.filter(s => cachedMetrics(s) === undefined)
    if (missing.length === 0) return
    storage.loadScenarios(missing.map(s => s.id)).then(plans => {
      if (!live) return
      for (const s of missing) {
        const plan = plans.get(s.id)
        if (!plan) continue
        try {
          keepMetrics(s, metricsOf(plan))
        } catch {
          // leave this scenario without metrics
        }
      }
      redraw()
    }, () => {}) // the storage layer reports a failed read in the banner
    return () => { live = false }
  }, [scenarios])
  const out = new Map<number, ScenarioMetrics>()
  for (const s of scenarios) {
    const m = cachedMetrics(s)
    if (m) out.set(s.id, m)
  }
  return out
}
