import { isTabEnabled } from '../tabsManifest'
import { paletteShortcut, undoShortcut } from '../utils/platform'

export interface TourStep {
  id: string
  title: string
  body: string
  // data-tour anchor ids in priority order; the first one in the DOM wins, none means a centered tile
  targets?: string[]
  // route the step depends on: a disabled tab drops the step
  tab?: string
  place?: 'right' | 'below'
}

export const TOUR_STEPS: readonly TourStep[] = [
  { id: 'welcome', title: 'Quick tour',
    body: 'A short tour of where things live. Everything you enter stays on this computer and saves as you go. Use the arrow buttons or the ← → keys. Esc leaves at any time.' },
  { id: 'inputs', title: 'Everything you enter', targets: ['topbar-inputs'], place: 'below',
    body: 'All your numbers live under Inputs. Changes save automatically, and your last change shows under the tabs with an Undo ({undo} works from any tab). Fields you don\'t use yet stay tucked away until you add them. You can also plan a move to another state. The setup button in the sidebar reopens the guided setup any time.' },
  { id: 'trace', title: 'Click any number', targets: ['dash-hero'], place: 'below',
    body: 'Most numbers are clickable. Click one to see exactly how it was calculated.' },
  { id: 'tabinputs', title: 'The inputs behind a page', targets: ['tab-inputs-pill'],
    body: 'The Tab inputs button lists the few inputs the page you are on runs on, with their current values. Change one right there and the page beside it follows.' },
  { id: 'returns', title: 'How returns are modeled', targets: ['topbar-returns'], place: 'below',
    body: 'Pick the markets behind every plan success rate and the age you can retire at: random years drawn from your assumptions, real market history since 1872, or both. The year-by-year projection always uses your average return.' },
  { id: 'stress', title: 'Stress-test the plan', targets: ['nav-group-risk-longevity', 'nav-sequence'], tab: 'sequence', place: 'right',
    body: 'Sequence-of-returns risk, variable spending, inflation, required minimum distributions and survivor planning show how the plan holds up when things go badly. Variable Spending also compares spending rules.' },
  { id: 'optimizer', title: 'Let it search for you', targets: ['nav-optimizer', 'nav-group-optimization'], tab: 'optimizer', place: 'right',
    body: 'Pick a goal, such as retiring earliest or leaving the most, and the Plan Optimizer searches retirement age, Social Security claim ages, withdrawal order, Roth conversions and 0% gain harvesting together. Apply makes it one undoable change. The Roth ladder, ACA, Social Security and contribution tools in the same group tune one lever by hand.' },
  { id: 'scenarios', title: 'Save and compare versions', targets: ['topbar-scenarios', 'topbar-compare'], place: 'below',
    body: 'Save a version of your plan and switch between versions here. Compare puts two or three plans side by side, the one on screen included, and Why these differ splits the gap between two plans by what you changed.' },
  { id: 'checkins', title: 'Start tracking today', targets: ['dash-checkin', 'nav-networth', 'nav-group-your-plan'], tab: 'networth', place: 'right',
    body: 'Start tracking on the Net Worth tab freezes today\'s projection as a baseline. Each later check-in records your balances and shows whether you are ahead of it or behind. Starting now means next year has something to compare against.' },
  { id: 'settings', title: 'Report, backup and themes', targets: ['topbar-settings'], place: 'below',
    body: 'Print a Plan Summary PDF, export or import your plan as a file, and switch themes.' },
  { id: 'find', title: 'Find your way', targets: ['sidebar-nav'], place: 'right',
    body: 'Every tool is in this sidebar, in groups. Hover a tab to see when to use it. The Glossary at the bottom explains each tab and term. Search at the top, or {palette}, finds every tab, field and Glossary term.' },
]

export function visibleTourSteps(): TourStep[] {
  return TOUR_STEPS.filter(s => !s.tab || isTabEnabled(s.tab)).map(s => ({ ...s, body: s.body.replace('{palette}', paletteShortcut()).replace('{undo}', undoShortcut()) }))
}
