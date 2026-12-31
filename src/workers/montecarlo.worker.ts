import { runMonteCarloChunk } from '../calc/montecarlo'
import type { CalcInputs, MonteCarloMode } from '../types/index'

self.onmessage = (e: MessageEvent<{ inputs: CalcInputs; n: number; seed?: number; mode?: MonteCarloMode; chunk: number }>) => {
  const chunk = runMonteCarloChunk(e.data.inputs, e.data.n, e.data.seed, e.data.mode, e.data.chunk)
  self.postMessage(chunk, { transfer: chunk ? [...chunk.results, ...chunk.spend].map(r => r.buffer as ArrayBuffer) : [] })
}
