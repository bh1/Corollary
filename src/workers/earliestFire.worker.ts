import { calcEarliestFIREMC } from '../calc/analysis'
import type { CalcInputs, EarliestFireResult, MonteCarloMode } from '../types/index'

self.onmessage = (e: MessageEvent<{ inputs: CalcInputs; mode?: MonteCarloMode }>) => {
  const result: EarliestFireResult = calcEarliestFIREMC(e.data.inputs, { mode: e.data.mode })
  self.postMessage(result)
}
