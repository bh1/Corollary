import React from 'react'
import type { TabProps } from '../types/index'
import { LedgerInputs } from './inputs/ledger/LedgerInputs'

export function Inputs(props: TabProps): React.JSX.Element {
  return <LedgerInputs {...props} />
}
