import type { FireInputs } from '../../types/index'
import { hasNonDefaultData } from '../inputFields'
import { enabledPersons, sectionKeys, type InputsGroup } from './sections'
import { num } from './shared'

export const GROUP_ICON: Record<string, string> = {
  household: '⬤', income: '◈', savings: '▤', accounts: '▦', plan: '◷', home: '⌂', life: '◉', advanced: '⚙',
}

export function isGroupDone(group: InputsGroup, inputs: FireInputs, p2on: boolean): boolean {
  const persons = enabledPersons(p2on)
  if (group.id === 'household') {
    return persons.every(p => String(inputs[`${p}Name`] ?? '').trim() !== '' && num(inputs, `${p}Age`) > 0)
  }
  if (group.id === 'plan') {
    return persons.every(p => num(inputs, `${p}RetireAge`) > 0) && num(inputs, 'annualSpend') > 0 && num(inputs, 'swr') > 0
  }
  return hasNonDefaultData(inputs, group.sections.filter(s => !s.host).flatMap(s => sectionKeys(s, p2on)))
}
