import { test as base, expect, type Page } from '@playwright/test'
import { DEF, AVERAGE_COUPLE_PRESET } from '../../src/state/defaults'
import { SCHEMA_VERSION } from '../../src/state/storage'
import { installTauriMock, type MockFiles } from './tauriMock'

export type Fixture = 'firstRun' | 'sample' | 'sampleWithScenarios'
export type Theme = 'dark' | 'light'

const sampleInputs = { ...DEF, ...AVERAGE_COUPLE_PRESET, schemaVersion: SCHEMA_VERSION }

const scenarioRecord = (id: number, name: string, extra: Record<string, unknown>): Record<string, unknown> => ({
  id, name, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z', data: { ...sampleInputs, ...extra },
})

export function filesFor(fixture: Fixture): MockFiles | null {
  if (fixture === 'firstRun') return null
  const files: MockFiles = { 'active.json': JSON.stringify(sampleInputs) }
  if (fixture === 'sampleWithScenarios') {
    files['scenarios.json'] = JSON.stringify({
      nextId: 3,
      records: [scenarioRecord(1, 'Base plan', {}), scenarioRecord(2, 'Retire two years later', { p1RetireAge: (sampleInputs.p1RetireAge as number) + 2 })],
    })
  }
  return files
}

export async function openApp(page: Page, opts: { fixture: Fixture; theme: Theme }): Promise<void> {
  await page.addInitScript(installTauriMock, filesFor(opts.fixture))
  await page.addInitScript((t: Theme) => {
    localStorage.setItem('corollary-theme', t)
  }, opts.theme)
  await page.goto('/')
  await page.locator('html[data-theme]').waitFor({ state: 'attached' })
}

/** Resolves once Monte Carlo and the lazy chunks have stopped changing the page. */
export async function settle(page: Page): Promise<void> {
  await page.waitForLoadState('load')
  await page.waitForTimeout(1500)
}

export interface NavItem { id: string; label: string }

/** Every sidebar tab button, read from the DOM so the sweep follows the real manifest and flags. */
export async function sidebarTabs(page: Page): Promise<NavItem[]> {
  const items = await page.locator('button.ni[data-tour^="nav-"]').evaluateAll(els =>
    els.map(e => ({ id: (e.getAttribute('data-tour') ?? '').slice(4), label: (e.textContent ?? '').trim() })))
  return [{ id: 'inputs', label: 'Inputs' }, ...items]
}

/** Opens a tab: the sidebar for most, the top bar's Inputs button for Inputs. */
export async function goTab(page: Page, id: string): Promise<void> {
  if (id === 'compare') {
    await openCompare(page)
    return
  }
  await page.locator(id === 'inputs' ? '[data-tour="topbar-inputs"]' : `button.ni[data-tour="nav-${id}"]`).click()
  await settle(page)
}

export const test = base
export { expect }

/** Compare has no sidebar entry: it is the top bar's Compare button; the picker preselects the saved scenarios. */
export async function openCompare(page: Page): Promise<void> {
  await page.locator('[data-tour="topbar-compare"]').click()
  const go = page.getByRole('button', { name: 'Compare', exact: true })
  await go.waitFor()
  if (await go.isDisabled()) {
    const rows = page.getByRole('group', { name: 'Saved scenarios to compare' }).getByRole('button')
    await rows.nth(0).click()
    await rows.nth(1).click()
  }
  await go.click()
  await settle(page)
}
