import { calcSpectrumTier } from '../calc/analysis'
import type { CalcInputs, EarliestFireResult, MonteCarloMode, SpectrumTier } from '../types/index'

self.onmessage = (e: MessageEvent<{ inputs: CalcInputs; tier: SpectrumTier; mode?: MonteCarloMode }>) => {
  const result: EarliestFireResult = calcSpectrumTier(e.data.inputs, e.data.tier, { mode: e.data.mode })
  self.postMessage(result)
}
