export const WIZARD_STEP_KEY = 'setupWizardStep'
export const SETUP_COMPLETE_KEY = 'setupComplete'

/** How far guided setup got: whether Your Plan has been reached (or setup was left on purpose), else the step to resume. */
export function setupProgress(): { complete: boolean; step: string | null } {
  const step = localStorage.getItem(WIZARD_STEP_KEY)
  // An earlier version saved '__hub__' on reaching Your Plan, without counting that as complete.
  const complete = localStorage.getItem(SETUP_COMPLETE_KEY) === 'true' || step === '__hub__'
  return { complete, step: complete ? null : step }
}

/** Back to never having started, for a plan begun again from blank. */
export function clearSetupProgress(): void {
  localStorage.removeItem(SETUP_COMPLETE_KEY)
  localStorage.removeItem(WIZARD_STEP_KEY)
}

export function markSetupComplete(): void {
  localStorage.setItem(SETUP_COMPLETE_KEY, 'true')
  localStorage.removeItem(WIZARD_STEP_KEY)
}
