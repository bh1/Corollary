import { test, expect, openApp, settle, goTab } from './fixtures'

test('the loaded scenario is named in the top bar and stays open across a restart until it is edited', async ({ page }) => {
  await openApp(page, { fixture: 'sampleWithScenarios', theme: 'dark' })
  await settle(page)
  const label = page.locator('.topbar-scenario')
  await expect(label).toHaveCount(0)

  await page.locator('[data-tour="topbar-scenarios"]').click()
  await page.locator('.scenario-data', { hasText: 'Retire two years later' }).getByRole('button', { name: 'Load', exact: true }).click()
  await expect(label).toHaveText('Scenario: Retire two years later')

  await page.reload()
  await settle(page)
  await expect(label).toHaveText('Scenario: Retire two years later')

  await goTab(page, 'inputs')
  const field = page.getByRole('textbox', { name: /^Birth year/ }).first()
  await field.fill('1990')
  await field.press('Enter')
  await expect(label).toHaveText('Scenario: Retire two years later · edited')

  await page.reload()
  await settle(page)
  await expect(label).toHaveCount(0)
})
