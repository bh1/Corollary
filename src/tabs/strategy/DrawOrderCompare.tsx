import React, { useMemo } from 'react'
import type { StrategyVariant } from '../../calc/engine'
import type { TabProps } from '../../types/index'
import { calcProjection, drawOrderVariants, pretaxBalanceOf } from '../../calc/engine'
import { StrategyTable } from './StrategyTable'

function describeSet(v: StrategyVariant): string {
  return `the withdrawal order to "${v.label.toLowerCase()}" (${v.detail})`
}

export function DrawOrderCompare({ inputs: I }: Pick<TabProps, 'inputs'>): React.JSX.Element {
  const variants = useMemo(() => drawOrderVariants(I), [I])
  const hasPretax = useMemo(() => calcProjection(I).some(r => pretaxBalanceOf(r) > 0), [I])
  return (
    <StrategyTable
      inputs={I} title="Compare withdrawal orders" variants={variants} describeSet={describeSet} includePenalties
      context="every order draws the same spending; they differ in which accounts pay for it"
      empty={hasPretax ? undefined : <>Nothing to compare: the plan holds no pre-tax money, so the draw orders differ only in taxable and Roth.</>}
    />
  )
}
