import { AxeBuilder } from '@axe-core/playwright'
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { test, expect, openApp, settle, sidebarTabs, goTab, type Fixture, type Theme } from './fixtures'
import type { Page } from '@playwright/test'

const KNOWN_FILE = 'tests/e2e/a11y-known.json'
const OUT_DIR = 'tests/e2e/out'
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21aa']
const UPDATE = process.env.UPDATE_A11Y_KNOWN === '1'

type Known = Record<string, string[]>
const known: Known = existsSync(KNOWN_FILE) ? (JSON.parse(readFileSync(KNOWN_FILE, 'utf8')) as Known) : {}

const seen: Known = {}
function record(scope: string, rule: string): void {
  seen[scope] = [...new Set([...(seen[scope] ?? []), rule])].sort()
}

async function scan(page: Page, scope: string): Promise<string[]> {
  const res = await new AxeBuilder({ page }).withTags(TAGS).analyze()
  const fresh: string[] = []
  for (const v of res.violations) {
    record(scope, v.id)
    if (!UPDATE && !(known[scope] ?? []).includes(v.id)) fresh.push(`${v.id} (${v.nodes.length} nodes): ${v.nodes[0]?.target.join(' ')}`)
  }
  return fresh
}

test.afterAll(() => {
  if (!UPDATE) return
  mkdirSync(OUT_DIR, { recursive: true })
  const merged: Known = { ...known }
  for (const [scope, rules] of Object.entries(seen)) merged[scope] = [...new Set([...(merged[scope] ?? []), ...rules])].sort()
  const sorted = Object.fromEntries(Object.entries(merged).sort(([a], [b]) => a.localeCompare(b)))
  writeFileSync(KNOWN_FILE, JSON.stringify(sorted, null, 2) + '\n')
})

const fixtures: Fixture[] = ['firstRun', 'sample']
const themes: Theme[] = ['dark', 'light']

for (const fixture of fixtures) {
  for (const theme of themes) {
    test(`every tab: ${fixture}, ${theme}`, async ({ page }) => {
      await openApp(page, { fixture, theme })
      await settle(page)
      if (fixture === 'firstRun') {
        const fresh = await scan(page, 'first-run-wizard')
        expect.soft(fresh, 'first-run wizard').toEqual([])
        await page.keyboard.press('Escape')
        await page.getByRole('button', { name: /close|skip|not now/i }).first().click({ timeout: 2000 }).catch(() => {})
      }
      const tabs = await sidebarTabs(page)
      expect(tabs.length).toBeGreaterThan(20)
      for (const t of tabs) {
        await goTab(page, t.id)
        const fresh = await scan(page, `tab/${t.id}`)
        expect.soft(fresh, `tab ${t.id}`).toEqual([])
      }
    })
  }
}

test.describe('dialogs and overlays', () => {
  test('wizard, scenarios, compare, plan summary, palette, trace panel, tour', async ({ page }) => {
    await openApp(page, { fixture: 'sampleWithScenarios', theme: 'dark' })
    await settle(page)

    await page.locator('button.sidebar-cta').click()
    await settle(page)
    expect.soft(await scan(page, 'dialog/setup-wizard'), 'setup wizard').toEqual([])
    await page.keyboard.press('Escape')
    await page.getByRole('button', { name: /close|×|✕/i }).first().click({ timeout: 1500 }).catch(() => {})

    await page.locator('[data-tour="topbar-scenarios"]').click()
    await settle(page)
    expect.soft(await scan(page, 'dialog/scenarios'), 'scenarios').toEqual([])
    await page.keyboard.press('Escape')

    await page.locator('[data-tour="topbar-compare"]').click()
    await settle(page)
    expect.soft(await scan(page, 'dialog/compare-picker'), 'compare picker').toEqual([])
    await page.keyboard.press('Escape')

    await page.locator('[data-tour="topbar-settings"]').click()
    await page.getByRole('menuitem', { name: /plan summary/i }).or(page.getByText(/plan summary/i).first()).click()
    await page.getByRole('dialog', { name: 'Plan summary' }).waitFor()
    await settle(page)
    expect.soft(await scan(page, 'dialog/plan-summary'), 'plan summary').toEqual([])
    await page.keyboard.press('Escape')

    await page.keyboard.press('Control+k')
    await page.getByRole('combobox').waitFor()
    expect.soft(await scan(page, 'dialog/palette'), 'palette').toEqual([])
    await page.keyboard.press('Escape')

    await page.locator('button.trace-val').first().click()
    await page.locator('.trace-panel').waitFor()
    await settle(page)
    expect.soft(await scan(page, 'dialog/trace-panel'), 'trace panel').toEqual([])
    await page.keyboard.press('Escape')

    await page.locator('button.sidebar-cta').click()
    await page.getByRole('button', { name: 'Take a quick tour' }).click()
    await page.locator('.tour-tile').waitFor()
    await settle(page)
    expect.soft(await scan(page, 'dialog/tour'), 'tour').toEqual([])
  })
})

test('chart data tables', async ({ page }) => {
  for (const theme of ['dark', 'light'] as Theme[]) {
    const p = await page.context().newPage()
    await openApp(p, { fixture: 'sample', theme })
    await settle(p)
    for (const id of ['dashboard', 'projection']) {
      await goTab(p, id)
      for (const btn of await p.locator('.chart-data-toggle').all()) await btn.click()
      expect.soft(await scan(p, `chart-data/${id}`), `${id} ${theme} chart tables`).toEqual([])
    }
    await p.close()
  }
})

for (const theme of themes) {
  test(`the Tab inputs panel beside its tab, ${theme}`, async ({ page }) => {
    await openApp(page, { fixture: 'sample', theme })
    await settle(page)
    await page.getByRole('button', { name: /^View inputs for/ }).click()
    for (const id of ['dashboard', 'roth', 'realestate', 'lifeevents', 'networth']) {
      await goTab(page, id)
      await page.getByRole('complementary', { name: /^Inputs for/ }).waitFor()
      expect.soft(await scan(page, `tab-inputs/${id}`), `${id}, panel open`).toEqual([])
    }
  })
}
