import type { Page } from '@playwright/test'
import { test, expect, openApp, settle, sidebarTabs, goTab, type Theme } from './fixtures'

const PARTS = 4
const LABEL: Record<Theme, string> = { dark: 'Dark', light: 'Light' }

interface Look { colours: string[]; charts: string[] }

const look = (page: Page): Promise<Look> => page.evaluate(() => ({
  // Chromium leaves a closed <details> in its old style until it is opened.
  colours: [...document.querySelectorAll('body *')].filter(e => !e.closest('details:not([open])')).map(e => {
    const c = getComputedStyle(e)
    return [e.tagName, e.className, c.color, c.backgroundColor, c.borderTopColor, c.fill, c.stroke, c.boxShadow].join(' | ')
  }),
  charts: [...document.querySelectorAll('canvas')].map(c => c.toDataURL()),
}))

/** The page's look once two readings in a row agree: Monte Carlo and the lazy chunks have finished. */
async function settledLook(page: Page): Promise<Look> {
  let last = await look(page)
  for (let i = 0; i < 20; i++) {
    await page.waitForTimeout(250)
    const next = await look(page)
    if (JSON.stringify(next) === JSON.stringify(last)) return next
    last = next
  }
  throw new Error('the page never settled')
}

async function switchTheme(page: Page, to: Theme): Promise<void> {
  await page.getByRole('button', { name: /^Settings/ }).click()
  await page.locator('.theme-picker-item', { hasText: LABEL[to] }).click()
  await page.mouse.move(700, 5)
}

function expectSame(got: Look, want: Look, where: string): void {
  expect.soft(got.colours, `${where}: colours`).toEqual(want.colours)
  expect.soft(got.charts.length, `${where}: chart count`).toBe(want.charts.length)
  got.charts.forEach((c, i) => expect.soft(c === want.charts[i], `${where}: chart ${i + 1} matches a fresh one`).toBe(true))
}

test.describe.configure({ mode: 'parallel' })

for (let part = 0; part < PARTS; part++) {
  test(`switching the theme matches opening the tab in it (${part + 1} of ${PARTS})`, async ({ browser }) => {
    const open = async (theme: Theme): Promise<Page> => {
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' })
      const page = await context.newPage()
      await openApp(page, { fixture: 'sampleWithScenarios', theme })
      await settle(page)
      return page
    }
    const pages = await Promise.all([open('dark'), open('light')])
    const themes: [Theme, Theme] = ['dark', 'light']
    const tabs = [...(await sidebarTabs(pages[0])).map(t => t.id), 'compare']
    for (const id of tabs.filter((_, i) => i % PARTS === part)) {
      const before = await Promise.all(pages.map(async p => { await goTab(p, id); await p.mouse.move(700, 5); return settledLook(p) }))
      await Promise.all(pages.map((p, i) => switchTheme(p, themes[1 - i])))
      const after = await Promise.all(pages.map(settledLook))
      expectSame(after[0], before[1], `${id}, ${themes[0]} to ${themes[1]}`)
      expectSame(after[1], before[0], `${id}, ${themes[1]} to ${themes[0]}`)
      themes.reverse()
    }
    await Promise.all(pages.map(p => p.context().close()))
  })
}
