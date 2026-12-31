type Commit = () => void

const open = new Set<Commit>()

/** Registers a field's typed but unconfirmed text for as long as it is unconfirmed. Returns the function that takes it off. */
export function registerDraft(commit: Commit): () => void {
  open.add(commit)
  return () => { open.delete(commit) }
}

/** Whether some field holds text that is typed but not confirmed. */
export const hasOpenDraft = (): boolean => open.size > 0

/** Confirms every typed but unconfirmed value, as Enter would, without moving focus. For a window that is about to go away. */
export function commitOpenDrafts(): void {
  const pending = [...open]
  // Closing a window fires several events before React renders again; each value is confirmed once.
  open.clear()
  for (const commit of pending) commit()
}
