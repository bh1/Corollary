import { COAST_NUMBER } from '../../utils/terms.js'
import type { CalcInputs, ProjectionRow } from '../../types/index.js'
import { planCoastFIRE } from '../fire.js'
import { realReturnNode, retirementTargetNode } from './parts.js'
import type { TraceNode } from './types.js'

/**
 * The CoastFIRE # as a tree of its terms. Every value comes from the engine's own functions
 * (`planCoastFIRE`, `fireTargetParts`, `healthcareGrowthAt`, `realRet`) or the projection row
 * `coastTargetAt` reads, so the tree cannot compute a different number than the screen.
 */
export function traceCoastFIRE(I: CalcInputs, proj: readonly ProjectionRow[]): TraceNode {
  const name1 = I.p1Name || 'Person 1'
  const currentAge = I.p1Age || 0

  const yrs = I.p1RetireAge - currentAge
  const coast = planCoastFIRE(I, proj)

  const yrsNode: TraceNode = {
    id: 'yrs', label: 'Years to retirement', value: yrs, format: 'years',
    formula: '{0} − {1}',
    compute: ([retire, age]) => retire - age,
    children: [
      { id: 'retAge', label: `${name1}'s retirement age`, value: I.p1RetireAge, format: 'age', source: { kind: 'input', key: 'p1RetireAge' } },
      {
        id: 'age', label: `${name1}'s age now`, value: currentAge, format: 'age',
        source: { kind: 'derived', from: ['p1BirthYear'], note: `${I.currentYear} − birth year ${I.p1BirthYear}` },
      },
    ],
  }

  const target = retirementTargetNode(I, proj)

  return {
    id: 'coast', label: COAST_NUMBER, value: coast, format: 'dollar',
    formula: yrs > 0 ? '{0} ÷ (1 + {1}) ^ {2}' : '{0}',
    compute: ([t, real, years]) => (years > 0 ? t / Math.pow(1 + real, years) : t),
    note: yrs > 0 ? undefined : 'Retirement is not ahead, so there is nothing to grow and nothing is discounted',
    children: [target, realReturnNode(I, 'accum'), yrsNode],
  }
}
