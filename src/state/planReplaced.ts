import { historyEvent, useInputsStore } from './store'

/** Runs `then` whenever a different plan takes the current one's place: import, sample, scenario load, reset, or the undo or redo of one. */
export function onPlanReplaced(then: () => void): () => void {
  return useInputsStore.subscribe((s, prev) => {
    if (historyEvent(s, prev)?.change.replaced) then()
  })
}
