import React, { useMemo } from 'react'
import type { TabProps } from '../../types/index'
import { rothStrategyVariants, strategyGuard, rothWindowText, type StrategyVariant } from '../../calc/engine'
import { fmtK } from '../../format/index'
import { inputsPath } from '../inputs/sections'
import { StrategyTable } from '../strategy/StrategyTable'


function describeSet(v: StrategyVariant): string {
  const fill = v.set.rothConvertFillTarget ?? 0
  const cap = v.set.rothConvertIrmaaCap === 1 ? ', with each year kept under the first IRMAA tier' : ''
  return fill > 0 ? `a fill target of ${fmtK(fill)} and no fixed yearly amount${cap}` : 'no conversions (everyone\'s conversions switched off; the amounts you typed are kept)'
}

export function StrategyCompare({ inputs: I }: Pick<TabProps, 'inputs'>): React.JSX.Element {
  const variants = useMemo(() => rothStrategyVariants(I), [I])
  const guard = strategyGuard(I)
  const empty = guard === 'noWindow'
    ? <>Turn on a person's conversions and set their window (start and end age) in {inputsPath('roth-strategy')} to compare strategies.</>
    : guard === 'noPretax'
      ? <>Nothing to convert: no one converting has a pre-tax 401(k) balance today, and these conversions draw only on the 401(k). Add one in {inputsPath('accounts')}. Traditional IRA money converts through “Convert IRA to Roth each year” in {inputsPath('iras')}.</>
      : undefined
  return (
    <StrategyTable
      inputs={I} title="Compare conversion strategies" variants={variants} describeSet={describeSet} empty={empty}
      context={`same windows as your plan: ${rothWindowText(I)}`}
    />
  )
}
