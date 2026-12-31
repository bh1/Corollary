import { fieldHome } from './sections'

const ENTRY = 'input, select, textarea, [role="switch"]'
/** The control that edits `key`: inside its cell or, for a list, in the first row of its entry number `item`. A list
 *  without that entry has its Add button. */
function controlOf(section: HTMLElement, key: string, item = 0): HTMLElement | null {
  const cells = [...section.querySelectorAll<HTMLElement>(`[data-field="${key}"]`)]
  const cell = cells.find(c => c.dataset.entry === String(item)) ?? cells[0]
  return cell?.querySelector<HTMLElement>(ENTRY) ?? cell?.querySelector<HTMLElement>('button') ?? null
}

/**
 * Focuses the control for an input and flashes its row. Call it once the section is on screen. A field the plan is not
 * showing (its switch is off) falls back to its section. Returns false when even the section is not there.
 */
export function flashInputsField(key: string, item?: number): boolean {
  const home = fieldHome(key)
  const section = home && document.getElementById(`inputs-${home.sectionId}`)
  if (!home || !section) return false
  const control = controlOf(section, key, item) ?? controlOf(section, home.entryKey)
  const el = control ?? section.querySelector<HTMLElement>('.lg-band-toggle')
  el?.focus({ preventScroll: true })
  if (control) control.scrollIntoView?.({ block: 'center' })
  else section.scrollIntoView?.({ block: 'start' })
  const row = control ? control.closest<HTMLElement>('.lg-row') ?? control.parentElement! : section
  row.classList.add('pal-flash')
  setTimeout(() => row.classList.remove('pal-flash'), 1600)
  return true
}
