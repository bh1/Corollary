import { retireAgeRates } from '../calc/analysis'
import type { CalcInputs, MonteCarloMode } from '../types/index'

self.onmessage = (e: MessageEvent<{ inputs: CalcInputs; ages: number[]; mode?: MonteCarloMode }>) => {
  self.postMessage(retireAgeRates(e.data.inputs, e.data.ages, { mode: e.data.mode }))
}
