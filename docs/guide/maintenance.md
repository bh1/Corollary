# Maintaining your inputs over time

← Back to the [README](../../README.md).

## Yearly tax figures

Each year the IRS, SSA, CMS and HHS adjust contribution limits, phase-out bands, standard deductions, tax brackets, ACA and IRMAA figures, and more. Corollary ships those figures with each app release, so there is nothing to run yourself: install the release that carries the new year's figures.

**What changes on the first launch of a new release.** The plan's tax-law fields move to the new year's values:

- The fields covered: contribution limits and catch-ups (401(k), IRA, §415(c), HSA, SIMPLE IRA), the §401(a)(17) compensation limit, the Roth and Traditional IRA deduction phase-out bands, standard deductions (including the additional amounts at 65 and over), the Social Security wage base, the federal and long-term capital gains brackets, the ACA poverty-level figures and applicable percentages, and the IRMAA thresholds and Part B/D surcharges.
- A value you customised in one of these fields is replaced too.
- Your investment assumptions (both return rates, inflation and the flat state tax rate) are never changed.
- The new figures take effect immediately in every projection, tax calculation, Roth eligibility check and ACA estimate.
- A new install already starts on the current figures and shows nothing.

**The Dashboard banner.** After a launch that changed anything, an "Updated for [Year] tax figures" box sits at the top of the Dashboard, above Needs attention:

- One line per changed figure with its old and new value; a bracket, breakpoint, IRMAA or ACA list shows only the thresholds that moved.
- A "replaced your value" tag marks a figure whose old value was one you had entered yourself rather than the previous year's default.
- The first 5 figures show, with a **Show N more** toggle for the rest.
- Notes on rule changes that numbers alone can't show (a reshaped schedule, a new tier), when a release has any.
- A state income tax line when the state tables changed (below).
- It stays across restarts until you click **Dismiss**. If you skip a release, the next one adds to the same list, so each figure shows one change from your oldest value to the newest.

**State income tax tables** arrive later, in a February point release, because Tax Foundation publishes its table in mid-February.

- If you picked a state and haven't edited its figures, your plan moves to the new table automatically.
- If you edited any of its figures, they are left as they are.
- The banner's state line says the state tables changed, names your state when its figures changed, and says when your edited figures were kept.
- Custom flat rate and an unpicked state are not affected.

**Saved scenarios and imports** pick up the current figures when you load, compare or import them; their files are not rewritten (see [Saving scenarios](settings-and-data.md#saving-scenarios)).

**Running an older version.** From 1 January after the year this version's figures were published for, the Dashboard's Needs attention box says the plan still uses that year's figures and has a **Check for updates** button (see [Warnings](warnings.md)).

**Going back a version.** Reinstall the older DMG or installer. Plan files are migrated forward when a newer version opens them, and an older build keeps fields it doesn't recognize, so your plan still opens, but figures a newer version added are ignored. The older version keeps a dated copy of a newer version's plan or check-in history in the app-data folder before saving over it, and says so in a message. A newer version's scenario is left as it is unless you update it.

## Updating balances

Account balances in the Inputs tab are a starting point for projections — the app grows them forward from the values you enter. The easiest way to keep them current is a **check-in** on the [Net Worth](../features.md#net-worth) tab, once a year when your year-end statements arrive:

1. The first time, click **Start tracking**. That freezes today's projection as the baseline you'll be measured against. If your plan's balances are from an earlier year, the button reads **Update balances and start tracking** and asks for today's figures first.
2. When statements arrive, click **New check-in** and enter each account's balance as the statement shows it. The accounts have the same names as on Inputs. The form opens with your last check-in's balances, or with your plan's if you have changed a balance on Inputs since.
3. Leave **Also update my plan** ticked and look through **Changed since last time?**: salary, your spending (today's while everyone works, the retirement figure once someone has retired), the unrealized gain in your brokerage account, debt and vehicle loan balances, and for a home you own now its value, the balance owed and the years left. Each shows what the plan has now, so change only what is different. It lists only what your plan already holds.
4. Press **Save check-in** (or Enter). The check-in and the plan are updated together, and one **Undo** takes back everything it changed in the plan. The check-in itself stays.

Then the card shows two things:

- How far ahead of the baseline or behind it you are.
- **Your plan, then and now**: the plan success rate, the age you can retire at and the portfolio at retirement as they stood right after earlier check-ins, beside today's. A check-in saved before Corollary kept these results has none. Neither does one whose plan you changed before the simulation finished.

**Spending last year** is optional and only compared with your plan's spending; it never changes the plan. Count what the plan counts: rent or the mortgage payment while everyone works, and once someone has retired, neither healthcare nor the costs of a home you own.

After a big change to the plan, such as a new retirement age, press **New baseline…**. It asks for today's balances, updates the plan with them, and measures you against the plan as it is from then on. Your earlier baseline is kept: pick it from the list on the card to go back to it. Right after a check-in has updated the plan, **Start a new baseline from the updated plan** does the same in one click. If you unticked the box, **Update my plan from this check-in** does it later. That button is there only while the check-in and the plan differ, and not once you have changed a balance on Inputs yourself.

An inflation figure you type is the total rise in prices since the baseline, not a yearly rate, and counts only for the baseline it was measured from. With more than one baseline, the form names the one selected on the card. Against any other, the check-in uses the plan's inflation rate, marked **(plan)** in the table.

The Dashboard's **Last check-in** line, just under the top row, shows the latest result. You can also type balances straight into Inputs. Update them whenever you want projections to reflect your actual current portfolio:

- After year-end statements arrive (good to pair with installing the new year's release)
- After a large deposit, withdrawal, or rollover
- Whenever a projection looks off from reality

**When balances are from an earlier year.** On 1 January the plan starts a year later, but the balances in it are still the ones you last entered. The Dashboard's Needs attention box then says which year they are from, and its button opens the check-ins. What counts as updating them:

- Changing any account balance, an inherited IRA's included. One changed balance counts for all of them, so go through the whole list.
- A check-in with **Also update my plan** ticked. The balances then count as from the check-in's own year. Without the tick the plan doesn't change, so the warning stays. A check-in dated before your last one never changes the plan.
- **Balances are still correct** on the warning itself, when nothing has changed. ⌘Z (Ctrl+Z on Windows) takes it back.
- The sample plan counts as this year's. A loaded scenario or an imported file keeps the year its own balances are from, so an old one brings the warning with it; one saved before Corollary kept that year uses the year the plan was last open.

The warning goes by account balances, but what you owe is also as of today: the check-in form asks for debts and a home you own now for that reason.

A plan you already had gets the year it was last open, the first time you open it in a version that keeps the year.

When you update the taxable balance, update **Unrealized gain in brokerage** too (it is on the check-in form): the gain on your statement divided by the balance. It describes today's balance only. From there the projection tracks your cost basis itself: growth adds gain, and money deposited later (a home sale, a windfall) adds basis only.

## Life changes

Update the relevant Inputs fields whenever something significant changes:

| Life event | Fields to update |
|-----------|-----------------|
| New job or raise | Inputs → Income → Wages — salary, salary growth rate; Inputs → Income → RSU grants (shown once you add one); Inputs → Saving → Workplace plan — contribution rate, employer match |
| Career break or sabbatical | Inputs → Life events — turn on the person's career break, then its start/end ages, break income, return salary. Living costs your household's pay does not cover come out of savings during the break |
| Partner joins or leaves the plan | Partner toggle in the wizard's first step or Inputs → Household → People |
| Home purchase | Inputs → Home & debts → Home — purchase details, mortgage terms, appreciation rate. Enter today's age for a home you are about to buy: the down payment then comes out of your savings. For a home you own now, turn on "Do you own it now?" and update its value, the balance owed and the years left once a year, from your mortgage statement |
| Decide to sell at retirement | Inputs → Home & debts → Home — turn off "Keep house at retirement?"; carrying costs end and the equity moves into taxable. If you will rent afterward, add that rent to your retirement spending. If you have already retired, the home is kept |
| Pay off a loan | Inputs → Home & debts → Debts (or Vehicles) — balance → 0, monthly payment → 0 |
| Major planned expense | Inputs → Life events — label, amount, age |
| Plan to move to another state | Inputs → Household → Filing status & state — Move to another state and the age you move; years from then on are taxed by the new state |
| Plan to semi-retire | Inputs → Strategies → Bridge income; each person gets their own switch, then amount, kind and start/end ages (their own age) |
| Change in SS strategy | Inputs → Income → Social Security — each person's claiming age |
| Plan for a Social Security shortfall | Inputs → Income → Social Security — the year benefits start being cut and the share still paid; the latest Trustees Report gives both, and leaving the year at 0 means no cut. The cut applies to everyone's benefits from that year on, including people already collecting, and flows through the projection, FIRE targets, ACA estimate and Survivor Planning tab; the Social Security Optimizer keeps showing scheduled benefits |
