# Features

Corollary is organized as a set of feature tabs. Each derives its numbers from the values in the **Inputs** tab — keep those current and every tab updates automatically.

← Back to the [README](../README.md).

## Contents

- [Feature tabs](#feature-tabs)
- [Tracing a number](#tracing-a-number)
- [Results line](#results-line)
- [Tab inputs](#tab-inputs)
- [Moving between tabs](#moving-between-tabs)
- [Command palette](#command-palette)
- [Accessibility](#accessibility)
- [Plan summary (PDF)](#plan-summary-pdf)
- [Retirement target variants](#retirement-target-variants)
- [Not yet modelled](#not-yet-modelled)
- [Calculation accuracy](#calculation-accuracy)

---

## Feature tabs

### Dashboard

Whether the plan lasts, gauges showing how much of your target the portfolio covers and how many months your cash would last, the portfolio growth chart against the FIRE target, the milestone timeline, and two cards: your balances by account, and your spending, debts and next life event.

- **Until the basics are in**, the Dashboard and the other result tabs show "Nothing to show yet" with what is missing (each person's birth year and retirement age, and annual spending in retirement), each a link to its Inputs section. Inputs, Cash Flow, Net Worth, Compare and the Glossary work on a blank plan.
- The headline **Years until you can retire** counts from today to the earliest age where at least 85% of simulated markets work, and names it as "Can retire at 61 (85% success)". FIRE Summary, its spending levels, the timelines and the Plan Summary use the same words for the same test.
- **A dollar target reads "Reached at 53"**, the age the projection first holds that much with no market test, or "Not reached". Someone retired sees "Reached" or "Not reached", never a later age.
- **Plan success rate** names what it assumes: the average return, the usual swing each year and inflation, or the span of US stock history when Returns is on Historical.
- **Once person 1 has retired** nothing searches for a later age, because the app never models going back to work. The headline reads **Retired · Since age N** and says whether the plan clears the 85% bar as it stands (a partner still working retires as planned). Needs attention says "You have retired, and N% of simulated markets…" instead of naming a later age. One **Funded today** gauge replaces Funded today and Funded at retirement, which would show the same figure, and the "at retirement" columns are left out. Once everyone has retired the **Retirement savings rate** reads "Retired · no earned income".
- **Balances** shows each account group (pre-tax, Roth, taxable, HSA, cash) for each person, today and on the day Person 1 retires, over a bar of today's split. Pre-tax and Roth each group several account types; the card's tip lists them. A group nobody has is left out.
- **Spending, debts and events** shows annual spend, the yearly need before Social Security, the yearly draw after it and, when the plan has them, total debt with its yearly payments, life expenses and the next life event.
- The spending levels (Lean, Barista, Chubby, Fat) and **one more year of work** are on [FIRE Summary](#fire-summary). The CoastFIRE number is on FIRE Summary and its own tab.
- **Funded today** and **Funded at retirement** use the FIRE target: that year's spending and healthcare, divided by your withdrawal rate, with no Social Security in it. Today's share uses today's target and the retirement one uses the target at that age, which is higher when healthcare grows faster than inflation. They are the same figures on FIRE Summary, What-If, Bull/Bear, Compare, the scenarios list, the Setup Wizard hub and the Plan Summary. "At retirement" figures are what you hold the day Person 1 retires, before that year's withdrawals (a home sold that day included); the growth chart and Projection table show each year's end, after them.
- Success rates are green from 85%, amber from 70% and red below, by the percent on screen, on every tab and in the Plan Summary (`src/utils/successTone.ts`).
- Each person, kind of account and milestone keeps one colour on every chart, badge and table row (see [Colours and tones](development.md#colours-and-tones)).
- Funded shares are green from 85%, amber from 50% and red below, by the whole percent on screen, on every gauge, tile and list (`src/utils/fundedTone.ts`). The Projection and Inflation tables colour a year green once the portfolio covers that year's target. The **yearly draw after Social Security** is green when it is within your withdrawal rate of that year's portfolio and amber when it is over, here and on FIRE Summary.
- The target is spending and healthcare divided by your withdrawal rate, so it leaves out swings in returns, most taxes, healthcare growing faster than inflation, home costs and plan length. The success rate counts those, so a plan can be under its target and still succeed. The growth chart's target line is before Social Security, and says so.
- Includes a milestone timeline from today through retirement, with a link through to the full [Timeline](#timeline) view.
- Once the calendar year has moved past the year your account balances were last entered or confirmed, Needs attention says which year they are from and what the results leave out, with a link to the [check-in](#net-worth) form and a **Balances are still correct** button. See [Updating balances](guide/maintenance.md#updating-balances).
- Once you track check-ins, a one-line **Last check-in** strip under the hero shows the latest one against the projection (ahead or behind the baseline), with **Open check-ins →** to the [Net Worth](#net-worth) tab.
- Estimates are rounded: whole percents, and three figures for projected dollars. Balances you hold today, this year's row, chart tooltips, the **Why this number** drawer and the CSV keep the exact values.
- Click a number on the Dashboard to open its **Why this number** drawer. This includes the gauge target amounts, emergency-fund cash and target, each partner's portfolio, the balances today and at retirement, total debt and life expenses. BaristaFIRE's part-time income (on FIRE Summary) and the other fixed figures the app applies itself carry an **App assumption** label.
- Hover help is on most of the page: the ⓘ beside a card or chart title explains what it shows and how to read it, the Current / Gap / Target labels under each gauge say what they measure, and each timeline dot says what it marks (the Timeline tab's dots work the same way). Chart tabs carry the same ⓘ on their chart titles.
- After an app release moves the plan's tax-law figures to a new year, an "Updated for [Year] tax figures" banner above the Needs attention box lists each changed figure (old → new, 5 shown with a toggle for the rest, a "replaced your value" tag where your own entry was overwritten), any rule-change notes and a state income tax line, until dismissed. See [Yearly tax figures](guide/maintenance.md#yearly-tax-figures).
- The **Returns** button in the top bar (Assumed / Historical / Show both) sets which return model drives Plan success rate and Years until you can retire. Historical shows an "assumed" chip with the assumed figure beside each; Show both shows a range with a small bar from the assumed to the historical rate. The "Needs attention" alerts and the Plan summary always stay on assumed returns.
- The single-glance readout to check first.

### Inputs

Master configuration screen, reached in two tiers that build on each other.

- **Guided Setup** asks 5 quick steps — who's in the plan, income, savings, your spending target and state, then Social Security and healthcare (either can be skipped) — enough for a real retirement number; its hub then lists whatever of the last step is still blank, per person, and links each Refine card straight to its Inputs section.
- A **Take a quick tour** button at the bottom of the wizard starts an 11-tile walkthrough of the top bar, sidebar and core features (see [Quick tour](guide/getting-started.md#quick-tour)).
- See [First run — Guided Setup wizard](guide/getting-started.md#first-run--guided-setup-wizard) for the wizard itself.

The tab has eight **group tabs** floating on the left, each with a done dot, and under them the **last change** in words with **Undo** and **Redo**. A [results line](#results-line) sits under the top bar. Picking a group shows one table: a label column, then a column per person, whose names stay in view as you scroll.

- Each **section** is a band in that table. A closed one shows its main figure under each person (Wages shows each salary), and an advanced one with nothing set reads "Not used". A "Needs a look" chip appears when an input warning names the section, and the warning itself sits at the top of the open section.
- Every row has its label once. A person's value is always in that person's column, a household value sits across both, and a dash marks what doesn't apply to someone. A solo plan has one column.
- Figures the app works out, such as current age and years to retirement, sit in the same columns as text.
- Explanations are in the ⓘ beside a section or a field.
- **Expand all / Collapse all** covers every section in the group; that button and a "Next: …" button sit at the group's top and bottom.
- Units sit inside the box ($ prefix, /yr or /mo suffix, % suffix), and a field with nothing set shows a hint such as "No cap" instead of 0.
- Lists (pensions, spending phases, life expenses, windfalls, long-term care, RSU grants, past Roth conversions, inherited IRAs, deferred comp) are rows too. An entry sits in the column of the person it is about, its name first and its figures under it; spending phases are the household's, so they sit across both columns.
- **+ Add** under a list adds an entry for the person whose column it is in. The **⋯** beside an entry's name has **Duplicate**, **Move to** the other person and **Remove**. Spending phases also move up and down, since the first one covering an age wins. Adding, copying or moving an entry puts the cursor in it; removing one goes to the next.
- The groups and their sections:

#### Groups and sections

| Group | Section | What it holds |
|-------|---------|---------------|
| Household | People | Each person's name and birth year, plus the partner toggle, which also sets the filing status |
| | Filing status & state | Married filing jointly, single or head of household (joint only while a partner is on, since two people filing separately isn't modelled), and your **state** for income tax, computed from its real brackets, or a Custom flat rate. *Advanced:* a planned move to another state and the age it happens (see [State move](#state-move)) |
| Income | Wages (W-2) | Salary, bonus, real salary growth. *Advanced:* a salary cap |
| Income | RSU grants | *Advanced:* any number of RSU grants per person (label, annual vest value, start/end age) |
| | Self-employment (Sch. C) *(Advanced)* | Schedule C net profit (after business expenses, before self-employment tax). It carries income tax and self-employment tax, earns the §199A deduction below the threshold, and drives Solo 401(k)/SEP-IRA/SIMPLE IRA contributions |
| | Pensions & annuities (1099-R) | Any number, per partner, with start age/COLA/survivor continuation |
| | Social Security (SSA-1099) | Each person's estimated benefit and claiming age, with the "I have no Social Security benefit" switch. A **Guided Social Security setup** button beside the title walks through finding the figure on ssa.gov (links to your my Social Security account and the SSA Quick Calculator), then takes each person's monthly benefit and claiming age (62–70), converts it to a yearly figure and writes both only when you apply. Changing a claiming age rescales the benefit beside it by the plan's own claiming factors, in the field and in the setup; the last-change line shows both and one Undo restores both. *Advanced:* an optional **benefit cut** switch; once on, the calendar year a trust-fund shortfall starts cutting every payment and the share still paid from then on (the Trustees Report gives both figures; switching off keeps them) |
| Saving | Workplace plan | 401k contribution rate and employer match. *Advanced:* an optional Mega Backdoor Roth after-tax 401(k) amount (lands in Roth 401(k) as pro-rata money, not Roth IRA; limited to the pay left after other deferrals); a governmental 457(b) contribution rate that stacks independently of the 401k limit; the plan's Normal Retirement Age and your own historical underutilized 457(b) room, which together size a final-three-years special catch-up |
| | IRAs | A Traditional IRA contribution sharing one combined limit with a Roth IRA contribution, with a note when your income (after 401(k) and 457(b) deferrals) limits the Roth amount, saying how much is allowed. *Advanced:* whether you're covered by a workplace retirement plan (gates the Traditional IRA deduction phase-out), and an annual Traditional IRA → Roth conversion amount for backdoor Roth (every year from next year, with no age window) |
| | HSA | Employee/employer contributions; coverage type (self-only vs. family, which governs both partners since the family limit is shared). *Advanced:* this year's expected qualified-medical spend, which splits an HSA withdrawal into tax/penalty-free medical vs. taxable non-medical |
| | Self-employed plans *(Advanced)* | Self-employment earnings fund one plan, because one business's employer contributions are limited together and a SIMPLE IRA can't sit beside another plan. The plan is chosen from what you enter: a SIMPLE IRA deferral if you enter one, else a Solo 401(k) if it has a deferral rate or balance, else a SEP-IRA if it has a balance, else a SIMPLE IRA if it has a balance. With none of these entered, nothing is contributed. A Solo 401(k) is an elective-deferral rate plus an employer contribution; a SEP-IRA is the employer contribution alone. Both use **Employer contribution, % of net earnings**: 20% unless you change it, which is also the most the law allows, and 0% for none; a SIMPLE IRA is a flat-dollar deferral plus an employer contribution (the match rate, paid only on the deferral made), and a first-contribution year anchoring its 2-year 25%-penalty window |
| Balances | Balances | 401k, Roth 401(k), Traditional IRA, Roth IRA, HSA, Taxable and Cash. *Advanced:* the share of the brokerage balance that is unrealized gain (50% unless you change it), 457(b), Solo 401(k), SEP-IRA and SIMPLE IRA, and the taxable account's qualified dividend yield and interest and other dividend yield |
| | IRA basis & Roth history *(Advanced)* | Cumulative nondeductible IRA basis and the Roth IRA withdrawal-ordering inputs: cumulative contribution basis, first-contribution year for the account-level 5-year qualified-distribution clock, and a conversion ledger (each entry's own amount, year and taxable flag for its own 5-year recapture clock) |
| | Inherited IRAs & deferred comp *(Advanced)* | Any number of inherited IRA entries (label, current balance, decedent's death year, source type, 10-year-rule-vs-stretch distribution rule, and for the 10-year rule whether the decedent had already begun their own RMDs). Each has its own tracked, compounding balance and legally forced distribution schedule that bypasses the withdrawal waterfall entirely and is never subject to the early-withdrawal penalty. Plus any number of non-qualified deferred comp (NQDC) elections, each a label, deferred amount, and fixed payout year: a §409A-style deferral that bypasses the withdrawal waterfall entirely and lands as ordinary income in exactly its own payout year |
| | Early-withdrawal exceptions *(Advanced)* | Rule of 55 (per person: a 401(k) or Roth 401(k) draw after leaving the employer in or after the year you turn 55 skips the 10% penalty; needs a retirement age of 55 or later), first-time homebuyer, higher education, medical, health insurance while unemployed |
| Retirement | Timing | Each person's target retirement age and life expectancy, with years to retirement |
| | Spending | Current spending (housing included), retirement spend target (leave out healthcare and owned-home costs; include any rent) with the housing the plan adds in retirement shown under it, safe withdrawal rate, spending phases |
| | Healthcare costs | Each person's ACA premium before 65 and Medicare cost. *Advanced:* whether a retired person is covered by their still-working partner's employer plan, which keeps them off the marketplace until the partner retires, and whether to assume the SSA-44 appeal for the Medicare IRMAA surcharge. A **Guided ACA setup** button walks through the benchmark premium, household size and Medicaid state and writes the ACA numbers for you |
| | Assumptions | Accumulation and retirement returns, inflation. *Advanced:* Monte Carlo standard deviation, healthcare/housing cost inflation excess, bequest target |
| Home & debts | Home | Today's rent, used until a home is bought or someone retires (the plan never adds rent in retirement), the housing the plan adds in retirement by stage, and, once "Own a home, or plan to buy one?" is on, either the purchase (price, down payment, mortgage rate/term, PMI, purchase age) or, with "Do you own it now?" on, the home as it stands (value today, balance owed, monthly principal and interest, years left, PMI while more than 80% is owed, and an optional purchase price); then property tax, insurance and maintenance, the home insurance share of that, real appreciation rate, keep-or-sell at retirement, extra principal payments |
| | Debts | Each person's debt balance, monthly payment and rate |
| | Vehicles | Up to two vehicle loans: balance, monthly payment, interest rate |
| Life events | Life expenses | Any number of one-time life expenses for each person (amount, their age) |
| Life events | Windfalls | One-time windfalls for each person (an inheritance, a gift: amount, their age, taxable flag) |
| Life events | Long-term care | Long-term care episodes for each person (onset age, duration, monthly cost, insurance offset) |
| Life events | Career break | Each person's career break (a switch, then start/end ages, income during the break, return salary; with no return salary, pay resumes where its growth path would have reached) |
| Life events | Life insurance | Each person's death benefit and the age cover ends (a switch; off keeps the typed values but the plan ignores them). A death at the end age is still covered; blank means that person's retirement age. The projection pays it, untaxed and less inflation until then, to a surviving spouse |
| Strategies *(Advanced)* | Roth conversions | Each person has a switch, a start and end age on their own clock and a fixed annual amount; a household choice sizes the year by those amounts or by a fill-to-target income ceiling (then the person with the larger pre-tax 401(k) converts first) |
| | Gain harvesting | One switch: in retired years, realise long-term gain up to the top of the 0% band, after conversions and under the ACA cliff in marketplace years (see [Withdrawal Sequencing](#withdrawal-sequencing)) |
| | Spending rule | The rule that flexes lifestyle spending with the portfolio: guardrails (the default), amortization (ABW) or Vanguard dynamic (see [Variable Spending](#variable-spending)). Also, for each rule, its own fields: the amortization rule's assumed real return (0 = the plan's own) and the Vanguard rule's largest yearly raise and cut (0 = the 5% and 2.5% defaults); and the guardrail bands; each field's label names the rule it belongs to |
| | Bridge income | Semi-retirement income window, taxed as ordinary income. Each person has their own on/off switch (off keeps the typed values) and, while on, their own amount, a self-employment or wages choice for the payroll-style tax (against their own Social Security wage base), and a start and end age on their own clock. Both people's income adds up, and each stops when that person dies |
| | 72(t) SEPP | Including which account the series draws from. The plan models one series. With a partner, each person has a switch and turning one on turns the other off; the figures sit in that person's column and the start age is theirs |
| | Survivor planning | Survivor spending as a % of couple spend |
| | IRS limits | Shown, not edited: 401k base limit, combined Traditional + Roth IRA limit and age-50+ catch-up, §415(c) limit, HSA self-only/family limits and age-55+ catch-up, SIMPLE IRA base limit and age-50+/ages-60–63 catch-ups, §401(a)(17) compensation limit. Each app release updates these to the new year's figures. A limit changed in an earlier version keeps your value, with **Use the legal figure** beside it, until the next yearly update; the 401k catch-ups, Roth phase-out bands and Traditional IRA deduction phase-out bands have no field and follow the release |

**ACA inputs** live on the ACA tab, not the Inputs tab, in a table of the same kind with each person's quote in their column, so the fields sit beside the subsidy they drive: household size, the expanded-Medicaid flag, the benchmark premium (your area's second-cheapest Silver plan) and the per-person quotes it is built from, real income growth for ACA indexing, the MAGI override and the dividend estimate, the withdrawal order used in ACA years (normal, Roth first, or taxable then Roth) and, for a couple, an optional Roth-first draw while a retired person is on a partner's plan.

- The Guided ACA setup button sits beside the title of this section and of Healthcare costs.
- Each person's flat ACA premium stays in Healthcare costs on the Inputs tab.

#### Advanced fields

There is no Simple/Advanced switch. A field marked *(Advanced)* in the table appears once it holds a value or you edit it; until then its section shows **Show N more fields**. An Advanced section with nothing set starts closed and reads "Not used"; click it to open it. Links from warnings, the Glossary and the Tab inputs panel open the group, reveal the field and put the cursor in it.

- Hiding never deletes data: a field you filled in is always shown, and the legally sourced figures that update with each app release (IRS limits, brackets) never count as filled in for this.
- Loading the sample plan or Settings' **Reset ALL inputs to defaults** needs no mode change.
- The group dots count the two groups every plan needs — Household (a name and birth year per person) and Retirement (retirement ages, spend target and withdrawal rate); the other groups' dots light up once they hold any data.
- Every analysis tab derives its numbers from these values.

#### State income tax

Inputs → Household → Filing status & state carries a state selector (all 50 states plus DC, plus **Custom flat rate**): picking a state taxes income through that state's real brackets and deduction, and taxes Social Security only where the state does (a flat rate always taxes it; Roth conversions and taxable-account gains are taxed either way); the flat "State income tax rate" row shows only while no state is picked (Custom, or not yet chosen — an unchosen selection computes exactly as Custom, so existing plans keep their numbers).

- A state with a figure that could not be confirmed against a source is selectable but marked *unverified*; states whose row is a year behind the table year say so.
- The Guided Setup's last step (Spending, target & state) has the same selector. Leaving it unchosen is allowed: the wizard says once which flat rate it will use. Settings' plan-wide reset ("Plan-wide spending, assumptions, state tax, pensions, HSA coverage, IRS limits & advanced strategies") returns it to unchosen.
- A "pick your state" warning appears (beside the field and on the Dashboard) only while the selection is unchosen — picking Custom is treated as deliberate.
- When an app release bundles a newer state table, an unedited state selection moves to it automatically on launch; one with edited figures is left as it is. The Dashboard's figure update banner says which (see [Yearly tax figures](guide/maintenance.md#yearly-tax-figures)).
- Switching away from a state whose figures were edited asks for an inline Discard / Keep confirmation first; an unedited state, Custom and unchosen switch immediately.
- See the Glossary's "State Income Tax" entry.
- See [Getting started](guide/getting-started.md) and [Maintaining your inputs over time](guide/maintenance.md) for setup and upkeep guidance.

#### State move

Inputs → Household → Filing status & state also takes a planned move (*Advanced*): **Move to another state** picks the state, edited like the home state, and **Move at Person 1's age** sets the first year it taxes.

- From that year on every year, a survivor's included, is taxed by the new state's brackets, deduction and Social Security rule. The year switches whole: part-year residency is not split.
- An age not after today's makes no move. Medicaid expansion for the ACA stays the home state's setting.
- Compare shows the move as a row, and Withdrawal Sequencing names the state and year.

#### Solo vs. partner mode

Person 2 is optional, controlled by the partner toggle (`p2Enabled`, which also sets `filingStatus` to `mfj`/`single`). A solo plan can then switch to head of household in Inputs → Household → Filing status & state; turning the partner on moves it back to `mfj`.

- When the partner is disabled, Person 2's fields drop out of every Inputs section and **every** analysis tab hides its P2 columns, rows, KPIs, chart series, and tooltips, running as a single-person plan.
- Previously entered P2 values are preserved in state, so re-enabling the partner restores them. While the partner is off, no warning mentions them.
- The partner switch also changes the two ACA inputs that count everyone (`src/state/partnerSwitch.ts`). Blank ones stay blank:
  - An entered household size drops by one, or rises by one.
  - A benchmark premium that matches the quotes is worked out again from them. A typed one is split by the two flat healthcare costs, the same share the projection uses for a year only one of you is enrolled.
- A 72(t) SEPP that belongs to the partner does not run while they are off, and never becomes Person 1's.
- Comparison views (Compare Scenarios, What-If Scenarios) decide P2 visibility per scenario — a solo scenario shows `—` for P2 fields.
- The Survivor Planning tab is inherently two-person and shows an empty state in solo mode.

### Cash Flow

Current-year income waterfall: gross income → **Pre-tax contributions** (401k, 457(b), HSA, deductible IRA, self-employed plans) → **Est. Taxes** → **Housing** → **Lifestyle** → **Loan payments** (debts and vehicles, when there are any) → **Post-tax contributions** (Roth IRA, nondeductible IRA, Mega Backdoor Roth) → **Left over**, or **Gap** when pay falls short. Hovering either contributions bar lists the accounts and amounts behind it.

- When this year's pay does not cover taxes, housing, spending, loan payments and planned contributions, the tab gives the shortfall and says the projection does not take it out of savings. The Dashboard lists the same warning, with later working years.
- Shows effective savings rate and flags a funding gap if take-home doesn't cover planned post-tax contributions. The projection's year-by-year available-for-Roth, Roth demand and savings shortfall use the same definitions: spending includes today's housing (only a change in housing is added), and the mega backdoor counts as Roth demand. Both subtract debt and vehicle loan payments; the projection starts them in its second year.
- **What happens to pay left over** is said under the summary and in the tooltip: the projection invests bonuses and vested RSUs after tax, and treats any other pay left over as spent, not saved.
- A person who has reached their retirement age earns and contributes nothing in this year's view, as in the projection.
- **Once someone has retired** the tab is built from this year's row of the [Projection](#projection): Social Security, pensions and other income, less retirement spending (or the spending phase you are in), healthcare, home costs, care and the tax on that income. What is left is **Paid from the portfolio**, the same figure as the Projection's yearly draw. Tax on the withdrawals themselves and one-time expenses come on top and are shown apart.
- **While a partner still works** their pay is added to that income, and their contributions, the tax on their pay and their invested bonus and RSUs to the costs. The savings rate is still contributions over pay. There is no "pay falls short" warning, since the projection draws the shortfall, and the Dashboard's spending-above-80%-of-income alert counts all of the year's income.
- A **Chart** toggle switches between the stacked waterfall bar chart (default) and a Sankey diagram of the same flow — person incomes (plus a portfolio-draw node in a year with a gap) feeding one household-gross trunk that fans out into taxes, savings, housing, spending, and anything left over.
- Use this to verify that your contribution rates and spending are internally consistent before reading the [Projection](#projection) tab.

### RSU

Read-only summary of the RSU grants entered in the Inputs tab — a grant summary table (label, annual vest value, age window, status, lifetime value) and a chart of the vesting schedule broken out per grant, so overlapping grants and pauses from a career break or retirement are visible. RSU grants are edited exclusively in [Inputs](#inputs) → Income → RSU grants, under each person's name; **Edit grants** on this tab goes there. See [Cash Flow](#cash-flow) for how RSU income folds into this year's overall income waterfall.

### Real Estate

The monthly mortgage payment (principal, interest, any extra principal, property tax and home insurance in escrow, and PMI while it is owed) and the monthly cost to hold (that plus maintenance), compared with your rent today. HOA dues, FHA mortgage insurance and utilities are not included. Also a mortgage summary, equity growth chart, and extra-payment payoff analysis. Shows total interest savings from accelerated principal payments and the exact payoff date. Useful for deciding how aggressively to pay down the mortgage vs. investing the difference. Mortgage inputs are configured in [Inputs](#inputs) → Home & debts → Home.

For a home entered as owned now, the tab shows its value and equity today, the balance owed, the interest rate worked out from the payment and years left, and the interest still to pay. Months and interest already paid are not known, so they are left out.

### Projection

Year-by-year portfolio simulation from today through life expectancy.

- With a partner filing jointly, the run is a couple until the earlier life expectancy and the survivor alone after it: the survivor inherits the accounts, collects the larger Social Security benefit, files single, and spends `survivorSpendPct` of couple spending. Rows from then on are marked `deceased` in the projection data. See [After the first death](calculations.md#after-the-first-death).

- Tracks a combined Pre-tax (401k + Traditional IRA + 457(b) + Solo 401(k) + SEP-IRA + SIMPLE IRA), Roth (Roth IRA + Roth 401(k) combined), Taxable, and HSA balance for each person.
- The year table tags the row in which each partner retires with their name, as well as colouring it. Its Debt column adds personal debts and vehicle loans, as does the Debt Free milestone.
- The year-by-year table is grouped by five years; click a row to open its years. It starts with the main columns: year, ages, phase, pay, Social Security, yearly draw, portfolio and share funded. **All columns** adds each person's salary and accounts, the FIRE target, yearly need, debt, healthcare, life expenses, dividends and interest, and gains harvested, leaving out any that are empty in your plan. The app remembers which you last used. **Export CSV** always has every column.
- The list under the chart gives each milestone's year and its owner's own age, including retirements and Social Security claims already behind you, which are not drawn on the chart.
- Includes retirement phases, SS phase-in, RMD enforcement (independently per plan within the employer-plan family — a 401k and a 457(b) each satisfy only their own RMD — and independently again for a Traditional IRA, per IRS family-pooling rules; HSA and both Roth kinds are RMD-exempt), healthcare cost transitions, and bridge income windows.
- A governmental 457(b) has no 10% early-withdrawal penalty at any age (its one defining FIRE-relevant trait) and is drawn ahead of a 401(k)/Traditional IRA in the retirement waterfall to take advantage of that — see the Glossary's "457(b) Governmental Plan" entry.
- HSA withdrawals get real tax treatment: the first dollars of a year's HSA draw, up to the qualified-medical-spend amount entered per person on the Inputs tab, are tax- and penalty-free at any age; anything beyond that is ordinary income always, plus a 20% penalty before age 65 (no penalty at 65+).
- Roth withdrawals follow real ordering too: a Roth IRA is fully tax- and penalty-free once "qualified" (59½ and the account itself open 5 years); a non-qualified Roth IRA withdrawal draws contribution basis first, then conversions oldest-year-first (taxable portion of a year's conversion first; each with its own 5-year recapture clock — a backdoor Roth conversion never carries the recapture penalty, a pre-tax conversion does until its own clock runs), then earnings (taxable, plus a 10% penalty before 59½); a Roth 401(k) — funded mainly by Mega Backdoor Roth — has no such ordering, splitting every withdrawal pro-rata between contribution-equivalent and earnings instead.
- See the Glossary's "Roth Withdrawal Ordering" entry for the full breakdown.
- A second chart shows salary trajectory for both partners over the full career, including career break gaps. Living costs that pay does not cover during a break are drawn from the portfolio.
- The FIRE target shown here is today's own target: spend plus this year's healthcare (Medicare cost from 65), divided by your withdrawal rate.

### Life Events

Models one-time major expenses, one-time windfalls, long-term care episodes, and debt payoff timelines.

- Three tables: **Costs, windfalls and care** (when, how much, the portfolio that year and the share of it), **Debts** (balance, payment, rate, payoff and interest still to pay) and **Debt paydown timeline**, or **Costs by year** when nothing is owed.
- The figures at the top: **Total debt** (personal debts and vehicle loans, not the mortgage, the same figure as the Dashboard), **Interest still to pay**, **Planned costs** (life expenses plus lifetime long-term care) and **Debts and planned costs**, which is total debt plus planned costs. Interest and windfalls are not in that total.
- Shows how large expenses shift your target retirement date and affect portfolio at retirement.
- Use this tab to see the cost of planned events — a sabbatical, a home renovation, buying a vehicle outright, an assisted-living stay — and the benefit of planned inflows — an inheritance, a gift, a business sale — in terms of retirement portfolio impact.
- A windfall is the structural mirror of a life expense: deposited into the owner's taxable account instead of drawn (the survivor's if the owner has died), at any age, tax-free by default (mark it taxable for a one-time inflow like an inherited taxable brokerage account without a full basis step-up).
- An inherited traditional or Roth IRA/401(k)/other retirement account has its own dedicated Inherited IRA entries instead (see the Calculation accuracy table below), which model its real forced distribution schedule rather than a one-time windfall.
- Long-term care differs from both: it is a recurring cost over a duration, folded into the retirement need rather than a single-year draw, so it shows up in your FIRE target and Monte Carlo survival rate for as long as it's active. Each episode's row shows its own cost, even when two overlap.
- **Edit events** opens the life expenses. Events, windfalls and LTC episodes are entered in [Inputs](#inputs) → Life events (Life expenses, Windfalls, Long-term care); debt and vehicle loans in Inputs → Home & debts (the Debts and Vehicles sections).

### FIRE Summary

Full retirement readiness report: funding percentage, projected portfolio at retirement, income breakdown (SS, portfolio draw, bridge), and age-90 balance.

- **If you spent more or less** is a table of your plan beside four other spending levels: 60% of your spending (LeanFIRE), your spending with part-time pay (BaristaFIRE), 150% (ChubbyFIRE) and 200% (FatFIRE). Each row has the spending a year, the target today before Social Security, the share funded today and the age it can retire at (85% success), so it compares with your plan's own row. These ages always use assumed returns.
- **Two other targets** under it, half your target (Flamingo FIRE) and a lower withdrawal rate (Conservative FIRE), show when the projected portfolio reaches them, with no market test. See [Retirement target variants](#retirement-target-variants).
- The line under the tables says what **one more year of work** adds, in growth and contributions. It is left out once Person 1 has retired.
- **Can retire at** is the first age where at least 85% of 10,000 simulated markets leave you above your bequest target (or with any money left) at life expectancy — the same definition as the Dashboard's Plan success rate — alongside its success rate, the rate one year earlier, and your planned age's rate.
- It is found by narrowing in on the first age that clears the bar, starting from the age an average-return projection first survives. That projection ignores bad-sequence risk, so the answer is usually later than a steady-returns estimate would say.
- Once person 1 has retired the card reads **Retired**, with the plan's success rate and whether it clears the bar, and **Planned vs Earliest** is hidden.
- It takes a second or so to calculate and shows "…" until it arrives.
- The income breakdown uses each person's healthcare cost at their retirement age, or at today's age once they have retired (the Medicare cost from 65). The Plan Summary uses the same figures.
- **Plan success rate** and **Can retire at** come first; the FIRE target today and at retirement, before Social Security, come after them, with the age the projection reaches it. What the target comes to after Social Security is a separate block below, split into what is needed once Social Security and Medicare have started and what the years before that add. Someone already retired is charged only for the years still ahead.
- **FIRE target today, before Social Security** is the one the growth charts and the Projection table use: spend plus this year's healthcare (Medicare cost from 65), divided by your withdrawal rate.

### CoastFIRE

Computes your CoastFIRE number at every age from today through retirement and compares it to your portfolio.

- Once person 1 has retired the tab only says that CoastFIRE no longer applies.
- **Progress to CoastFIRE** is a gauge of your portfolio today as a share of the CoastFIRE number, with the amount still needed and about how many years until you reach it if you keep saving as planned. The years count to the first age before retirement at which the projected portfolio meets that age's own number, the same age as the CoastFIRE milestone on the Dashboard and Timeline.
- A chart sets your projected portfolio against the CoastFIRE number for each age. Where it rises above, you could stop all new contributions and let compound growth carry you to your retirement target on its own. **Show data** lists the values.
- The target is the one for your planned retirement year (spend plus that year's healthcare, grown above inflation, with the Medicare cost from 65), so retiring at 65 or later lowers the CoastFIRE number.
- The Dashboard, FIRE Summary, Timeline and Projection milestones all use the same number and the same test: the first year before retirement where your portfolio already meets the CoastFIRE number for that age.
- The FIRE target shown here is today's before Social Security (spend plus this year's healthcare, Medicare cost from 65, divided by your withdrawal rate). The CoastFIRE number is measured the same way, and both say so.

### What-If Scenarios

Side-by-side comparison of up to five retirement ages (−5, −2, target, +2, +5 years), leaving out any before today. Once person 1 has retired a one-line note replaces it, since no retirement age is left to compare.

- The table starts with the **plan success rate** at each age, on the same colour scale as everywhere else, so the row for your plan reads the same as the Dashboard. With Returns on Show both there is a column for each model. Only person 1's age moves; person 2 keeps their planned retirement age, while "Can retire at" on the Dashboard moves both people.
- One chart and one table show portfolio balance, funded share, amount over or under the target, yearly need before and yearly draw after Social Security, CoastFIRE status, and age-90 balance for each scenario.
- The funded share and the amount over or under are measured against the FIRE target at that age before Social Security, as on the Dashboard. "CoastFIRE today?" uses the same CoastFIRE number as the Dashboard, also before Social Security; the same goes for Compare Scenarios and the saved-scenario summaries.
- Below the table, **What moves your plan most** is a tornado chart: each assumption is moved down and up on its own, everything else held at your plan, and the change in one result is drawn as a bar. Pick the result with the **Measure** pills: Plan success rate (the default), Can retire at (85% success) or Portfolio at retirement. Once person 1 has retired only Plan success rate is offered: there is no age left to find, and the portfolio at retirement is today's balance, which no assumption moves. The widest bars are the assumptions your plan leans on most.
- The nine assumptions are inflation, investment return, retirement age, return volatility, life expectancy, healthcare cost growth, annual spending, Social Security claim age and salary. The swings are fixed (for example ±1 percentage point on returns, ±10% on spending) and shown under each name; click a name to open the Inputs section that holds it. Moving the Social Security claim age also moves the benefit to that age's amount, and never to an age already passed.
- Red bars mark a change that makes the result worse, green a change that makes it better, and the line is your plan today. The baseline is the same number the Dashboard shows, because every run uses the same 10,000 paths and seed. For the age you can retire at the axis runs backwards so an earlier age sits on the right; "none by" an age means no retirement age up to that one clears the success bar.
- An assumption that changes nothing for the chosen result, or does not apply to it, is named under the chart instead of drawn: retirement age is skipped for the age you can retire at (the search already varies it), volatility and life expectancy for Portfolio at retirement, and retirement age, Social Security claim age and salary once everyone has retired or started claiming. A turned-off partner is never changed.
- The tornado follows the top-bar **Returns** setting. On historical returns, Return volatility is "not used by this model" and the return input only changes growth until retirement, so most bars shrink to slivers: the plan clears nearly every historical path. Show both draws the usual assumed-returns tornado with a right-hand column of the same changes on historical returns (in points, years or dollars to match the measure, in the same left-to-right order as the bars, rose when an input matters there), so a near-zero historical swing is a small number, not an invisible bar; rows follow the assumed swing. On a single historical model the success-rate axis never zooms tighter than 20 points, for the same reason. Whenever historical returns are showing, a one-line headline above the chart states the largest swing any input makes, for example "On historical returns, no input moves success by more than 0.6 points."
- While the simulations run, grey placeholder rows hold the chart's place; it recomputes when you change an input.
- Quickly answers "what do I gain or lose by working two more years?"

### Bull / Bear

Side-by-side stress test comparing your base-case plan against a bull market (10% portfolio boost, 9%/6% forward returns) and a bear market (20% correction, 5%/4% forward returns).

- Runs a 10,000-iteration Monte Carlo for each scenario alongside the deterministic projection, so you can compare success rates, years-to-FIRE delta, and funded percentage across all three cases.
- The funded percentages and years-to-FIRE use the FIRE target before Social Security, as the Dashboard does. The target is the same in all three cases; only the portfolio changes.
- The Monte Carlo runs follow the top-bar **Returns** setting. On historical returns your return and volatility inputs only drive growth until retirement, so the two cases differ mainly by their starting balance shock (a note says so). With Show both the Monte Carlo figures become ranges, assumed to historical. The deterministic figures never change.
- Use this to understand how much an extreme market move in either direction would shift your retirement timeline.

### Compare Scenarios

Reachable from the **⇌ Compare** button in the top bar.

- Where the [What-If Scenarios](#what-if-scenarios) tab varies your *current* inputs, this lines up **two or three whole plans** — e.g. "Retire 55 in Texas" vs. "Retire 60 in California" — from your saved scenarios and the plan on screen. The current plan is compared as it stands and is never written to your scenarios.
- Pick the scenarios in the window the top-bar **⇌ Compare** button opens (two to three, from a list like the Scenarios window's: retire age, spend and % funded for each, with **Current plan** first). Until you pick, plan A is the scenario you are working from and plan B your edited plan, or the next newest scenario when there are no edits. **Compare with** in the Scenarios window opens the same pair. **Compare** in the picker jumps to this tab, where **Change…** reopens it. The chosen ones stay selected when you switch tabs and reset when you restart the app.
- Needs at least one saved scenario; with none it says so and points to **☰ Scenarios**.

The main view is a **side-by-side table**, one column per scenario (lettered A–C, with a matching colour and line style on the chart), grouped into **Safety** (plan success rate, success with each plan's spending rule, typical years of spending cuts, CoastFIRE today), **Timing** (can retire at (85% success), age the FIRE target is reached, planned retirement age, and person 2's when any compared plan has a person 2), **Funding** (funded at retirement, over or under target, portfolio at retirement and at 90), **Spending** (annual spend, yearly need before and yearly draw after Social Security), **Taxes & health** (lifetime taxes on withdrawals, early-withdrawal penalties, healthcare including IRMAA) and **Legacy** (median ending balance).

- Funding and the amount over or under target are before Social Security, at each plan's own withdrawal rate.
- Lifetime taxes cover income, capital-gains, Social Security, NIIT, Roth-conversion (401(k) and Traditional IRA) and state tax across the projection, not wage tax or FICA; IRMAA is counted under healthcare.

Every row with a clear direction tints the plan that is ahead and the **Ahead** column names it with the size of the lead (`+3.0 pts`, `2 yrs earlier`); plans within a tie margin of the best (2 percentage points on rates, 1 year on ages, 1% on dollars) are all tinted and read "tie".

- Each group header counts the rows each plan leads, and a strip above the table summarises it — there is deliberately **no overall winner**.
- Plan inputs (retire age, annual spend) are shown but never scored.
- Rows marked † (amount over or under target, balances, draws, taxes, healthcare, ending balance) scale with spend and retire date, so "ahead" there is a fact, not a verdict.
- A plan whose person 1 has already retired shows **Retired** in the can-retire row and is left out of that row's comparison.
- Each plan's column header has an **Assumed | Hist.** toggle that picks the return model for that plan's Monte Carlo rows. It starts from the top-bar **Returns** setting (assumed when that is Show both), is kept only until you restart the app, and resets every plan when you change the Returns setting.
- Rows that depend on the model are plan success rate, success with the spending rule, typical years of spending cuts, the age you can retire at and median ending balance. When the plans are on different models those rows are still scored, but the Ahead cell is marked * and an amber note explains that a plan on historical returns will usually lead; **Match all to A** puts every plan on plan A's model. Each cell carries an assumed or historical tag once any plan is on historical.
- Filter pills narrow the table to the rows one plan leads, or to inputs only.
- Monte Carlo rows show a placeholder while they calculate and name no leader until every plan has finished; a failed simulation reads "Failed" and is left out of that row's comparison; an age no plan reaches reads "Not found".
- A scenario that cannot be loaded gets a "Couldn't load" column with a Retry button, and one saved in an earlier calendar year carries an *older* badge (its ages are recomputed to today, its balances and tax year are as saved).

Below the table: a **portfolio-value-over-time chart** with one line per scenario and each plan's retirement age marked, and a table of every input that differs across the selected plans, grouped by Inputs section (it covers every field on the Inputs tab, names aside, and shows — where a plan has the feature or the partner switched off; when two lists have the same total it shows when each item happens; the state row shows each scenario's selected state and the table year its figures came from, with an *edited* marker when its figures were changed, or `Custom` / `Not set` with the flat rate). A warning flags when one selected scenario runs out of money before 90 and another does not (every pair is checked), and a "Worth knowing" note lists which assumptions differ between the plans.

**Why these differ** (a card below the table) takes plan A and plan B and splits the difference in one metric into a share for each Inputs section that differs: portfolio at age 90 (the same figure as the table's row), portfolio at retirement, lifetime taxes or Plan success rate.

- The shares are Shapley values: each is the section's average effect over every order the changes could be made in, so they add up exactly to the whole difference. Up to 8 changed sections are exact; with more, the share is an average over 64 random orders and is labelled approximate with its margin.
- Bars run green where a change helps the metric and red where it hurts, largest first. When the changes interact, the card says so: each share then includes part of their combined effect.
- An age you can retire at that differs is shown as a total only, since whole years can't be split fairly. The yearly tax-law figures count as one section.

### Timeline

Reachable from the sidebar's **FIRE Readiness** group as **Timeline**, or from the **View full timeline →** link on the Dashboard's FIRE Milestone Timeline card.

- Every milestone in your plan on one age-based spine: CoastFIRE, the age you can retire at (85% success; none once person 1 has retired), planned retirement, Social Security claiming age per person, and RMD start age per person (73 or 75 depending on birth year, per SECURE 2.0).
- Milestones that correspond to another tab are clickable and jump straight there — SS milestones open [Social Security Optimizer](#social-security-optimizer), RMD milestones open [RMD Projections](#rmd-projections), CoastFIRE opens [CoastFIRE](#coastfire).
- A milestone list below the visual spine repeats the same jump links for accessibility.

Milestones at the same age share one dot, and each label sits on its own row, so none overlap at any window width.

### Social Security Optimizer

Social Security claiming age optimizer from age 62 to 70, starting at your next birthday once you are past 62. Someone already collecting, or past 70, sees their benefit and no recommendation.

- For each claiming age it shows the monthly benefit and total cumulative lifetime benefit, counting every year from the claiming age through the year you reach your life expectancy.
- Breakeven crossover analysis shows at what age later claiming recovers the foregone early benefits — useful for deciding whether to claim early or wait for the maximum delayed credit.
- For couples, each partner's benefit gets a **spousal top-up** — SSA's excess method: their own benefit plus half the higher earner's PIA minus their own PIA, with only the excess reduced for the age the spousal benefit starts (the later of the two filings) — applied automatically, without either partner electing it.
- Each claim-age row is a full two-person calculation: it holds the other partner's claim age at their planned age and counts only this partner's own payments, with the top-up paid once both have filed.
- Survivor benefits are not modeled, so the value of the higher earner delaying is understated.
- A "with spousal top-up" row appears whenever it changes the figure, and the boosted amount is what flows into the Projection, Cash Flow, and the household FIRE target, not just this tab.
- The top-up only begins once **both** partners have filed — SSA cannot pay a spousal benefit before the higher earner has claimed — so in the Projection a partner who claims early collects their own benefit alone until the year the other partner also claims, then steps up.

### Plan Optimizer

Reachable from the sidebar's **Optimization** group. Searches the levers that interact most together, rather than one at a time: retirement age, each person's Social Security claim age (62, full retirement age, 67, 70 and the age on file), withdrawal order, Roth conversion windows and strategy, a 72(t) series when retiring early needs one, and 0% gain harvesting (switched the other way from the plan's setting, when the plan holds taxable money in retirement).

- Pick a goal and a success target (75–95%, default 85%), then **Find my best plan**. **Retire earliest** finds the earliest age whose best combination reaches the target; **Spend the most** finds the most yearly spending at your retirement age; **Leave the most** finds the most after-tax money left to heirs without falling below the target or giving up more than 2 points of your plan's own success.
- Every combination is screened at 1,000 simulated markets with one seed, then the 5 best and your plan are rerun at 10,000. For **Leave the most**, if none of those 5 keeps enough success, it reruns more of the list, up to 25. Runs take one to several seconds, sharing the work between processor cores; the bar shows how much is done, names the age being tested for **Retire earliest**, and has a **Cancel**.
- A run keeps going if you leave the tab, and its result is there when you return. If you change an input or the Returns setting meanwhile, the run stops and the tab says so, with **Run again**.
- The result: the goal's headline, Plan success rate, the age money runs out in the worst 10% of markets, lifetime tax, and a table of each changed setting (now → suggested) with its share of the gain. Shares are Shapley values, so they add up to the headline; a setting that hurts on its own but helps together with the others shows as negative.
- **How solid is it** reruns the suggestion retired a year earlier and later, with two bad years (−25% real each) right after retiring, and with life expectancy 5 years shorter and longer (saying whether a Social Security suggestion flips). The runner-up is always shown.
- Your plan is always a candidate. Differences under 2 points of success or 1% of a dollar figure are ties, and a tie keeps your plan; the card then says your plan stands, and why. A candidate that leaves spending unfunded while waiting to claim Social Security, or whose 72(t) series would break, is never suggested.
- **Apply these changes** writes the suggestion to your plan as one change you can undo from any tab; moving a claim age also rewrites the stored benefit to that age's amount. **Save as scenario** saves it without touching your plan. Once your inputs change, the result stays on screen marked stale and both buttons wait for a new run.
- Success is the plan success rate at fixed spending (the guardrail spending rule isn't applied), with taxes from the average-return path replayed on every market. The run record at the bottom (seed, path counts, Returns model, version) lets a result be reproduced. The Returns switch picks the market model; Show both runs on Assumed.

### Contributions

Savings rate matrix showing how changes in 401k contribution rate interact with different retirement ages to reach your retirement target. Includes a heatmap visualization — cells are shaded by portfolio size (greener = larger) so the optimal rate × age combination is immediately visible. Use this to find the minimum contribution rate that supports your target retirement age. Pair with [Roth Ladder](#roth-ladder) to plan the tax treatment of those contributions. When nobody has a salary the tab says it doesn't apply.

The figures at the top are each person's rate with the yearly amount the plan contributes at it, and the IRS limit with the catch-up from age 50 (a larger one from 60 to 63). A couple with different limits sees both.

### Roth Ladder

Models yearly conversions from the pre-tax 401(k) to Roth, over each person's own ages. The stop age itself does not convert: 62 to 67 converts at ages 62–66, and every tab that shows the window says so.

Traditional IRA money converts through its own yearly amount in Inputs → Saving → IRAs. When a plan does that, this tab says so in a note, because its figures cover the 401(k) only.

When both partners convert, the tab totals each person's fixed amount over their own age window, lists both windows, and shows both people's ages and balances in the schedule.

- Two conversion modes: a fixed annual amount, or **fill-to-target** — set an ordinary-income ceiling (e.g. the top of a tax bracket) and each year converts just enough to reach it, solved fresh against that year's actual income rather than one number picked in advance. That income includes the year's withdrawals (pre-tax draws and gains on taxable sales) and the withdrawal that pays the conversion's own tax.
- Either way, the tax cost is computed automatically each year from real federal tax brackets stacked on that year's other income, withdrawals included (plus your state's brackets once you pick a state in Inputs → Household → Filing status & state; the tab's total, blended rate and Rate column include it) — there's no rate to enter or guess, and the effective rate shown can vary year to year as other income changes.
- Fill-to-target automatically stops short of the 400% FPL ACA subsidy cliff if a benchmark premium is set in the ACA tab's ACA inputs, counting the year's withdrawals in MAGI, and never exceeds the available pre-tax balance.
- **Keep conversions under the first IRMAA tier** (Advanced, shown once a fill target is set) adds a third limit: the year's MAGI, realised gains included, stays at or under the first Medicare surcharge tier for the year's filing status. Medicare prices a year's surcharge from the income two years earlier, so the limit applies only in a year someone alive will be 65 or older two years on; before that a conversion cannot raise a premium. Income already over the tier with no conversion gets none. It does nothing in fixed-amount mode, and is off by default.
- Shows the cumulative tax cost and Roth balance built up over the ladder period.
- With no conversions set up, the tab shows one line saying where to turn them on.
- **Compare conversion strategies** (a card under the schedule) runs your plan, no conversions, and filling the 12%, 22% and 24% federal brackets over your own conversion window and owner, then lines them up: lifetime withdrawal-phase tax, healthcare including IRMAA, after-tax ending wealth, and the plan's success rate.
  - After-tax wealth counts any pre-tax money left at the end net of the **heirs' tax rate** slider (22% by default; a comparison setting, not a plan input).
  - Each fill strategy already stops at the 400% FPL ACA cliff in a marketplace year when a benchmark premium is on file.
  - The best figure in a column is highlighted only when it clearly leads. A one-line verdict appears only when a strategy beats both your plan and the baseline without lowering success.
  - Success rates run one row at a time and follow the Returns setting (Show both uses assumed).
  - **Use this** asks first, then sets the fixed amount and the fill target; nothing changes until you confirm.
  - The bracket ceilings are one number for the whole window (top of the bracket plus the standard deduction when the window opens), so they drift if the deduction changes mid-window.
- Useful for planning low-income years where converting pre-tax 401k funds to Roth at a low rate makes sense.
- Every conversion this tab produces is recorded with its own 5-year recapture clock, so a later non-qualified Roth IRA withdrawal is taxed and penalized against your *real* conversion history — see the Glossary's "Roth Withdrawal Ordering" entry.
- Conversion strategy inputs live in [Inputs](#inputs) → Strategies → Roth conversions; your Roth IRA contribution basis, conversion ledger, and first-contribution year (for the account-level qualified-distribution clock) live in Inputs → Balances → IRA basis & Roth history, under each person's name.
- See also [RMD Projections](#rmd-projections) to understand the mandatory distributions you're working to reduce, and [Cash Flow](#cash-flow) for **Mega Backdoor Roth** — a different, complementary strategy (an after-tax 401(k) *contribution*, promptly converted, rather than converting existing pre-tax balances) entered per partner in Inputs → Saving → Workplace plan, and landing in the Roth 401(k) balance, not Roth IRA.

### Withdrawal Sequencing

The order money leaves your accounts in retirement (Taxable → 457(b) → 401k/Traditional IRA → Roth) with Social Security phase-in and RMD enforcement.

- **What the portfolio has to cover** adds up in two blocks, both before income tax: spending plus healthcare before Social Security and Medicare, and spending plus Medicare less each benefit once everyone has both. The first block uses the health insurance cost you entered. With a benchmark premium set, the Projection prices ACA years from income instead, so its first years can differ, and the card says so.
- A 457(b) draws ahead of a 401(k)/Traditional IRA since it carries no early-withdrawal penalty at any age.
- Shows the tax-efficient draw order and account depletion timeline.
- An annual tax breakdown chart displays federal tax on capital gains, ordinary income tax, tax on Social Security, the federal tax on Roth conversions, NIIT, and the extra state tax on conversions and gains as stacked bars across every retired year (the ordinary and SS bars, labelled "federal + state", already include their state share; the capital gains bar is federal only and the state tax on gains is the extra-state bar).
- **Draw pre-tax accounts before taxable** (ACA inputs, Advanced) switches the order to every 401(k), Traditional IRA and 457(b) first, then taxable, then Roth, then HSA. A year the ACA draw order or the partner-plan Roth-first option applies keeps that order. It is off by default.
- **Compare withdrawal orders** (the first card on the tab) runs your plan, the standard order, the two ACA-year orders (only while a benchmark premium is on file) and pre-tax first over the whole projection, and lines up lifetime tax *plus early-withdrawal penalties*, healthcare including IRMAA, after-tax ending wealth (the heirs' tax rate slider, as on the Roth Ladder card) and plan success. Penalties are added to the tax column because drawing pre-tax money before 59½ is where the orders differ most.
- The card works like the Roth Ladder one: the best figure in a column is highlighted only when it clearly leads, success rates run one row at a time, and **Use this** asks first, then sets both order inputs so the other setting is cleared.
- The year-by-year figures are in the [Projection](#projection), linked at the foot of the tab. Under **All columns** it has **Dividends & interest** when a yield is set and **Gains harvested** when harvesting is on.
- With **gain harvesting** on, the tab gains a fourth figure, **Tax and premiums saved**: lifetime income tax, NIIT, tax on Social Security and conversions, IRMAA and ACA net premiums, against the same plan with harvesting off. It turns amber with "costs more than it saves" when harvesting costs more, which happens: the harvest can make Social Security taxable, costs state tax in most states, can owe NIIT late in a plan and shrinks an ACA subsidy, and gains never sold get a stepped-up basis at death anyway.
- A planned state move adds a **State move** row with the new state and the year.
- Read alongside [Roth Ladder](#roth-ladder) and [RMD Projections](#rmd-projections) for a complete picture of the tax lifecycle in retirement.

### ACA & Healthcare

ACA subsidy estimator using the prior year's HHS poverty guidelines, the ones the marketplace applies (updated with each app release). Alaska and Hawaii have their own, higher guidelines, used when that is your state.

- When nobody is retired and under 65 in any projected year, the tab says so and shows only the Medicare costs.
- The headline — MAGI, FPL percentage, contribution cap, estimated APTC subsidy and net monthly premium — is for the **first projected year anyone is retired and under 65**, taken from the same year-by-year household MAGI the Projection uses, not from today's income.
- An **ACA by year** table lists every such year (ages, wages still counted, Roth conversions (401(k), plus the taxable part of IRA conversions), other income, MAGI, FPL %, cap, net premium, and notes for who retires or reaches Medicare and for the Medicaid range, below-100% and over-400% years), so a household where one partner retires first can see the years their spouse's wages keep MAGI over the cliff and the years after those wages stop.
- Flags Medicaid eligibility in expansion states. It does not model the work requirement that starts in 2027 (80 hours a month of work or community engagement for expansion adults under 65, with denied applicants also barred from marketplace subsidies).
- Shows a per-source MAGI breakdown for the headline year (wages, Roth conversions, bridge income, Social Security — the full benefit, not just the taxable portion — and other income) when auto-MAGI is active; each partner's wages (less pre-tax 401(k), 457(b), HSA and deductible IRA contributions, as AGI does) count toward MAGI only until their own retirement age, 401(k) conversions and bridge income only inside their own age windows, and the taxable part of a yearly IRA conversion every year it runs.
- The "Estimate MAGI from the plan" switch is on by default. Turn it off to type your own MAGI: it replaces only the headline; the table always shows the engine's figure.
- **Withdrawal order in ACA years** (the ACA tab's ACA inputs, Normal by default) makes the Projection protect the credit in any year someone is on a marketplace plan and income already fixed for the year (wages, SS, bridge, conversions) is under the 400% FPL cliff: **Roth first** draws Roth money before taxable and pre-tax accounts so withdrawals add nothing to MAGI, and **Taxable, then Roth** draws taxable first (only its gain share counts toward MAGI), then Roth, with the 401(k) last.
- The table tags those years with the order used.
- Years already over the cliff, and years under 100% FPL outside a Medicaid-expansion state, keep the ordinary order.
- **Covered by a partner's employer plan** (Retirement plan → Healthcare costs, Advanced, per person) keeps a retired person off the marketplace while their partner is still working: no premium and no ACA year until the partner retires, and none at all if they reach 65 first. From 65 there is no Medicare cost or IRMAA surcharge for them either while the partner works. If the employer has fewer than 20 staff, Medicare usually pays first, so enter its cost for those years as life expenses.
- **Draw Roth first while on a partner's plan** (ACA inputs, couples only) spends Roth money in those covered years so nothing is sold from taxable before ACA years begin.
- In a year only one partner is enrolled, the benchmark premium is scaled to that person's share of the two flat ACA premium estimates.
- The headline, tiers table and cliff chart are in the first ACA year's real dollars: the benchmark grown with healthcare inflation and the contribution caps indexed (premium growth over the *real income growth for ACA indexing* input), matching the table.
- The poverty line itself is not scaled — it tracks inflation, like every other real-dollar figure here.
- A subsidy cliff chart plots net monthly premium vs. MAGI across the full FPL range with vertical markers at tier boundaries.
- An FPL income tiers table shows contribution cap percentages and dollar thresholds for your household size.
- Relevant for anyone planning to retire before age 65 — pairs with [Roth Ladder](#roth-ladder) and [Variable Spending](#variable-spending) for ways to change your income in ACA years; the Glossary's ACA entry explains what counts as MAGI.
- Once a benchmark premium is entered here, the year-by-year [Projection](#projection) also uses it — your pre-Medicare healthcare cost is priced from each year's actual income against this same subsidy schedule instead of a flat estimate, so a Roth conversion that pushes you over the 400% FPL cliff shows up directly in your portfolio draw.
- The **How your withdrawals are set up, and why** card walks your own plan in phases (on a partner's plan, then ACA years, split wherever the withdrawal order changes) with the income the ACA sees, the headroom under the 400% cliff, the net premium and how taxable, Roth and 401(k) move, then lists each withdrawal order with what it is for and what to watch.
- The tab's **ACA inputs** card, at the top, opens folded to a one-line summary once a benchmark premium is set. It is the one place these are edited: household size, the expanded-Medicaid flag, the benchmark premium and per-person quotes, real income growth for ACA indexing, the MAGI override, the dividend estimate, the withdrawal order and the partner-plan Roth-first draw (each person's flat ACA premium stays in Inputs → Retirement → Healthcare costs).
- Its **Guided ACA setup** button (also at the top of the Healthcare costs section) walks through finding them: dependents and state (which sets the Medicaid flag; picking a state anywhere does too), the income to live on until Medicare, a healthcare.gov checklist for the second-lowest-cost Silver plan with a monthly quote per person at today's age, and, on the last of four steps, a review of every value it will write. The Medicaid toggle appears only when no state is set (or on request), and the partner-plan question only for the partner who retires first. The withdrawal guide's option cards each have a **Use this** button that sets the order directly.
- The setup's **Income** step has the same Roth conversion and bridge income fields as Inputs → Strategies, the yearly IRA conversion for anyone with a Traditional IRA, and the dividend yields until the plan has them. It shows the first-ACA-year MAGI and the distance to the cliff as you type. Turning a switch on with no ages set fills in retirement to 65. If you typed your own MAGI, it says this income does not change it and offers the switch back to the plan's figure.
  - From the plan it takes the income to type into healthcare.gov, who needs a quote (nobody who goes straight to Medicare), one dependent for a head of household, and the state lived in by the first ACA year when a move is planned.
  - It asks for the dividend and interest yields when none are set. They apply to the whole plan and replace the dividend estimate. Gains from selling are never asked for, since the projection counts them.
- Quotes are aged to each person's first enrollment year with the federal age curve (not in New York or Vermont) and the household's net premium is split by those age-rated shares; nothing is saved until Apply.
- The projection keeps the benchmark flat from that first year apart from healthcare inflation.

### Sequence Risk

Stress-tests the portfolio against four fixed-return withdrawal scenarios plus the same 10,000-run Monte Carlo the Dashboard shows as Plan success rate. The four scenarios cover the same years as the simulation, from retirement until the last partner reaches life expectancy, and take each year's yearly draw from the projection, so a year whose income covers spending draws nothing. The simulation comes first, then the four scenarios with the returns they assume in one line. The end-of-window figures name the last partner living and their age when the window ends; the year-10 figures appear only when the window is that long.

- Shows the success rate and the range of outcomes: the middle result, bad markets (9 in 10 end higher), good markets (1 in 10 end higher) and the 25th and 75th percentiles.
- What sequence risk is, and what can soften it, is in the Glossary; a link on the tab opens it.
- The Monte Carlo has two return models, picked with the top-bar **Returns** setting (the tab's own Normal / Historical pill is gone): **normal** draws returns via the Marsaglia polar method with configurable mean and standard deviation; **historical** resamples real 5-year blocks of actual S&P 500 real returns (1872–2025, derived from Robert Shiller's historical dataset) instead, preserving real multi-year sequences a random draw can't — a genuine Depression- or 2008-shaped stretch, not just a bad single year. With **Show both** the tab draws two panels side by side (assumed in amber, historical in rose) on one shared axis, with the success rate, middle result and bad-markets result under each, and a **Why the two disagree** table: average real return, volatility, what the portfolio holds and the sample behind each.
- Both are seeded and reproducible; neither is "more correct" than the other, and comparing them is itself informative.
- Use this to understand how much a bad run of early returns could derail an otherwise sound plan.
- Pair with [Variable Spending](#variable-spending) to see whether adding spending flexibility improves the plan success rate.

### Variable Spending

A flexible spending rule, and what adopting it is worth. Three rules, picked with the pills at the top (the same choice as [Inputs](#inputs) → Strategies → Spending rule):

- **Guardrails** (the default, Guyton-Klinger): cut lifestyle spending 10% when the withdrawal rate rises past an upper band, raise it 10% when it falls below a lower one.
- **Amortization (ABW)**: each year, re-solve the spending the portfolio can pay for to the end of the plan, counting the income and costs still to come and finishing at your bequest target.
- **Vanguard dynamic**: aim at a fixed share of the portfolio each year, but let spending rise at most 5% and fall at most 2.5% a year (both editable).

The tab:

- A row of the selected rule's own figures: for guardrails the initial withdrawal rate and the two bands; for amortization the return it assumes, the first year's spending and the bequest target it spends down to; for Vanguard dynamic the target withdrawal rate and the two caps.
- **What flexibility is worth**: two Monte Carlo survival rates, one where you spend exactly what the plan says every year and one where the selected rule flexes spending, run down the **same** simulated return paths, so the gap between them is the spending rule alone rather than two different draws. Beside them, the number of years a typical path lowers spending: the price of that flexibility.
- **Spending rules compared**: all three rules on the same markets, with each one's success rate, lifetime lifestyle spending on a typical and a bad (10th percentile) path, the typical path's worst year as a share of the plan, and how many years spending falls. A rule that moves a little every year counts more falling years than guardrails' 10% steps.
- **Lifestyle spending across markets**: the selected rule's spending each year, the typical path with a 10th–90th percentile band.
- Below, the selected rule on the average-return path, showing only the years it changes spending until you choose **Show all**: for guardrails the year-by-year guardrail table and a chart of the withdrawal rate against its bands (a step cut short by the 75%–150% limits shows its real size, and a year already at a limit reads "At the 150% cap" or "At the 75% floor" and doesn't count as a change; once the money runs out it reads "Portfolio is empty" and spending holds); for the other two a table of each year's change and the spending it settles on.
- The survival rates follow the top-bar **Returns** setting. On historical returns guardrails are worth little, because the plan almost never runs hot enough to trigger a cut; Show both gives ranges, assumed to historical, and runs the rule comparison on Assumed.
- Only lifestyle spending flexes; healthcare, home carrying costs and taxes stay rigid. Every rule is bounded to 75%–150% of the planned lifestyle spend, so a plan cannot starve itself into apparent success and the three stay comparable. Amortization often hits the 150% ceiling on a well-funded plan, since it is built to spend whatever is left over.
- Wherever another tab shows a success rate with flexible spending (Sequence Risk, Bull / Bear, Compare, the Plan Summary), it uses the selected rule and names it.
- Guardrail bounds are configured in [Inputs](#inputs) → Strategies → Spending rule.
- See [Sequence Risk](#sequence-risk) for the complementary Monte Carlo stress test.

### Inflation

Re-runs your projection across six inflation rates (2%, 2.5%, 3%, 3.5%, 4% and 5%) and shows, under each rate, the portfolio the day you retire, the target for that retirement year and the share funded (both before Social Security) and whether you are already coasting. Use this to understand how sensitive your plan is to inflation running higher or lower than expected.

### RMD Projections

IRS-mandated Required Minimum Distribution schedule using the full Uniform Lifetime Table (ages 72–120).

- SECURE / SECURE 2.0 start ages: 72 if born 1950 or earlier, 73 for 1951–1959, 75 for 1960 and later.
- A 401k/403b, a 457(b), and a Solo 401(k) each get their own RMD, computed and forced independently — the non-pooling employer-plan family, where real IRS rules never let one satisfy another.
- A Traditional IRA, a SEP-IRA, and a SIMPLE IRA instead pool into one combined RMD (the aggregating IRA family), satisfiable from any member.
- Shows annual RMD amounts and the resulting tax burden (the tab's tax is an estimate at the year's average rate; the projection settles each year on its full income) so you can plan Roth conversions before RMDs begin. The estimated tax is each year's RMD at that row's blended federal and state retirement rate (`ProjectionRow.retTaxRate`), with no payroll tax; hover a tax cell for its rate.
- Use alongside [Roth Ladder](#roth-ladder) to size the conversion window and [Withdrawal Sequencing](#withdrawal-sequencing) to see how RMDs interact with the broader draw sequence.

### Survivor Planning

Models single-partner portfolio sustainability after the death of one spouse.

- Accounts for reduced spending (configurable as a percentage of couple spend), survivor Social Security (the larger of the survivor's own benefit and the widow(er) benefit, each from its own start age; the widow(er) benefit is reduced for starting before the survivor's Full Retirement Age, as low as 71.5% at 60, with the start age chosen between 60 (or the age widowed) and FRA to pay the most to life expectancy; it is capped at the greater of the deceased's reduced benefit or 82.5% of their PIA when the deceased claimed early, and based on the deceased's PIA when they died before claiming), each partner's own pension continuing plus the deceased partner's pensions at their survivor-continuation share, and any life insurance proceeds flowing into the taxable account.
- The survivor files as a **single filer from the first year**: each year's draw is grossed up for federal and state income tax (single brackets and standard deduction, the 65+ additional and senior deductions, Social Security taxed at the single-filer thresholds) and for IRMAA at the single-filer tiers. Only the pre-tax share of the portfolio on the couple's retirement-year row is treated as ordinary income; the Roth, taxable and cash share is untaxed, and gains on taxable-account sales are not modeled. IRMAA is priced from the same year's income, without Medicare's two-year lookback.
- Each scenario shows the survivor's tax and the **extra cost versus filing jointly** (income tax plus IRMAA on the same income taxed with joint brackets and tiers), the widow(er)'s penalty. The year of death itself (still joint) and a qualifying-surviving-spouse window for a survivor with a dependent child are not modeled.
- The survivor's healthcare (the pre-65 cost, then the Medicare cost) grows each year at your healthcare inflation rate, as in the main projection.
- Runs to the end of the projection and shows the survivor's portfolio at age 90, or at their actual age in the plan's last year when it ends sooner.
- **Age at death.** Each partner's card has its own, from today to the last year both are alive. It starts at the year the household retires, and clearing it goes back there. It changes this tab only, not your plan. Before retirement the survivor's own pay and saving count until the household's retirement year, as in the main projection.
- **Life insurance** is added in today's dollars: a policy pays a fixed sum, so inflation is taken off it until the death. It counts only when the death falls inside the cover; otherwise the card says at what age it ended.
- The main projection models the first death at each partner's life expectancy, with the same survivor rules and any life insurance still in force, so the plan success rate and the "Both alive" line here end where the first partner is assumed to pass.
- Life insurance death benefits and the age cover ends are entered in [Inputs](#inputs) → Life events, pension survivor-continuation percentages in Inputs → Income → Pensions, and the survivor spending percentage in Inputs → Strategies → Survivor planning.
- See [Social Security Optimizer](#social-security-optimizer) to understand how claiming age choices affect the survivor benefit.

### Net Worth

Stacked bar chart, every second year, of Pre-tax (401k + Traditional IRA + 457(b) + Solo 401(k) + SEP-IRA + SIMPLE IRA), Roth and Taxable balances over the full projection window, plus one household HSA series, Cash, Inherited IRAs and Home Equity when you have them. Vehicle loans and other debts plot below zero, so each bar adds up to that year's net worth. The table below the chart has a column for each part you have and ends in the same net worth, with the change from the year before. A simple way to see total household net worth trajectory and how the composition shifts from accumulation through retirement. For the year-by-year detail behind the chart, see [Projection](#projection). A note under the table states the draw order your plan uses and who pays housing costs before and after retirement, with a link to change the order.

**Check-ins · plan vs. actual** (a card below the chart) compares your real balances with the plan.

- **Start tracking** freezes today's projection, and its Monte Carlo range when there is one, as a baseline, and saves a first check-in filled from your plan's balances. If those are from an earlier year, it asks for today's first. Later edits to the plan never move that baseline. **New baseline…** asks for today's balances and freezes the plan as it is now; earlier baselines stay in the card's list.
- **New check-in** records each account's balance as your statements show it, including accounts your plan has only just started paying into, with optional spending last year, inflation since the baseline and a note. **Also update my plan** (ticked to begin with) writes the balances, and any change to pay, spending, unrealized gain, debts and a home you own now, into the plan as one step with one Undo. Amounts are converted to the baseline year's dollars with the plan's inflation unless you give the actual figure.
- Each check-in shows the balance projected for that date, how far ahead or behind you are, and in retirement years where you fall in the baseline's 10th–90th percentile range (a chart plots the check-ins over the band). **Update my plan from this check-in** appears when the plan doesn't hold the latest balances yet.
- **Your plan, then and now** compares the plan success rate, the age you can retire at and the portfolio at retirement right after earlier check-ins with today's. It always uses Assumed returns, and restates earlier portfolios in this year's dollars. Each check-in keeps the app version that worked its results out, and a note says when that was another one, since a later version can give the same plan different figures.
- The total covers the same accounts as the projection's portfolio (every retirement, taxable, HSA and cash account); home equity, inherited IRAs, deferred compensation and debts are outside both. Delete check-ins one at a time or with **Delete all check-ins…**.

### Early Withdrawal Penalties

72(t) SEPP (Substantially Equal Periodic Payments) planner for pre-59½ penalty-free withdrawals.

- The calculator starts at the age the account owner retires, or at the start age already set. Someone already retired, or retiring past 59½, starts at their current age. Past 59½ it is replaced by a note, since no penalty applies.
- Shows all three IRS-approved methods (Fixed Amortization, Annuitization, RMD Method) side-by-side with the annual payment and total over the SEPP window.
- **Apply Fixed Amortization to plan** puts that payment, its start age and the account balance in the plan and turns the SEPP on, for the person the calculator is for.
- Compares SEPP against paying the 10% early withdrawal penalty or using a [Roth conversion ladder](#roth-ladder). The comparison appears once a SEPP amount is set, and is hidden once everyone is past 59½; with one partner still under it, the heading names them.
- Displays the full pre-59½ withdrawal schedule from the projection, highlighting SEPP-covered years and the estimated penalty saved.
- SEPP inputs (whose account, with a partner on the plan; source account — 401k/403b or Traditional IRA, start age, annual amount, account balance, AFR) are configured in [Inputs](#inputs) → Strategies → 72(t) SEPP.

### Glossary

Tab-by-tab reference with definitions and formulas for every metric shown in the app. Useful when a number on the [Dashboard](#dashboard) or [Projection](#projection) tab isn't immediately clear.

- Every entry opens with a one- or two-sentence plain-English summary, shown under the entry's name and again as the subtitle in the entry list. The longer description follows in the **In Detail** card.
- Each entry ends with a **The math** card with up to four tabs: **With your numbers** (the same step-by-step breakdown the [trace drawer](#tracing-a-number) shows, built from your own plan, with chips to switch between the entry's numbers), **Formulas**, **Rules** and **Limits**. A tab appears only when the entry has content for it, and an entry with only one kind of content shows no tab strip. An entry with no math shows no card.
- Formulas show the equation, a short legend defining each symbol, and a note for the reason behind it. Longer edge cases sit under Rules, and known simplifications and out-of-scope cases under Limits.
- Numbers that come from the simulation (Plan success rate, Years until you can retire) are not recomputed in the Glossary; the tab points to the screen where you can click the number.
- A number that is blank on your plan (for example the ACA subsidy before a benchmark premium is set) shows a short message instead of a column of dashes.
- Search looks through the summary, the detailed text, every formula, legend, note, rule and limit; a hit in the math shows as "matched in Math".
- Use the arrow keys, Home and End to move between the card's tabs.
- The success-rate and earliest-age traces run on the top-bar **Returns** setting and say which model they used.
  - With Show both the panel header shows both figures as two tabs (assumed in amber, historical in rose). Pick a tab to see that model's calculation.
  - Each row that differs on the other model is tagged "differs" and shows the other model's value. A row only the other model uses (volatility on historical returns, the 5-year return history on assumed) still appears, marked "not used".
  - The check against the number on screen applies to the assumed tab.
  - Sequence Risk (each success rate) and Bull / Bear (the base and each scenario's plan success rate) open the same panel. The scenario's balance shock is named under the title, and the panel uses the screen's own simulation size so its figure matches.
  - Variable Spending's **Rigid plan survives**, **With guardrails** (or **With** the selected rule) and **Flexibility is worth** open it too. The guardrail trace lists the two guardrail lines (the initial withdrawal rate times your floor and ceiling multiples), the 10% step, what flexes and the median number of cut years. Amortization's lists the return it assumes and the bequest target; Vanguard dynamic's the target withdrawal rate and the two caps. The gain shows the flexible and rigid rates side by side.
  - On the What-If tornado, clicking a bar's value opens the swing for that input: your plan today, the run with the input lowered, the run with it raised, and the gap between them. It shows the chart's own results (nothing is re-run), with the Assumed and Historical tabs when the chart shows both.

## Tracing a number

Click a traceable number to open a **Why this number** drawer over the right side of the screen, with the page behind it dimmed; nothing behind it moves. The drawer is 380 to 560 px wide (about 42% of the window) and fills the window below 640 px. The trigger is the number itself: a faint dotted underline marks it at rest and darkens on hover or keyboard focus.

Traceable numbers: CoastFIRE number, FIRE target, portfolio today, funded today, progress to the CoastFIRE number, portfolio at retirement, real return (accumulation and retirement) and effective withdrawal rate, on the Dashboard, CoastFIRE tab and FIRE Summary.

Also traceable: the Dashboard's top row, Net Worth tab and Cash Flow tab trace net worth and the retirement savings rate, and the Dashboard's Plan success rate and Years until you can retire show what the simulation and the earliest-age search measured (they have no Edit links or live strip); FIRE Summary also traces the target after Social Security, the part needed once Social Security and Medicare have started, and funded at retirement.

The [results line](#results-line) traces its figures too. Once person 1 has retired those include the portfolio draw this year and the portfolio at the end of the plan, the first and last rows of the projection.

The same numbers are traceable wherever they repeat (the Dashboard's retirement card and its Lean, Barista, Chubby, Fat, Flamingo and Conservative cards, the Projection tab and Bull/Bear), and the amounts still needed or above a target are traceable too: against the CoastFIRE number and the FIRE target before Social Security, today and at retirement. The CoastFIRE tab traces the retirement-year target before Social Security. FIRE Summary's Can retire at opens the same trace as the Dashboard's Years until you can retire.

The Dashboard and FIRE Summary also trace the yearly draw after Social Security (the projection's own figure for the year everyone has claimed), the yearly need before Social Security, the portfolio at age 90, the emergency fund in months, and each person's pre-tax, Roth and taxable balances today.

The Withdrawal Sequencing tab traces its yearly need after Social Security (spending plus Medicare, less the Social Security benefits at the share still paid when a benefit cut is set, which differs from the Dashboard's projection-based figure) and its yearly need before Social Security with the first IRMAA surcharge, and the Survivor Planning tab traces the survivor's annual spend and its portfolio at retirement.

The Real Estate tab traces the monthly P&I (the loan payment formula, plus any extra principal), the monthly mortgage payment (with property tax, insurance and PMI), the monthly cost to hold (with maintenance), the annual carry cost, the total interest paid and the home equity at retirement (the home's grown value less the loan still owed, with the house kept). For a home owned now the payment is the one entered, and the interest is what is left to pay.

The Roth Ladder tab traces the annual conversion (the amount you set, or the average over converting years in fill-to-target mode), the total tax cost and the effective tax rate. The per-year conversion and tax figures are the projection's own, so they end the math.

The ACA & Healthcare tab traces its estimated MAGI (the first marketplace year's income, broken into wages, Roth conversions, bridge income, Social Security and other, or the income you entered), the poverty level, MAGI as a share of it, the required contribution (with the table's band and its indexing since today), the maximum out-of-pocket, the benchmark premium (scaled to who is enrolled and grown with premiums), the estimated subsidy, the net premium and the total healthcare bridge.

The Survivor Planning tab also traces the survivor Social Security benefit (the greater of the survivor's own benefit and the widow(er) benefit, reduced for the age the widow(er) benefit starts, from the deceased's PIA when they died before claiming and capped by the widow(er) limit when they claimed early) and the year-1 survivor draw (survivor spending plus healthcare grown to that year, IRMAA and single-filer income tax, less their Social Security and pensions; the tax and IRMAA are opaque leaves).

The Social Security Optimizer tab traces each partner's estimated PIA (the benefit you entered, undone by the early-claiming or delayed-credit factor for the age you entered it at) and the annual benefit at the optimal claiming age (the PIA times the factor at the age with the highest lifetime total, which is a search result). The table's other claiming ages and the spousal top-up are not traceable.

| Part | What it shows |
|------|---------------|
| Header | The number and its value. A warning appears only if the drawer's figure differs from the number on screen, with **Refresh** when your inputs have changed since it opened |
| How it is calculated | One line of arithmetic with your numbers, then the number as a tree of its terms. The first two layers are always open; a deeper group starts closed behind a **Show breakdown (N)** link on its row. Each row is badged Your input, Derived, Legal (with its citation and a source link) or Projection (rows that are simply calculated have no badge), with an **Edit →** link for every input |
| Live strip | After **Edit →**, a strip under the top bar shows the number live and its change since the trace opened, on every tab, until closed |

The drawer is a dialog: Escape, the ✕ and a click on the dimmed page close it, Tab stays inside it, and focus returns to the number you clicked. Opening another dialog (Scenarios, Compare, the Setup Wizard, the Plan Summary) closes it. For the portfolio at retirement and the withdrawal rate the math stops at the projection's own figures, because the projection builds them year by year. See [Calculations → Value tracing](calculations.md#value-tracing-calctrace).


---

## Results line

A line under the Inputs tab's top bar, with the same figures in the header of the [Tab inputs](#tab-inputs) panel. It shows how the plan turns out while you change it.

| Your plan | The three figures |
|---|---|
| Person 1 is still working | Plan success rate, the age you can retire at, portfolio at retirement |
| Person 1 has retired | Plan success rate, portfolio draw this year, portfolio at the end of the plan |

- Beside each is what it was before your last change ("was 89%"), or "no change" when it reads the same. That is the change **Undo** takes back next. After an undo, the comparison moves to the change before it. With nothing left to undo there is none.
- The dollar figures follow a change at once. The success rate and the age show "…" and "updating" until the simulation for the new plan is done, which starts once you pause.
- The figures are the Dashboard's own, on the returns you picked in the top bar. With **Returns: Both** the rate and the age show both values, named assumed and historical.
- Clicking a figure [traces it](#tracing-a-number).
- The line is hidden until the plan has a birth year, a retirement age and yearly spending.

## Tab inputs

Twenty-two tabs have a round **Tab inputs** button in the bottom-right corner of the window, with a count of the inputs that tab runs on. The Inputs, Projection, Timeline, Compare and Glossary tabs have none. The button opens a panel 400 pixels wide beside the tab. The tab narrows to make room and stays in use. In a window under 1,240 pixels wide the panel lies over the tab's right-hand side instead.

| Part | What it shows |
|------|---------------|
| Header | "Inputs for this tab", the tab's name and the same three figures as the [results line](#results-line) on Inputs |
| Needs attention | Only when a warning belongs to one of these inputs: the warning text and a button that opens where to fix it |
| Inputs | Each input's name and value, with units. A number, a name or a switch is changed right there, with the same limits and messages as on the Inputs tab. With a partner the rows are grouped Shared, then one group per person, with the name left off the rows under their own heading. Lists such as one-time life expenses show as a count and one line per entry, each with an **Edit →** link to that entry |

- The values are always the plan as it stands now, so there is nothing to refresh.
- Roth conversions, life insurance, a career break, a home and a SEPP each have their switch in the panel. The fields a switch controls show only while it is on, as on the Inputs tab. On Early Withdrawal the 72(t) start age and amount follow the SEPP switch, and the AFR always shows, because the calculator there uses it with the SEPP off.
- When the plan has spending phases, the retirement spend row says that a phase replaces it at the ages it covers. A **Spending phases** row under it gives their number and an **Edit →** link.
- **Edit →** closes the panel and opens the field; an age opens the birth year it is worked out from. A value the app computes for you, such as the effective tax rate, has no field and no Edit link.
- The panel follows you to another tab, and closes on one that lists no inputs. The Setup Wizard and the quick tour close it too.
- The ✕ closes it, and so does Escape unless you are using a control on the tab. Focus returns to the button. In a field, the first Escape drops what you were typing.
- A trace opens over the panel, and closing it brings you back to the panel.
- Messages such as "Exported ✓" appear at the bottom centre of the window, level with the button.

## Moving between tabs

- A tab opens at the top the first time, and where you left it after that. Loading, importing or resetting a plan clears those positions.
- Inputs reopens on the group, sections and extra fields you had open. The group is also remembered after a restart.
- Views you pick stay for the session: the Cash Flow chart, the tornado's measure, the 72(t) calculator's age and the Survivor Planning ages at death (both for that plan only), the heirs' tax rate and Compare's row filter.
- A link to one input opens its section, puts the cursor in the field and outlines it: warning buttons, **Edit →** in the trace and Tab inputs panels, tornado labels and the command palette. A field your plan isn't showing (its switch is off) opens its card instead.

## Command palette

Press **Search** at the top of any tab, **Search the inputs** on the Inputs tab, or ⌘K (Ctrl+K on Windows) to open a search box over every tab, Inputs field, Glossary entry and action. Typing ranks matches as you go (disabled tabs never appear); arrow keys move, Enter goes there and Escape closes it.

- Everyday words find a field or an action too: "retirement age", "stock", "children", "college", "pdf". Matches on scattered letters show only when nothing better matches.
- A tab opens it; a Glossary entry opens that entry.
- An Inputs field opens its group and section, puts the cursor in the field and briefly outlines it. An ACA field does the same on the ACA tab.
- An action runs at once: undo or redo, save or open a scenario, compare, start a check-in, print the plan summary, export, import, run the Setup Wizard, or switch the theme.

## Accessibility

Corollary is checked against WCAG 2.1 AA with the axe-core rules on every tab and dialog, in both themes (see [Browser harness](development.md#testing)).

- **Keyboard.** Every control is reachable with Tab. **Skip to content** is the first stop and jumps past the sidebar. Choosing a tab moves focus to its content, and the page's title is its heading. Wide or tall tables take focus so the arrow keys scroll them. In the Inputs group list, Up, Down, Home and End move between groups. Escape closes the Settings and Returns menus.
- **Field tips.** The ⓘ beside a field is for the mouse and is not a Tab stop. In a field, F1 or Option+Down (Alt+Down on Windows) shows its tip, and Escape hides it without cancelling the edit. In a drop-down list use F1. A screen reader reads the tip as the field's description. An ⓘ with no field, such as one in a card title, is still a Tab stop.
- **Dialogs.** Setup, Scenarios, Compare, Plan summary, the tour, the guided ACA and Social Security setups, the trace drawer and the top bar's confirmations take focus when they open, keep Tab inside, and hand focus back to whatever opened them. Each has its title and a Close button at the top, and the step-by-step ones keep Back at the left of the footer. Anything that deletes or clears is red and names what it does. Escape closes them, unless a value is being typed: then it cancels that edit first.
- **Headings.** The page title and every card title are headings, so a screen reader can list them and jump between cards.
- **Screen readers.** Sidebar groups, scroll areas and the What-If tornado's rows are named. Each tornado row reads its whole result ("Inflation: 2% gives 93.9%; 4% gives 69.3%") and its values stay clickable. Charts carry a description of what they plot.
- **Chart data.** **Show data** under a chart opens its numbers as a table (one row per age, year or category, one column per line or bar, worded as the chart's tooltip words them), and it follows the chart as you change inputs. The Dashboard's gauges and allocation ring don't have one, since their numbers are printed beside them; the Cash Flow Sankey and the check-in chart have the same numbers in the rows and list next to them.
- **Contrast.** Text in both themes meets 4.5:1 against what it sits on, including status colours on their tinted backgrounds. `src/tokens.contrast.test.ts` checks every text colour against every surface in both themes, the person, account and milestone colours against the cards they are drawn on, and the focus ring at 3:1.
- **Zoom.** ⌘ and + / − (Ctrl on Windows) zoom the window, as does pinch or Ctrl+scroll; ⌘0 or Ctrl+0 resets it.
- **Reduced motion.** With the system's reduce-motion setting on, transitions, slide-ins and chart animations are off.

## Plan summary (PDF)

**Settings ▾ → Plan summary (PDF)** opens a preview of a US Letter report; **Print / Save as PDF** hands it to the system print dialog (choose "Save as PDF" there). It replaces the old per-tab print, so one document covers the whole plan:

1. **Plan at a glance** — the age you can retire at vs planned ("Retired (since N)" once person 1 has retired), portfolio at retirement, the share funded today and at retirement before Social Security, plan success rate with what it assumes, net worth, savings rate, a strip of key assumptions (returns, inflation, withdrawal rate, life expectancy, Monte Carlo mode, tax-figure year), the same "Needs attention" warnings as the [Dashboard](#dashboard), and a portfolio-vs-FIRE-target chart.
2. **Targets and income** — the FIRE target today and at retirement before Social Security, what it comes to after Social Security and its parts, the CoastFIRE number, the retirement income breakdown and the Monte Carlo percentile range (its axis follows the 75th percentile, with a note when the 90th runs off the top).
3. **Projection** — first a spending-and-income-by-phase table (yearly averages of spend plus healthcare, Social Security plus pensions and yearly draw for each retirement phase), then every fifth year until retirement, then every year to the end of the plan, with portfolio, target and funded share (both before Social Security), yearly draw and Social Security plus pensions.
4. **Assumptions and inputs** — every field on the Inputs tab, grouped the same way. Advanced rows you haven't used, and Advanced sections left at their defaults, are omitted; the IRS limits always print, as a compact list. A field where 0 means "none", "auto" or "skip" prints that word.

The plan success rate always uses assumed returns and says so, whatever the top-bar **Returns** setting is. The report is computed from your current inputs each time it opens (it runs its own Monte Carlo and earliest-age search, so the Print button waits a few seconds), uses vector charts and its own light palette so it prints the same in either theme (green, amber and red figures also carry a ✓, ▲ or ✕ for black-and-white printing), uses the scenario's name as its title (and as the saved PDF's filename) when one is loaded, and repeats a footer on every printed page. The code is in `src/report/`; `buildPlanReport.test.ts` fails if an Inputs field has no way to print.

---

## Retirement target variants

The app calculates several FIRE target levels simultaneously.

- **Your target** counts Social Security and is one figure per household: every "funded" share on every tab is measured against it.
- The levels on [FIRE Summary](#fire-summary) ("If you spent more or less") are worked out the same way, with the spending or the withdrawal rate changed.
- **The target before Social Security** is used where the target is followed year by year: the growth charts, the Projection table, the Inflation tab and the CoastFIRE number. Those screens name it.

Every level carries **full** healthcare.

- The lifestyle multiplier scales spend only; healthcare is not discretionary and is never scaled down.
- The last column for Lean, Barista, Chubby and Fat is the age you can retire at (85% success) on that spending. For Flamingo and Conservative it is the age the projected portfolio first covers the target ("Reached at 53"), or "Not reached".

| Target | Formula |
|---------|---------------|
| Once Social Security and Medicare have started | (Spend + Medicare − Social Security + the tax on it) ÷ withdrawal rate, with Social Security at the share still paid when a benefit cut is set |
| After Social Security | The line above, plus the present value of the extra yearly draw before Social Security and Medicare start, allowing for each partner's own retirement age. It is valued on the day Person 1 retires, or today once they have. Years already behind a retired person add nothing |
| Before Social Security (your FIRE target) | (Spend + that year's healthcare) ÷ withdrawal rate, with healthcare at the Medicare cost from 65 and grown by the healthcare inflation excess |
| Lean | Your target at 60% of planned spend |
| Barista | Your target at planned spend − part-time income |
| Chubby | Your target at 1.5× planned spend |
| Fat | Your target at 2× planned spend |
| Conservative | Your target at min(withdrawal rate, 3%) |
| Flamingo | 50% of your target — a halfway marker; the card measures when the portfolio reaches it and does not model coasting from there |

---

## Not yet modelled

The engine does not model the following. They are candidates for later work; until then, leave them out or approximate them with the inputs that exist.

- Dependents and the child tax credit
- Itemized deductions (mortgage interest, SALT, charitable) — the standard deduction is always used
- The federal alternative minimum tax (AMT, IRC §55). It mostly reaches large one-year capital gains: they count toward AMT income and can phase the AMT exemption out entirely (50 cents per dollar from 2026), and AMT income gets no standard or senior deduction, so the 26%/28% AMT rate on ordinary income can exceed the regular tax. The tax-oracle check found gaps from about $400 to $28,000 a year at $600,000+ of AGI with $250,000+ of gains
- Rental income (Schedule E)
- Student-loan interest deduction
- 529 / education savings
- The §199A deduction for a business with W-2 employees or qualified property, or for income from a partnership, S corporation, REIT or PTP: the plan assumes a sole proprietor with neither and, above the threshold, a specified service trade (the conservative case), so a non-service business in the phase-in range gets a smaller deduction than the law allows
- Self-employed health insurance (§162(l)), which would lower both income tax and qualified business income
- The other §72(t) penalty exceptions (medical expenses over the §213 floor, a QDRO, unemployed health insurance, disability, the SECURE 2.0 emergency and domestic-abuse distributions); only SEPP, the first-home, higher-education, medical and unemployed-insurance IRA amounts and the Rule of 55 toggle are modelled
- Medicaid community-engagement requirements for expansion adults under 65 (from 2027), and their effect on marketplace eligibility
- Payroll (cafeteria-plan) HSA contributions: your own HSA contribution lowers income tax but not Social Security and Medicare tax, which overstates the tax by up to 7.65% of the contribution if it goes in through payroll
- The SECURE 2.0 Roth-only catch-up for earners above the prior-year FICA wage threshold ($155,000 for 2027): catch-up contributions are modelled as pre-tax
- Higher SIMPLE limits for small employers ($19,100 deferral and $3,850 catch-up for 2027)
- State retirement-income exclusions beyond Arkansas, Delaware, Georgia, Illinois, Iowa, Michigan, Mississippi, New York, Pennsylvania and Wisconsin (Colorado and others), county and city income taxes (nearly everyone in Maryland and Indiana pays one), and the Colorado graduated income tax that starts in 2027
- Unmarried partners filing separately as single — a plan with a partner files jointly
- Married filing separately and qualifying surviving spouse

---

## Calculation accuracy

The default figures below are bound to the code by the "documented constants" checks in
`src/calc/engine.domain.test.ts` — changing a default without updating this table (or vice
versa) fails the test suite.

### Contribution limits

| Area | Source | Notes |
|------|--------|-------|
| 401k limit | IRS Notice (annual) | Default $25,500; updated with each app release |
| 401k catch-up (age 50+) | IRS Notice (annual) | Default +$8,500; updated with each app release |
| 401k super catch-up (ages 60–63) | SECURE 2.0, IRC §414(v)(2)(E) | Default +$11,750; REPLACES (not stacked with) the age-50+ catch-up for that age band — a 62-year-old gets base+$11,750, not base+$8,500+$11,750; updated with each app release |
| IRA (Trad + Roth) limit | IRS Notice (annual) | Default $7,500 combined Traditional + Roth IRA limit (+ $1,100 catch-up age 50+), not Roth-only; updated with each app release |
| Roth income phase-out | IRS Notice (annual) | Default MFJ $250k–$260k, single $158k–$173k; updated with each app release |
| Traditional IRA deduction phase-out | IRS Pub. 590-A | A separate income band from Roth eligibility above, gated on workplace-plan coverage (set per-person on the Inputs tab, defaults to covered — the conservative direction). Covered means deductible room shrinks linearly across the band, $0 above it, using MFJ $133k–$153k / single $83k–$93k (2027, Notice 2026-66); not covered but the spouse is covered uses a separate, higher MFJ-only band ($250k–$260k); neither spouse covered is fully deductible at any income. All bands updated with each app release |
| HSA contribution limit | IRS Rev. Proc. 2026-24 (annual) | Default $4,500 self-only / $9,000 family (2027) + $1,000 age-55+ catch-up (flat, statutory — not inflation-indexed); self-only is never shared between spouses (each independently capped), family is one shared pool split however requested, plus each spouse's own non-transferable catch-up; all three updated with each app release |
| 457(b) contribution limit | IRC §457(e)(15) | Reuses the 401k base limit, age-50+ catch-up, and age-60–63 super catch-up directly (`irs401kLimit`/`irs401kCatchupLimit`/`irs401kSuperCatchupLimit`) — no separate 457(b) limit fields exist to go stale. The super catch-up replaces (not stacks with) the standard catch-up, same rule as the 401(k) itself. Stacks fully independently of a 401(k)/403(b) in the same year — not a shared elective-deferral limit |
| 457(b) final-three-years special catch-up | IRC §457(b)(3) | In the 3 years ending immediately before the plan's Normal Retirement Age (`p1NormalRetirementAge`, Inputs tab, default 65), in lieu of the standard age-50+ catch-up: `ceiling = min(2 × irs401kLimit, irs401kLimit + p1457bUnderutilizedRoom)`. `p1457bUnderutilizedRoom` (Inputs tab) defaults to $0, which leaves only the standard age-50+ and ages-60–63 catch-up (the plan takes the larger of the two) until a real figure is entered |
| Self-employment tax | IRC §1401, §1402; Schedule SE | 15.3% on 92.35% of Schedule C net profit: 12.4% Social Security up to the wage base less that person's W-2 Social Security wages, 2.9% Medicare uncapped. Nothing under $400 of net earnings (not indexed, so it shrinks in real dollars). Half of it is deducted above the line (§164(f)) |
| Additional Medicare tax on SE earnings | IRC §1401(b)(2); Form 8959 Part II | 0.9% on net earnings above $250,000 joint / $200,000 other, less wages; joint filers combine both people. Not indexed |
| §199A qualified business income deduction | IRC §199A; Rev. Proc. 2026-35 §3.28 | 20% of QBI (net profit less half of SE tax and self-employed plan contributions), capped at 20% of taxable income; above the $416,600 / $208,300 threshold (2027) phased out over $150,000 joint / $75,000 other as for a specified service trade with no employees or property (the conservative case: 20% × QBI × (1 − f)², nothing past the range); otherwise never below $415 once QBI reaches $1,030. Federal only |
| Solo 401(k) contribution | IRC §401(c)(2), Pub. 560 | Employee elective deferral (capped at the standard 401k limit, same `irs401kLimit`/catch-up figures) + employer profit-sharing at the share you enter of compensation (net profit less the deductible half of SE tax), 0–20%, default 20% — combined total clamped by `irs415cLimit` plus catch-up headroom and by 100% of earnings (the profit-sharing piece is at most (earnings − deferral) ÷ 2). Computed on `p1NetSEEarnings`, never on salary |
| SEP-IRA contribution | IRC §401(c)(2), Pub. 560 | Employer-only: the share you enter, 0–20% (default 20%), of compensation (net profit less half of SE tax), limited to the §401(a)(17) annual compensation limit (`irs401aSeventeenLimit`, default $375,000) at the 25% plan rate ($93,750), then capped by `irs415cLimit` — no separate SEP-only dollar-cap field |
| SIMPLE IRA contribution limit | IRS Notice (annual) | Default $17,500 base (`irsSimpleLimit`) + $4,000 standard age-50+ catch-up (`irsSimpleCatchupLimit`) — REPLACED (not stacked) by a $5,250 ages-60–63 catch-up (`irsSimpleSuperCatchupLimit`) for that age band, same replace-not-stack rule the 401(k)'s own ages-60–63 catch-up follows. All three updated with each app release |
| SIMPLE IRA mandatory employer contribution | IRC §408(p) | A required plan feature, not optional — modeled as an overridable rate (`p1SimpleMatchRate`, default 3%) applied unconditionally to net earnings from self-employment (92.35% of `p1NetSEEarnings`, §408(p)(6)(A)(ii)), the same unconditional shape `p1Match` uses for a 401(k) |
| Mega Backdoor Roth | IRC §415(c) | Headroom = the lower of the 415(c) limit and pay (salary + bonus) − min(401k contribution, 401k deferral limit) − employer match. Catch-up exempt from 415(c). No conversion tax modeled (assumes prompt in-plan conversion). Deposits as Roth 401(k) pro-rata contribution-equivalent money, not Roth IRA ordered money — a real in-plan conversion, per IRS mechanics. The §415(c) limit is updated with each app release |

### Withdrawals, penalties and RMDs

| Area | Source | Notes |
|------|--------|-------|
| RMD divisors (ages 72–120) | IRS Publication 590-B, Uniform Lifetime Table | Full published table; no clamp — descends smoothly and bottoms out at 2.0 at age 120+ |
| RMD start ages | SECURE, SECURE 2.0 | 72 (born 1950 or earlier), 73 (born 1951–1959), 75 (born 1960+) |
| RMD "still working" exception | IRC §401(a)(9)(C) | Defers RMDs from a current employer's plan while still employed there — applies only to a 401(k)/457(b), modeled via `p1ret`/`p2ret` as a proxy for "still employed at the sponsor." No IRA equivalent exists at all: Traditional/SEP/SIMPLE IRA RMDs are forced starting at RMD age regardless of employment status. Solo 401(k) is also never eligible — a Solo 401(k) participant is always a 5%-or-greater plan-sponsor owner, which the exception explicitly excludes |
| Traditional IRA basis / pro-rata conversion | IRS Pub. 590-A, Form 8606 | One cumulative nondeductible-basis figure per person, not per-contribution lots. Applied pro-rata to every distribution (conversion, waterfall draw, SEPP, RMD): `taxFree = distributed × (basis ÷ balance)`, `taxable = distributed − taxFree` — only the taxable share feeds ordinary income, MAGI, and the 10% penalty base Conversions count SEP and SIMPLE IRA balances in the denominator, as Form 8606 aggregates every IRA; ordinary IRA withdrawals still use the Traditional IRA balance alone. |
| Traditional IRA RMD | IRS Pub. 590-B | Same Uniform Lifetime Table/start ages as a 401k, computed and forced independently — a 401k's own RMD is never satisfiable from an IRA or vice versa. Forced regardless of employment status — no "still working" exception exists for IRAs (see the row above) |
| Traditional IRA early-withdrawal penalty | IRC §72(t), Pub. 590-B | Same 10% rate and pre-59½ age test as a 401k, minus IRA-specific exceptions (first-time homebuyer up to $10,000 lifetime, higher education, unreimbursed medical over 7.5% AGI, health insurance while unemployed 12+ weeks); a 72(t) SEPP series can be designated against either account, but not both at once |
| HSA withdrawal split | IRS Pub. 969 | A threshold, not a pro-rata fraction: the first `p1HSAQualifiedMedicalSpend`/`p2HSAQualifiedMedicalSpend` dollars distributed in a year (per-person input, Inputs tab, default $0) are 100% medical; everything beyond is 100% non-medical |
| HSA medical withdrawal | IRS Pub. 969 | Always tax- and penalty-free, at any age |
| HSA non-medical withdrawal | IRS Pub. 969 | Ordinary income always; before age 65 (Medicare eligibility, not the standard 59½) a 20% penalty also applies — double the standard 10% used elsewhere; no penalty at/after 65 |
| HSA RMDs | N/A | HSAs are never subject to RMDs, at any age |
| Roth IRA qualified-distribution test | IRS Pub. 590-B | Account-level, not per-conversion: owner ≥ 59½ AND the account itself open ≥ 5 years (`p1RothFirstContributionYear`, Inputs tab, defaults to the current year — "not yet satisfied" until set). Once true, a withdrawal is $0 tax / $0 penalty regardless of ordering |
| Roth IRA non-qualified ordering | IRS Pub. 590-B | Contribution basis first (always tax/penalty-free) → conversions oldest-year-first, each with its own independent 5-year clock (a `taxable: 0` backdoor-Roth conversion never penalized regardless of clock; a `taxable: 1` conversion penalized 10% only if its own clock hasn't run) → earnings (ordinary income always; 10% penalty only if under 59½) |
| Roth 401(k) withdrawal split | IRS Pub. 590-B (in-plan Roth) | Pro-rata on every distribution — no contributions-first ordering, no FIFO: `contribShare = distributed × (contribBasis ÷ balance)`, taxed/penalized the same earnings rule as Roth IRA earnings above. Funded mainly by Mega Backdoor Roth; a user-entered starting balance is treated as 100% earnings, since the app has no contribution history for it |
| Roth early-withdrawal-penalty age exception | IRC §72(t)(2)(A)(i), Pub. 590-B | The 10% penalty exception for age ≥ 59½ is separate from the qualified-distribution test: a 60-year-old whose account hasn't met its 5-year clock still owes ordinary income tax on non-qualified earnings, but no penalty |
| 457(b) early-withdrawal penalty | N/A | No 10% penalty at any age — a governmental 457(b)'s single defining FIRE-relevant trait. Ordinary income tax still applies. Drawn ahead of a 401(k)/Traditional IRA in the retirement waterfall to take advantage of this |
| 457(b) RMD | IRS Pub. 590-B | Same Uniform Lifetime Table/start ages as a 401k, computed and forced independently — shares the non-pooling employer-plan family with a 401(k), so neither's RMD is satisfiable from the other |
| SIMPLE IRA early-withdrawal penalty | IRC §72(t)(6) | 25% within the account's first two years of participation (from `p1SimpleFirstContribYear`, Inputs tab), the standard 10% after — layered on the same age-59½ exemption every other pre-tax kind uses |
| Solo 401(k)/SEP-IRA/SIMPLE IRA RMD | IRS Pub. 590-B | Same Uniform Lifetime Table/start ages as a 401k/Traditional IRA. Solo 401(k) joins the non-pooling employer-plan family (independent of a 401(k)/457(b)); SEP-IRA and SIMPLE IRA join the pooling IRA family (one combined divisor with Traditional IRA, satisfiable from any member). All three are forced regardless of employment status — the "still working" exception never applies to any of them (see the row above) |
| SEPP Fixed Amortization / Annuitization | IRS Rev. Rul. 2002-62 | Standard level-payment annuity PMT formula (`calcSEPPAmortization`, `src/calc/sepp.ts`) against IRS Single Life Expectancy. Fixed in nominal dollars for the life of the series — this build correctly decays the payment in real terms year over year to reflect that (see the Projection entry above), never re-inflating it |
| SEPP interest-rate cap | Notice 2022-6 | The greater of 5% or 120% of the federal mid-term rate for either of the two months before distributions begin — not a flat 120%-of-midterm figure (that was the pre-2022 rule). The mid-term rate changes monthly and isn't tracked as an app constant, so this isn't enforced as a hard cap; the SEPP input check flags a rate above the always-safe 5% floor (`SEPP_AFR_SAFE_HARBOR`) so the user verifies it against the published AFR table |
| SEPP RMD Method | IRS Rev. Rul. 2002-62 | Balance ÷ IRS Single Life Expectancy (`calcSEPPRMD`, `src/calc/sepp.ts`); recalculates annually — the only one of the three approved methods that does, since the other two fix the payment for the life of the series |
| SEPP window rule | IRC § 72(t) | Must continue ≥5 years AND until age 59½ — whichever is longer |
| Inherited IRA | IRC §401(a)(9) | Unlimited entries per partner: label, current balance, decedent's death year, source type (traditional/Roth), rule (10-year/stretch), and — for the 10-year rule — whether the decedent had already begun their own RMDs. Each entry tracks its own compounding balance and bypasses the withdrawal waterfall entirely — no early-withdrawal penalty at any age. 10-year rule: full remaining balance distributed in year 10 (satisfies, not adds to, that year's RMD); years 1-9 get an annual single-life-expectancy RMD if the decedent had begun RMDs and the account is traditional, else $0 (an inherited Roth never owes annual RMDs under the 10-year rule, Reg. §1.408A-6 A-14). Stretch: an ordinary single-life-expectancy RMD every year, indefinitely, no forced final-year emptying. Traditional distributions feed ordinary income, ACA MAGI, IRMAA MAGI, SS provisional income, and NIIT MAGI; Roth distributions feed none of the five but still deplete the balance on the same forced schedule |
| Non-qualified deferred comp (NQDC) | IRC §409A | Unlimited entries per partner: label, deferred amount, fixed payout year (set once, at election time — no early access). Pays out in full, as ordinary income, in exactly its own payout year and $0 in every other year; the amount is a fixed sum, so inflation is taken off it until then; bypasses the withdrawal waterfall entirely — no balance, no RMD, no early-withdrawal penalty, no contribution limit. Feeds ordinary income, ACA MAGI, IRMAA MAGI, SS provisional income, and NIIT MAGI in its payout year |

### Federal and state tax

| Area | Source | Notes |
|------|--------|-------|
| Standard deduction | IRS (annual) | Default MFJ $33,200, head of household $24,925, single $16,600; updated with each app release |
| Head of household brackets and LTCG breakpoints | IRS Rev. Proc. 2026-35 (Table 2, §3.03) | Ordinary bracket tops $18,250 / $69,650 / $109,100 / $208,300 / $264,550 / $661,350; 0% and 15% capital gains breakpoints $68,350 / $598,400; everything else (Social Security taxation, NIIT, additional Medicare tax, IRMAA, IRA phase-outs, §121 exclusion, 65+ deductions) reads the single figures, and state tax uses the single schedule; updated with each app release |
| Senior deduction (65+) | IRC §151(d)(5)(C), P.L. 119-21 | $6,000 per person 65+ for 2025–2028 only (not indexed), reduced by 6% of MAGI over $75,000 ($150,000 joint) and gone at $175,000 single / $250,000 joint; federal tax only, no effect on ACA, IRMAA or Social Security taxation |
| Additional standard deduction (65+) | IRS (annual), §63(f) | Default $1,700 per spouse 65+ on a joint return, $2,100 for a single or head-of-household filer; added to the standard deduction from the year each person turns 65, for federal tax only (state tax keeps the plain deduction); blindness not modeled; updated with each app release |
| SS wage base | SSA (annual) | Default $192,300; updated with each app release |
| SS earnings test limits | SSA (annual) | Default $25,560 before the full-retirement-age year and $67,920 in it; updated with each app release |
| Federal tax brackets | IRS Revenue Procedure (annual) | Defaults to current-year thresholds; all 6 bracket ceilings updated with each app release |
| SS taxability (federal income tax) | IRS Pub. 915 provisional-income test | Real 0%/50%/85% tiers in the main projection; flat 85% (a conservative simplification) in the FIRE-number steady-state estimator only — a separate concept from ACA MAGI's own 100%-of-SS rule below. The $25k/$32k/$34k/$44k provisional-income thresholds (IRC §86) are unindexed — fixed in nominal dollars since 1983/1993, never adjusted for inflation — so in this constant-real-dollar model they shrink in real terms every projection year (`unindexedThresholdFactor` in `tax.ts`/`projection.ts`), the opposite of how the (indexed, held-flat) tax brackets behave |
| LTCG tax | IRS | Real progressive 0%/15%/20% brackets, stacked on top of that year's ordinary income and capped at the regular tax on the gain (§1(h)(1)); breakpoints updated with each app release alongside the ordinary federal brackets |
| Taxable-account yield | IRC §1(h)(11), §61, §1411 | Qualified dividends taxed at long-term gains rates stacked above ordinary income, interest and non-qualified dividends at ordinary rates, both by the state and in NIIT; both count in provisional income, IRMAA and ACA MAGI. A share of the year-start taxable balance, inside the return, reinvested into basis. Off (0%) by default |
| 0% gain harvesting | IRC §1(h)(1)(B), §1012 | Realised gain up to the top of the 0% band (taxable income with every long-term gain stacked above ordinary income), sized on the settled year after conversions; under the ACA 400% FPL cliff in marketplace years and, in a fill-to-target conversion year, under the fill target. Only in fully retired years with no bridge income. No wash-sale rule applies to gains |
| Taxable-account cost basis | IRC §1001, §1012 | The taxable gain % describes today's balance; after that the projection tracks basis. Growth adds gain (the nominal basis shrinks by inflation in real dollars), deposits such as home-sale proceeds, windfalls and reinvested RMDs add basis only, and each sale, including one that pays a conversion's tax or a down payment, realises the household's gain share at that time. Half of the pooled gain is stepped up to market value at the first death (IRC §1014, §2040(b)); no loss deduction |
| State tax limits | State revenue departments | Head-of-household filers use the state's single schedule. Credit-form exemptions (AR, CA, DE, NE, OR, UT) are converted to a deduction at the lowest rate, which understates California tax by roughly $900 to $2,900 at middle and high incomes. Retirement-income exclusions other than DE, IL, NY and PA (GA and CO pension and age-based subtractions, for example), Pennsylvania tax forgiveness and New York's recapture are not modelled, and Pennsylvania's tax on 401(k) deferrals is not reflected in the working-year state share. The California row holds 2025 figures until the next state-table refresh |
| Income tax on everything but pay | IRC §1, §1(h), state schedules | Each year is taxed as one return, less the tax that already came out of pay: federal ordinary tax on the year's actual income, capital gains and dividends stacked on it, and state tax. Withdrawals that pay the taxes, penalties and premiums are themselves income, so the year is redrawn and repriced until everything agrees to the cent. With someone still working, other income is taxed at the rates above the salary. Required distributions pay spending before any shares are sold; what is left is reinvested |
| NIIT (IRC §1411) | IRS | 3.8% on the lesser of net investment income or MAGI over $200k single / $250k MFJ — this threshold has no statutory inflation-indexing mechanism (fixed since the ACA's 2013 effective date), so it shrinks in real terms over the projection the same way the SS provisional-income thresholds above do |
| Additional Medicare tax | IRC §3101(b)(2) | 0.9% on wages above $250,000 combined (MFJ) or $200,000 (single) |
| Paying for a year | Household cash flow | Once anyone has retired, the portfolio pays what income does not cover, every loan included, and income left over (a partner's pay, bridge income, a pension) is invested. While everyone works, pay you do not plan to save is taken as spent, and a shortfall comes out of savings only during a career break |
| Primary residence sale exclusion | IRC §121 | $500,000 MFJ / $250,000 single, unindexed so it shrinks in real dollars; the purchase price is a fixed nominal basis, so it is deflated by inflation the same way. A home owned now with no purchase price entered uses today's value as its basis, and a warning shows if a sale could be taxed. Gain above the exclusion is taxed at the real progressive LTCG rate (recorded in the row's capital-gains tax, plus state income tax on that gain under a selected state) and counts in that year's Medicare IRMAA and ACA income |
| State income tax | Tax Foundation, *State Individual Income Tax Rates and Brackets for 2026*, cross-checked against each state's revenue department, statute or session law (the state wins where they differ, including 2026 laws passed after Tax Foundation published); state revenue departments for Social Security treatment | Per-state progressive brackets and one combined deduction per filing status for all 50 states plus DC, copied into your inputs when you pick a state (never read live from the bundle) and moved to each newer bundled table on launch when unedited. Real-dollar thresholds. Under Custom one flat rate is charged instead, on Social Security too and on pay after 401(k) and HSA deferrals. Deductions shrink with income in Connecticut, South Carolina and Wisconsin. Credits: Arkansas, California, Delaware, Nebraska, Oregon and Utah exemptions are real credits off the bracket tax (floored at zero), with Utah's taxpayer-credit phase-out and Oregon's income cap and federal-tax subtraction. Retirement-income exclusions: Pennsylvania and Illinois leave pension, IRA and 401(k) distributions out of state income (Pennsylvania from age 59½, Illinois at any age), New York excludes up to $20,000 of them per filer from 59½, Arkansas the first $6,000 per filer from 59½, Mississippi all of it from 59½, Iowa all of it from 55, Michigan up to $67,610 per filer from 59½, Delaware up to $12,500 per filer from 60, Georgia up to $65,000 per filer from 65, and Wisconsin up to $24,000 per filer from 67; Roth conversions, taxable windfalls, deferred compensation and inherited-IRA income stay fully taxed, and a joint return counts the exclusion for each spouse past the age (states with no limit exclude all of it once one spouse qualifies). Approximations: retirement-year state rate is the average over `grossNeed`; Social Security is all-or-nothing per state; California's high-income credit phase-out and the senior and dependent credits are not modelled; no other phase-outs, recapture, retirement-income exclusions beyond the ten above (Delaware's and Georgia's also cover interest, dividends and capital gains, and Georgia allows $35,000 at 62–64, which the model does not count), state capital-gains rules, AMT or local taxes; one state for the whole projection. Known gaps: Ohio's flat $332 above its zero band is omitted (understates OH by up to $332 a year), Mississippi's per-spouse $10,000 band is applied once on a joint return (overstates MS for two earners), and Social Security's all-or-nothing flag overstates tax where a state exempts it partly (CT, MN, NM, RI, VT below an income threshold) and understates it for Colorado ages 55–64 above $75,000 single / $95,000 joint (Colorado exempts it in full from 65, so it is flagged as not taxing it). Some states' rows are a year older than the table (AZ, DC, ID, ND, VT, WA carry 2025 figures; Vermont published 2026 schedules in December 2025 that the table does not yet carry), and any state with a figure that can't be confirmed is marked *unverified* — none currently (see [development.md](development.md#state-income-tax-table--srcconstantsstateincometaxts)) |
| State tax on Roth conversions and gains | Tax Foundation table above | Under a selected state, the 401(k) ladder, Traditional IRA → Roth conversions, taxable-account draw gains and the home-sale gain above §121 each add incremental state tax over the same stacking base as their federal counterpart, taxed as ordinary state income; reported in `addlStateTax`. Zero under Custom or unset |

### Social Security

| Area | Source | Notes |
|------|--------|-------|
| SS benefit delay credits | SSA | +8%/yr (2/3% a month) from full retirement age to 70; claiming before it reduces the benefit 5/9% a month for the first 36 months and 5/12% a month beyond |
| SS breakeven | Algebraic crossover | Verified |
| Spousal SS benefit | SSA spousal benefit rule | `own + max(0, 50% of higher earner's PIA − own PIA) × factor` (SSA excess method); factor reduced 25/36%/mo for the first 36 months early (5/12%/mo beyond), measured at the age both partners have filed; no delayed credit past FRA |
| SS earnings test | 42 U.S.C. §403(b), (f); SSA exempt amounts | A claim before full retirement age withholds $1 of benefit for every $2 of wages, net self-employment earnings and bridge income above the lower limit ($1 for every $3 above the higher limit in the full-retirement-age year); the withheld months are credited back as a higher benefit afterwards. Pensions, investment income and withdrawals do not count. Not modelled: the survivor-benefit version and a worker's earnings reducing a spouse's top-up. Details in [calculations](calculations.md#ssts) |
| SS benefit cut (optional) | Social Security Trustees Report (user-entered year and payable share) | Off by default (a switch under Social Security; the year and share show once it is on, and switching it off keeps them). From `ssCutYear` to the end of the plan every payment (own, spousal and survivor, including people already collecting) is multiplied by `ssCutPayablePct`, held to 0–100%; one step, no phase-in, no inflation or COLA effect beyond the share. Applied in the projection (so taxable SS, ACA and IRMAA income, Roth fill sizing and Monte Carlo follow), the FIRE targets and bridge, Withdrawal Sequencing's yearly need after Social Security, the static ACA estimate and the Survivor Planning tab's year-1 draw and trajectory. Not applied in the Social Security Optimizer, which shows scheduled benefits, or in the Survivor Planning tab's headline benefit and start-age choice, which are what SSA computes before any cut |
| Survivor SS benefit | SSA widow(er) rule (POMS RS 00615.301) | `max(own, deceased's × factor)`, factor 71.5% at a widow(er)-benefit start age of 60 ramping to 100% at the survivor's FRA; the start age (60 or the age widowed, up to FRA) is the one paying most to life expectancy, independent of the survivor's own claiming age. A deceased who never claimed leaves their PIA plus credits earned by death. Paid in the projection after the first death, each benefit from its own start age |

### Healthcare: ACA, IRMAA and long-term care

| Area | Source | Notes |
|------|--------|-------|
| SS in ACA/PTC MAGI | IRC §36B(d)(2)(B); Form 8962 Worksheet 1-1 | The FULL (100%) gross SS benefit counts toward ACA household MAGI, not the ~0-85% federal-income-tax-taxable fraction — MAGI = AGI + the nontaxable portion of SS, so the two amounts sum to the whole benefit. Applies to the year-by-year projection and the ACA tab's per-year table, which reads from it. The same year's pre-tax withdrawals (401(k), IRA, 457(b)) count toward ACA, IRMAA and Social Security-taxation MAGI in the year they are drawn |
| ACA Medicaid threshold | ACA expansion | `fplPct < 1.38` |
| ACA FPL base | HHS (annual) | Default $15,960 base + $5,680/person (2026 HHS guidelines — the ones the marketplace applies to 2027 coverage; Alaska $19,950 + $7,100, Hawaii $18,360 + $6,530); updated with each app release |
| ACA contribution cap schedule | 2027 Applicable Percentage Table, IRS Rev. Proc. 2026-26 §3.01 | ARP enhancements expired end of 2025; 400% FPL floor-and-cliff structure restored — but "original ACA schedule" means the pre-ARP 100–400% band structure, not the frozen 2014 statutory rates (2%–9.5%): §36B(b)(3)(A)(ii) re-indexes these percentages for premium/income growth every year regardless of ARP. 2027 rates: 2.15% / 3.23–4.30% / 4.30–6.78% / 6.78–8.66% / 8.66–10.22% / 10.22%. The 8 rates themselves are updated with each app release (`acaCapPcts`); they are 2027 values and are indexed into later years by (1 + healthcare inflation excess) ÷ (1 + *real income growth for ACA indexing*, default 1.5%) compounded, the same premium-over-income ratio §36B(b)(3)(A)(ii) applies. Only the band *structure* (whether ARP-style enhancements return) would need a code change in `acaContribCapPct`/`acaSubsidyEligible` (aca.ts) |
| ACA credit eligibility band | IRC §36B | Premium tax credits require 100% ≤ FPL% ≤ 400% (§36B(c)(1)(A): unavailable only once income *exceeds* 400%, so 400% itself is still eligible). Below 100%: Medicaid in expansion states, coverage gap elsewhere |
| ACA subsidy in the projection | IRC §36B, same schedule as the ACA tab | Opt-in: with a benchmark (SLCSP) premium on file, the projection prices each year's pre-Medicare healthcare cost from that year's actual MAGI against the real subsidy schedule (scaled to the enrolled partner's share of the benchmark when only one partner is on the plan; each row also reports `acaMagi`/`acaFplPct`/`acaNetPremium` for every such year, benchmark or not). The MAGI includes the year's own pre-tax (401(k), 457(b), IRA), HSA non-medical, taxable-gain and non-qualified Roth-earnings withdrawals, and is net of a working partner's pre-tax deferrals. The benchmark is held flat from the first enrollment year apart from healthcare inflation — it is not re-aged along the federal age curve each year; with no benchmark premium set, it uses the flat pre-Medicare healthcare cost inputs as before. The FIRE target always uses the flat inputs, so a benchmark premium alone does not add healthcare to the target — the Needs attention box asks for the flat cost either way |
| IRMAA thresholds | CMS / Medicare.gov (annual) | Default current-year values; updated with each app release |
| IRMAA surcharges | CMS (annual), 42 USC 1395r(i) | Default current-year Part B/D rates; updated with each app release. Priced from MAGI two years earlier; the SSA-44 appeal (assumed filed at retirement or after a partner's death, a toggle) prices the retirement year, the year after, and the two years after a death from their own income. The ranges follow the filing status of the year the income comes from |
| Healthcare cost inflation | User input, historical BLS/CMS trend | Real growth above general inflation; defaults to 2pp. Applies to ACA/private premiums and Medicare costs, including the ACA tab's benchmark premium, which it grows to the first ACA year. It also raises the FIRE target in later years: the Dashboard's per-year funded target, the age it is reached, the CoastFIRE number and the FIRE Spectrum cards |
| Long-term care | User input | Unlimited episodes: person, onset age, duration, monthly cost, LTC insurance offset. The cost grows with the healthcare inflation excess; the insurance pays a fixed amount that inflation shrinks. Added to the yearly need (not a one-time draw), before retirement too, so it lowers the Monte Carlo success rate. The FIRE target does not include it |

### Growth, targets, Monte Carlo and spending

| Area | Source | Notes |
|------|--------|-------|
| Monte Carlo horizon | Plan inputs | Runs from retirement through the life-expectancy year itself (the projection counts someone as alive for all of that year), so a plan that runs out in that final year fails. A volatility of 0 is honoured: every path is the deterministic one |
| Guardrails | Guyton and Klinger (2006), simplified | Bands are multiples of the plan's own starting withdrawal rate, a breach cuts or raises lifestyle spending by 10%, and the multiple is clamped to 0.75–1.5 of the starting figure. There is no inflation rule (the model is in real dollars) and no 15-year sunset, so cuts can still happen in the last 15 years of the plan, which makes the guardrail success rate a little more favourable than the paper's rules |
| Amortization (ABW) spending rule | Amortization-based withdrawal (Bogleheads wiki), adapted | Each year solves the multiple of the planned lifestyle spend that the portfolio can pay to the plan's end: the present value of the remaining fixed costs less income, plus that multiple times the remaining planned lifestyle spend, plus the bequest target. Discounts at each year's expected real return, or a flat assumed return if one is entered. Clamped to 0.75–1.5 like guardrails, so it cannot spend a large surplus in full. It is not VPW, which reads a published table |
| Vanguard dynamic spending rule | Jaconetti, Kinniry and DiJoseph, "A rule for all seasons" (Vanguard Research, 2020), adapted | Aims each year at the withdrawal rate of the first year everyone is retired, applied to the current portfolio, and limits the change in real lifestyle spending to +5% / −2.5% a year (editable). The caps apply to the multiple of the plan's own spending, so a planned spending phase is not itself a raise or a cut. Also clamped to 0.75–1.5 |
| Historical bootstrap | Shiller real S&P returns, 1872–2025 | Draws 5-year blocks of consecutive years and treats the series as circular, so a block can run from 2025 back into 1872 |
| CoastFIRE default | Fisher discounting | Without a target, coasts toward today's target before Social Security (spending plus pre-Medicare healthcare); the app's screens pass the retirement-year target instead |
| Net worth | Accounts less debts | Inherited IRA balances are in net worth but not in the portfolio the plan draws from (their forced distributions are income), until a spousal rollover after the first death moves them into the survivor's IRA |
| Real return formula | Fisher equation | `(1+nominal) / (1+inflation) − 1` |
| CoastFIRE number | Standard PV formula | `FV / (1+r)^n`, where FV is the FIRE target, before Social Security, in your planned retirement year (spend plus that year's healthcare, ÷ withdrawal rate) and n the years until then |
| Retirement target after Social Security | PV of pre-SS/pre-Medicare gap | Year-by-year with real discount rate, from retirement or from today once retired |
| Monte Carlo draws | Marsaglia polar method | Box-Muller variant. Normal mode (default) |
| Monte Carlo historical bootstrap | Robert Shiller's "Irrational Exuberance" dataset (shillerdata.com) | Alternate mode, picked with the top-bar Returns setting: resamples real 5-year blocks of actual S&P 500 real (CPI-deflated) total returns, 1872–2025, instead of a normal distribution. Data offered for free download, no license agreement required; not an official forecast or investment advice |
| Guyton-Klinger guardrails | Guyton & Klinger (2006) | ±10% adjustment at 0.8×/1.2× the initial withdrawal rate; cumulative change bounded to 75%–150% of base spend |
| Spending phases / life expenses | User input | Unlimited entries; where phases overlap, the first covering an age applies |

### Other modelled inputs

| Area | Source | Notes |
|------|--------|-------|
| Mortgage amortization | Standard formula | `B = P(1+r)^n − PMT×[(1+r)^n−1]/r`; a 0% loan repays in equal monthly shares. A 0% down payment, property tax or rate is used as entered; a blank or 0 term is 30 years. For a home owned now, `r` is solved from the balance, payment and years left |
| Home appreciation | User input | Real rate above inflation; defaults to 0%. Runs from the purchase, or from today's value for a home owned now. Property tax stays assessed on the same starting figure |
| Housing cost inflation | User input | Real growth above general inflation; defaults to 1pp. Applies to insurance, maintenance and rent — not property tax or the mortgage payment, both flat |
| Pensions | User input | Unlimited entries: person, start age (independent of retiring, like SS), monthly amount, COLA as a fraction of CPI, survivor continuation %. Fully taxable, unlike SS's 85% inclusion. Survivor continuation applies after the first death in the projection and in Survivor Planning |
| Cash balance | User input | A reserve that earns no return. A home down payment spends it first, then both partners' invested accounts; spending and taxes reach it last, once every invested account is empty (each person's own cash for a draw only that person makes, such as their Roth conversion tax), so a year is never left short while cash is on hand. It stays flat in the Monte Carlo, Sequence Risk and Survivor Planning too: market returns never touch it. It counts in net worth and in the average-return survival test used as the earliest-FIRE lower bound |
| Windfalls | User input | Unlimited entries: label, amount, owner (a person), that person's age, taxable flag. The structural mirror of a one-time life expense — deposited into the owner's taxable account instead of drawn (the survivor's if the owner has died by then), at any age, tax-free by default |
| RSU grants | User input | Unlimited entries per partner: label, annual vest value, start/end age. Flat real dollars for the active `[startAge, endAge)` window; paused during that partner's retirement or an active career break. Taxed via the same bracket/FICA-aware effective tax rate as salary and deposited net of tax into taxable; counted in SS provisional income, IRMAA MAGI, ACA MAGI, and NIIT MAGI |
| Cash / emergency fund | User input | The emergency-fund months compare cash to your current spending, switching to retirement spending once everyone is retired. Tracked through the projection at a flat real value (no growth, no decay) and counted in net worth; drawn first for a home down payment ahead of invested accounts, and last for spending and taxes |
