import { useEffect, useMemo } from 'react'
import type { CheckInHistory, CheckInResults, FireInputs } from '../../types/index'
import { headlineResults } from '../../calc/checkIns'
import { withDerivedTaxRates } from '../../calc/tax'
import { MC_DEFAULT_ITERATIONS } from '../../constants/financial'
import { useEarliestFireWorker } from '../../hooks/useEarliestFireWorker'
import { useMonteCarloWorker } from '../../hooks/useMonteCarloWorker'
import { planText } from '../../state/balancesYear'
import { withCheckInResults } from '../../state/checkInHistory'
import { useInputsStore } from '../../state/store'
import { calendarYear } from '../../utils/calendar'

const planKey = (inputs: FireInputs): string => `${calendarYear()}|${planText(inputs)}`

// The check-in saved last and the plan its results are for. Outside the component, so leaving the tab before the
// simulation ends only delays them. A plan edited in the meantime no longer matches, and the check-in goes without.
let awaiting: { id: string; plan: string } | null = null

/** Keeps the plan's results with this check-in once they are ready. Call it after any update to the plan. */
export function awaitResults(checkInId: string): void {
  awaiting = { id: checkInId, plan: planKey(withDerivedTaxRates(useInputsStore.getState().inputs)) }
}

/** The plan's results as it stands, always with Assumed returns; null while they are being worked out. */
export function useCheckInResults(inputs: FireInputs, enabled: boolean, update: (fn: (h: CheckInHistory) => CheckInHistory) => Promise<void>): CheckInResults | null {
  const mc = useMonteCarloWorker(inputs, MC_DEFAULT_ITERATIONS)
  const earliest = useEarliestFireWorker(inputs, enabled)
  const ready = enabled && !mc.loading && !earliest.loading && !mc.error && !earliest.error
  const now = useMemo(() => (ready ? headlineResults(inputs, mc.result, earliest.result) : null), [ready, inputs, mc.result, earliest.result])

  // After every render: a check-in saved without changing the plan leaves the results above as they were.
  useEffect(() => {
    if (!awaiting || !ready || awaiting.plan !== planKey(inputs)) return
    const { id } = awaiting
    awaiting = null
    // A failed write is already reported by storage, and the check-in itself is safe without its results.
    if (now) update(h => withCheckInResults(h, id, { ...now, appVersion: __APP_VERSION__ })).catch(() => {})
  })

  return now
}
