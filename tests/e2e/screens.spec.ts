import { mkdirSync } from 'node:fs'
import { test, openApp, settle, goTab, type Theme } from './fixtures'

const OUT = 'tests/e2e/out/screens'
const SIZES = [
  { name: 'desktop-1440x900', width: 1440, height: 900, dpr: 1 },
  { name: 'win-150pct-1280x672', width: 1280, height: 672, dpr: 1.5 },
  { name: 'min-960x600', width: 960, height: 600, dpr: 1 },
]
const TABS = ['dashboard', 'inputs', 'projection', 'compare']
const THEMES: Theme[] = ['dark', 'light']

for (const size of SIZES) {
  for (const theme of THEMES) {
    test(`screenshots ${size.name} ${theme}`, async ({ browser }, info) => {
      const context = await browser.newContext({ viewport: { width: size.width, height: size.height }, deviceScaleFactor: size.dpr })
      const page = await context.newPage()
      await openApp(page, { fixture: 'sampleWithScenarios', theme })
      await settle(page)
      mkdirSync(OUT, { recursive: true })
      for (const id of TABS) {
        await goTab(page, id)
        await page.screenshot({ path: `${OUT}/${info.project.name}-${size.name}-${theme}-${id}.png` })
      }
      await context.close()
    })
  }
}
