import { FLAGS, type FlagName } from '../flags'
import React, { useState, useRef, useEffect } from 'react'
import type { TabProps } from '../types/index'
import { inputsPath } from './inputs/sections'
import { TAB_KEYWORDS, TAB_TITLES } from '../tabsManifest'
import { searchEntries } from './glossary/search'
import { MathCard } from './glossary/MathCard'
import type { EntryMath, MathSection } from './glossary/mathModel'
import type { FireInputs } from '../types/index'
import { GlossarySearch, GlossaryGroups, GlossaryEntries, type KindFilter, type NavGroup, type NavRow } from './glossary/GlossaryNav'
import { CardTitle } from '../components/CardTitle'

// Exported so Glossary.test.ts can assert structural invariants (unique ids, no leaked
// code identifiers in user-facing prose, every Terms entry has a definition) without
// rendering the component.
const ALL_SECTIONS: { label: string; icon: string; tabs: Tab[] }[] = [
  {
    label: 'Start Here', icon: '◈',
    tabs: [
      {
        icon: '◈', name: 'Dashboard', id: 'dashboard',
        plain: "Your retirement progress at a glance: how much of your target you've saved, how soon you could retire, and anything in your plan that needs attention.",
        purpose: 'High-level summary of your household FIRE progress. The plan success rate and the earliest retirement age say whether the plan lasts. Below them, colour-coded gauges show how much of your target the portfolio covers today and at retirement, and how many months your cash would last. Then come the growth chart, the milestones, your balances by account and your spending, debts and next life event.',
        metrics: [
          'Plan success rate, with the returns, swings and inflation it assumes and whether it clears the 85% bar',
          'Funded today and Funded at retirement: the portfolio as a share of your FIRE target today and at that age, before Social Security, at your withdrawal rate',
          'Years until you can retire: years from today to the earliest retirement age that reaches 85% success',
          'Emergency fund in months of expenses, against a six-month goal',
          'Portfolio growth trajectory chart with milestone markers',
          "Balances per person, today and on the day Person 1 retires: Pre-tax (401k/403b + Traditional IRA + 457(b) + Solo 401(k) + SEP-IRA + SIMPLE IRA, grouped), Roth (Roth IRA + Roth 401(k), grouped), Taxable, HSA, Cash",
          'Spending, debts and events: annual spend, the yearly need before Social Security, the yearly draw after it, total debt, life expenses and the next life event',
          'Figure update banner: after an app release changes the IRS/SSA/HHS figures or the bundled state table, a box above Needs attention lists what changed (old and new value) until you dismiss it',
          'Needs attention: a box at the top that appears only when something is wrong, each item with a jump-to-tab button — a blank Social Security or healthcare cost, a plan success rate below 70%, a portfolio under 85% of its target when the success rate is also below 85%, a retirement planned for earlier than the age you can retire at, a withdrawal rate above 4.5%, any input that can never take effect, account balances last entered in an earlier year, and a notice (with a Check for updates button) when the calendar year is past the tax-figure year this version of Corollary carries; it shows nothing when the plan is clean',
        ],
        calc: {
          formulas: [
            { label: 'FIRE target', f: 'target = (spend + that year’s healthcare) ÷ SWR', where: [['healthcare', 'each person’s premium before 65 and Medicare cost from 65, grown by the healthcare inflation excess']], note: 'No Social Security, pension or other income is taken off. FIRE Summary shows what it comes to after Social Security on a separate line.' },
            { label: 'Funded', f: 'funded = portfolio ÷ FIRE target for that year', where: [['portfolio', 'today’s balance, or the balance held the day Person 1 retires']], note: 'The target leaves out Social Security, swings in returns, most taxes, home costs and plan length. The success rate counts those, so the two can disagree. A turned-off partner is left out.' },
            { label: 'Real return', f: 'real return = (1 + nominal) ÷ (1 + inflation) − 1' },
            { label: 'CoastFIRE number', f: 'CoastFIRE number = target before Social Security at retirement age ÷ (1 + real return)^{retire age − age}\ncoast achieved when portfolio ≥ CoastFIRE number', where: [['target before Social Security', '(spend + that year’s healthcare) ÷ SWR']], note: 'Healthcare grows above inflation until then and switches to the Medicare cost at 65. The growth chart’s target line is this same target, year by year.' },
            { label: 'Can retire at (85% success)', f: 'can retire at = earliest retirement age with a plan success rate ≥ 85%', where: [['plan success rate', '10,000 runs per age, on the same seed and definition as the headline rate']], note: 'Found by bisecting up from the average-return survival age, which is only a lower bound because it ignores bad-sequence risk.' },
            { label: 'Emergency fund', f: 'emergency months = cash ÷ (current annual spend ÷ 12)', note: 'Uses retirement spend once both partners are retired.' },
          ],
          rules: [
            'Estimates are shown as whole percents and to three figures. Click a number, or hover its tip, for the exact value.',
            'Once person 1 has retired nothing searches for a later age, since working again is never modelled: the headline reads Retired and says whether the plan clears the bar as it stands.',
          ],
          traces: ['fundedNow', 'bridgeTarget', 'emergencyMonths', 'earliestFire', 'planSuccess'],
          engineRef: ['calcEarliestFIREMC', 'calcEarliestFIRE'],
        },
        drivenBy: 'Ages, retirement ages, life expectancy, account balances, salaries, bonuses, RSU grants, contribution rates, employer match, annual spend, SWR, return rates, inflation, cash balance',
        useWhen: 'Your home base — check here first to see overall progress.',
      },
      {
        icon: '⚙', name: 'Inputs', id: 'inputs',
        plain: "Where you enter everything about your household, such as ages, income, savings and spending. It is the only place the app gets its numbers from.",
        purpose: "Everything the app calculates comes from what you enter here. There are three ways in, each building on the last. The Guided Setup wizard asks 5 quick steps — who's in the plan, income, savings, your spending target and state, then Social Security and healthcare — enough for a real retirement number. The Inputs tab then shows what a household can read off its tax return, pay stubs and account statements, laid out in eight group tabs: Household, Income, Saving, Balances, Retirement, Home & debts, Life events, and Strategies. Each group is one table with a column per person, split into sections that open and close. An advanced field (RSUs, self-employment earnings, 457(b) and Mega Backdoor detail, self-employed plans, IRA basis and Roth history, inherited IRAs and deferred comp, extra assumptions, most of Strategies) appears once it holds a value or you edit it; until then its section offers Show more fields. Your last change shows under the tabs with Undo and Redo, which go back 20 changes. Live validation warnings flag conflicts as you type, and the IRS/SSA/HHS figures that change every year update with each app release, with a Dashboard banner listing what changed.",
        metrics: [
          'Guided Setup — 5 steps (you & your partner, income, savings, spending target & state, Social Security & healthcare); its hub then links straight to the Inputs section for anything else worth adding',
          'Group tabs on the left, each with a done dot; your last change in words with Undo and Redo under them',
          'A line under the top bar with your plan success rate, the age you can retire at and your portfolio at retirement, each beside what it was before your last change',
          'Sections — each person\'s main figure in their column while closed, a chip when a warning names the section, Expand all / Collapse all per group, including the advanced sections not in use',
          'Advanced fields show once set or edited; "Show N more fields" and the sections reading "Not used" reveal the rest (RSU grants, self-employment earnings, unrealized gain, salary cap, Mega Backdoor Roth, 457(b) detail, self-employed plans, IRA basis & Roth history, inherited IRAs & deferred comp, the Strategies group)',
          'Each person\'s values are always in their own column; a household value sits across both, and a dash marks what does not apply to someone',
          'Live validation warnings (age conflicts, invalid Roth conversion); a warning beside the field flags a missing salary, a half-entered pension or life event, and other inputs that can never take effect',
          'Yearly figures — IRS limits, Roth phase-out thresholds, tax brackets and the other IRS/SSA/HHS/CMS figures update with each app release (the IRS limits are shown, not edited); return assumptions stay as you set them',
          'Figure update banner — after an app release changes any of those figures, the Dashboard lists each one with its old and new value (marking any value of yours it replaced) until you dismiss it; an unedited state selection moves to the newer bundled state table in the same step',
        ],
        calc: {
          formulas: [],
          rules: [
            'Source data only — no calculations are performed here',
            "All dollar values are treated as today's (real) dollars",
            'Return rates are nominal; the engine converts to real via Fisher equation',
            'Warnings fire when: retireAge ≤ currentAge, lifeExp ≤ retireAge, salary = 0 with contributions > 0, Roth convert > 0 with no pre-tax balance',
          ],
        },
        drivenBy: 'All data entered by you — nothing is auto-calculated here',
        useWhen: 'Starting out, whenever your financial situation changes, or after an app update to review the figures it changed.',
      },
    ],
  },
  {
    label: 'Your Plan', icon: '⇄',
    tabs: [
      {
        icon: '⇄', name: 'Cash Flow', id: 'cashflow',
        plain: "Shows where this year's paycheck goes: taxes, savings, housing and spending, and whatever is left over.",
        purpose: 'Shows where this year\'s income actually goes — from gross pay through taxes, pre-tax savings, housing, spending, and finally Roth and Mega Backdoor Roth contributions. A waterfall bar chart (default) or an optional Sankey diagram makes the flow immediately visual. Highlights if your post-tax contributions are causing a cash flow shortfall. Once someone has retired it shows this year\'s Social Security, pensions and other income, with the pay of a partner who still works, what they pay for, and what the portfolio covers.',
        metrics: [
          'Household gross income & savings rate',
          'Income waterfall chart (gross → 401k → taxes → housing → spending → Roth → what is left over), with a Sankey toggle for the same flow',
          'Available cash vs. Roth demand',
          'Total retirement contributions',
        ],
        calc: {
          formulas: [
            { f: 'gross = gated salary × (1 + bonus%) + currently-active RSU vest income + net self-employment earnings', note: 'all age-gated: $0 once retired, break income during an active career break, else the full salary/grant/earnings' },
            { f: 'pre-tax = 401k contribution + 457(b) contribution + HSA employee + Traditional IRA deductible portion + self-employed contributions (Solo 401(k) + SEP-IRA + SIMPLE IRA deferral/employer)' },
            { f: 'taxes = gross × effectiveTaxRate', note: "effectiveTaxRate = (federal tax + state tax + FICA) / gross; federal tax already nets against AGI (gross − pre-tax), so the rate applies to gross, not gross − pre-tax again. State tax is AGI × your flat rate under Custom, or, once a state is picked, the state's brackets applied to AGI minus the state deduction (see State Income Tax)" },
            { f: 'net = gross − pre-tax − taxes − housing (first person only) − lifestyle share ((spend − housing), halved for couples) − loan payments − (Roth IRA + Mega Backdoor Roth)', note: 'loan payments = min(balance, monthly payment × 12) for each debt and vehicle loan; vehicles are split between a couple' },
            { f: 'Mega Backdoor headroom = min(415(c) limit, salary + bonus) − min(401k contribution, 401k deferral limit) − employer match', note: 'catch-up is exempt from 415(c), so only the non-catch-up portion of the deferral counts against it' },
            { f: 'savings rate = (pre-tax + Roth + Mega Backdoor) / gross' },
            { f: 'left over, while everyone works: bonuses + vested RSUs, after tax, are invested; the rest is treated as spent', note: 'money saved outside these accounts comes into the plan when you update your balances' },
            { f: 'once someone has retired: paid from the portfolio = retirement spending + healthcare + home costs + long-term care + tax on income + contributions − pay, Social Security, pensions and other income', note: "the yearly draw in this year's Projection row; tax on the withdrawals themselves comes on top. A partner's pay and contributions count while they work, and their bonus and RSUs are invested after tax. The savings rate stays contributions over pay" },
            { f: 'Roth gap = max(0, Roth demand − (take-home − current spending − loan payments))', note: 'Roth demand = Roth IRA + nondeductible Traditional IRA + Mega Backdoor; current spending already includes today’s housing' },
          ],
          traces: ['savingsRate'],
        },
        drivenBy: 'Salaries, bonuses, RSU grants, net self-employment earnings, career break income and break window, retirement ages, contribution rates (401k, 457(b), Traditional IRA, HSA, self-employed plans, Roth, Mega Backdoor), employer match, IRS contribution limits, effective tax rate, current annual spending, housing costs (mortgage P&I or rent), debt and vehicle loan payments, ages',
        useWhen: 'Checking whether you\'re saving enough relative to your income today.',
      },
      {
        icon: '◫', name: 'RSU', id: 'rsu',
        plain: "A read-only list of your employer stock grants (RSUs) and the years each batch vests, meaning becomes yours to keep or sell.",
        purpose: `Read-only summary of the RSU grants entered in ${inputsPath('rsu-grants')} — a grant summary table plus the year-by-year vesting schedule those grants produce, broken out per grant so overlapping grants and career-break pauses are visible. Editing stays on the Inputs tab.`,
        metrics: [
          'This year\'s active RSU income (both partners)',
          'Total grants modeled and undiscounted lifetime value',
          'Last calendar year any grant vests',
          'Per-grant status: Upcoming / Active / Ended',
          'Stacked chart of vest amount by grant, by year',
        ],
        calc: {
          formulas: [
            { f: 'vest[age] = Σ usable grants active at that age (startAge ≤ age < endAge)' },
            { f: 'active RSU = 0 once retired or during an active career break, else vest[age]' },
            { f: 'lifetime value = Σ grant.annualVestValue × (grant.endAge − grant.startAge), undiscounted' },
          ],
          rules: [
            'grant usable when annualVestValue > 0, startAge > 0, and endAge > startAge',
          ],
        },
        drivenBy: 'RSU grants (label, annual vest value, start/end age) per person, retirement ages, career break windows',
        useWhen: 'Reviewing your modeled RSU grants and when each one vests.',
      },
      {
        icon: '⌂', name: 'Real Estate', id: 'realestate',
        plain: "Shows what owning your home really costs and builds: the mortgage payment, the interest you will pay, and how much equity you gain over time.",
        purpose: 'Models the full financial picture of a home you own or plan to buy — mortgage payment, total interest paid, how extra payments shorten the loan, and how home equity fits into your net worth over time.',
        metrics: [
          'Monthly mortgage payment, with property tax and insurance in escrow',
          'Monthly cost to hold, with maintenance, next to your rent today',
          'Total interest paid over loan life',
          'Home equity at retirement',
          'Months and interest saved with extra payments',
        ],
        calc: {
          formulas: [
            { label: 'Monthly payment', f: 'M = P · r(1 + r)^{n} ÷ ((1 + r)^{n} − 1)', where: [['P', 'loan principal'], ['r', 'annual rate ÷ 12'], ['n', 'term in years × 12']] },
            { label: 'Balance and interest', f: 'balance after m payments = P(1 + r)^{m} − M · ((1 + r)^{m} − 1) ÷ r\ntotal interest = M × n − P', note: 'With extra payments, total interest is the sum of balance × r over the months until payoff.' },
            { label: 'Rate on a home you own now', f: 'the rate r at which the balance owed, repaid over the years left, costs the payment you entered', note: 'Held between 0% and 12%. If no such rate fits, the payment is kept, the payoff date moves and Inputs shows a warning.' },
            { label: 'Home value and equity', f: 'home value = purchase price × (1 + appreciation)^{years owned}\nhome equity = home value − remaining mortgage balance', note: 'Appreciation is real, above inflation. For a home you own now, it runs from the value today: home value = value today × (1 + appreciation)^{years from today}.' },
            { label: 'Monthly cost', f: 'mortgage payment = P&I + extra principal + (property tax + home insurance) ÷ 12 + PMI\ncost to hold = mortgage payment + maintenance ÷ 12', where: [['maintenance', 'insurance and upkeep − home insurance'], ['PMI', 'amount borrowed × PMI rate ÷ 12, until the loan is down to 80% of the purchase price. For a home you own now, the monthly amount entered']], note: 'Leaves out HOA dues, FHA mortgage insurance and utilities.' },
            { label: 'Annual carrying cost', f: 'carrying cost = P&I (until payoff) + PMI (until 80% of the price) + property tax + insurance and maintenance × (1 + housing inflation excess)^{years}', note: 'Property tax stays assessed on the purchase price, or on today’s value for a home you own now, and does not grow.' },
            { label: 'Sale tax', f: 'sale tax = LTCG tax on max(0, value − basis − §121 exclusion)', where: [['basis', 'the purchase price, shrunk by inflation to today’s dollars (it is a fixed amount in dollars of the day you bought). For a home you own now with no purchase price entered, today’s value'], ['§121 exclusion', '$500k joint, $250k single, shrunk by inflation the same way'], ['LTCG tax', 'the real progressive 0 / 15 / 20% schedule, stacked on that year’s ordinary income']] },
          ],
          rules: [
            'Before retirement the carrying cost is paid from salary. It drives the cash-flow and gap figures, not a portfolio draw, except during a career break.',
            'In retirement it is added to the yearly need for as long as the home is owned. Selling ends it and moves the equity into taxable.',
            'A home set to sell at retirement shows $0 equity on the retirement row itself, because the equity is already in taxable. The Home equity at retire card quotes the equity the sale releases instead.',
            'Someone already retired who owns a home is taken to have kept it, so it stays with its costs even when Keep house at retirement is off.',
            'A home bought at today\'s age is a purchase still to come: the down payment leaves your savings in the first projected year. A home you own now takes nothing from your savings.',
          ],
          traces: ['homeMonthlyPI', 'homeMonthlyPayment', 'homeMonthlyHold', 'homeTotalInterest', 'homeEquityRetire', 'homeAnnualCarry'],
        },
        drivenBy: `Home toggle, whether you own it now (then value today, balance owed, monthly payment, years left and PMI), purchase price, down payment %, mortgage rate, mortgage term, PMI rate, P1 age at purchase, property tax %, annual insurance & maintenance and the insurance share of it, rent today, housing inflation excess (${inputsPath('assumptions')}), annual real appreciation, extra monthly principal payment, filing status and the LTCG breakpoints (updated with each app release, for the sale)`,
        useWhen: 'Owning a home, planning to buy one, or evaluating the impact of extra mortgage payments.',
      },
      {
        icon: '◉', name: 'Life Events', id: 'lifeevents',
        plain: "Tracks big one-off money events, such as paying off a loan, college, an inheritance or long-term care, and what each one does to your plan.",
        purpose: 'Tracks when debt gets paid off, how one-time major expenses (college, weddings, home renovations) hit the portfolio, one-time windfalls (an inheritance, a gift), and the cost of any long-term care episodes you choose to plan for. Shows the true cost of debt in total interest, vehicle loan balances, and the impact of lump-sum withdrawals, windfalls, and LTC on your FIRE timeline.',
        metrics: [
          'Total debt: every personal debt and vehicle loan added up, the same figure as the Dashboard',
          'Balance, payment, interest rate, payoff and interest still to pay for each person\'s debt and each vehicle loan',
          'Debts and planned costs: total debt, life expenses and lifetime long-term care together (interest and windfalls are left out)',
          'Debt payoff timeline per person and per vehicle',
          'Life expense portfolio impact by year (amount, portfolio at that age, % of portfolio)',
          'One-time windfalls by year (amount, tax treatment)',
          'Long-term care lifetime cost per episode, net of any insurance offset and grown by healthcare inflation',
          'Debt paydown timeline, year by year, with life expenses and care costs beside it',
        ],
        calc: {
          formulas: [
            { f: 'debt payoff: each month b = b × (1 + rate/12) − payment  until b ≤ 0' },
            { f: 'total interest = Σ(b × rate/12) over all months to payoff' },
            { f: 'annual debt draw in projection = min(balance, monthlyPmt × 12)' },
            { f: 'expense % of portfolio = expense amount / projected portfolio at that year' },
            { f: 'LTC net annual cost = max(0, monthlyCost × 12 × (1 + healthcare inflation excess)^years − insuranceMonthlyBenefit × 12 ÷ (1 + inflation)^years)', note: 'while the person’s age is within [onsetAge, onsetAge + durationYears); the insurance benefit is a fixed dollar amount, so it is worth less in today’s dollars each year' },
          ],
          rules: [
            'life expense drawn through the same waterfall in that year, and taxed, penalised before 59½ and counted in ACA/IRMAA income like any other withdrawal',
            'windfall (the structural mirror of a life expense) deposits amount − (taxable ? amount × retTaxRate : 0) into taxable in the year it occurs; applies at any age, not gated on retirement',
            'LTC is added to grossNeed, not the one-time-expense waterfall — it is a recurring need, taxed like regular retirement spending, and it lowers the plan success rate. The FIRE target does not include it. Before anyone retires it is drawn from the portfolio too',
          ],
        },
        drivenBy: `Debt balances, monthly payments & interest rates (Person 1 & 2); vehicle loan details (balance, payment, rate, label); the life-expense list (any number of entries); the windfall list (label, amount, P1 age, taxable flag — any number of entries); the long-term care list (person, onset age, duration, monthly cost, insurance offset — any number of entries); healthcare inflation excess (${inputsPath('assumptions')}); full projection for portfolio-impact calculations`,
        useWhen: 'Understanding how debt, vehicle loans, big-ticket expenses, and a long-term care scenario affect your FIRE date.',
      },
      {
        icon: '≡', name: 'Net Worth', id: 'networth',
        plain: "Charts everything you own minus everything you owe over your lifetime, and how it shifts between types of account.",
        purpose: 'Stacked bar chart showing how your total net worth grows over your lifetime and how the mix shifts — from heavy pre-tax balances in your working years, toward Roth and taxable during conversions, and home equity if you own property.',
        metrics: [
          'Total net worth today broken down by account group (Pre-tax, Roth, Taxable, HSA, Cash, Home Equity)',
          'Year-by-year stacked composition chart',
          'Detailed annual balance table ending in each year’s net worth, with year-over-year change',
        ],
        calc: {
          formulas: [
            { f: 'totalNetWorth = Pre-tax (401k/403b + Traditional IRA + 457(b) + Solo 401(k) + SEP-IRA + SIMPLE IRA) + Roth (Roth IRA + Roth 401(k)) + taxable + HSA + cash + inherited IRAs + homeEquity − vehicle loans − other debts', note: 'The chart\'s segments add up to this in every year shown, with the two kinds of debt below zero. NQDC is never in this total (see its own Glossary entry): it counts toward net worth only once paid out and banked into taxable' },
            { f: 'YoY change = totalNetWorth − previousYear.totalNetWorth' },
            { f: 'home value = purchasePrice × (1 + appreciation)^yearsOwned; equity = value − remaining mortgage balance  (if enabled)' },
          ],
          rules: [
            'each invested account grows per calcProjection() real return assumptions',
            'cash is held flat in real terms — no growth, no decay, drawn first for a home down payment and last, once every invested account is empty, for spending and taxes',
            'chart sampled every 2 years to reduce visual noise',
            'Roth share grows visibly during the conversion window as 401k shifts over',
          ],
          traces: ['netWorth'],
        },
        drivenBy: 'All account balances (incl. cash), contributions, return rates, home appreciation, withdrawal sequence',
        useWhen: 'Visualizing portfolio composition and how it shifts from pre-tax toward Roth over time.',
      },
      {
        icon: '✓', name: 'Check-ins (Plan vs. Actual)', id: 'checkins', navTab: 'networth',
        plain: 'Recording your real balances once a year, to see whether you are ahead of the plan you made or behind it.',
        purpose: 'Start tracking on the Net Worth tab once: it freezes today\'s projection as a baseline. Then, when your year-end statements arrive, press New check-in and enter each balance as the statement shows it. The app takes out inflation since the baseline and compares the total with what the baseline projected for that date. Unless you untick it, the check-in also brings the plan up to date: the balances, and your pay, spending, debts and home if they changed. Editing the plan never moves the baseline you are measured against. After a big change, such as a new retirement age, press New baseline to be measured against the plan as it is now; earlier baselines are kept.',
        metrics: [
          'Ahead or behind the projection, in percent',
          'Where your balance falls in the baseline\'s 10th–90th percentile range, in the retirement years the Monte Carlo covers',
          'Last year\'s spending against the plan\'s: today\'s spending with rent or mortgage while everyone works, then the retirement spending, without healthcare or the costs of a home you own',
          'Your plan, then and now: the plan success rate, the age you can retire at and the portfolio at retirement right after earlier check-ins, beside today\'s',
        ],
        calc: {
          formulas: [
            { label: 'Real value', f: 'real = statement total ÷ (1 + inflation since baseline)', where: [['inflation since baseline', 'your figure if entered; otherwise (1 + the plan\'s inflation)^(years since the baseline) − 1']] },
            { label: 'Ahead or behind', f: 'ahead = real ÷ projected − 1', where: [['projected', 'the baseline\'s portfolio, straight-line between its yearly points, on the check-in date']] },
          ],
          rules: [
            'The check-in total covers the same accounts as the projection\'s portfolio: every retirement, taxable, HSA and cash account. Home equity, inherited IRAs, deferred compensation and debts are outside both.',
            'The bands use the active Returns setting when the baseline is created; under Both they use Assumed returns and say so. Taxes are computed on the average-return path.',
            'The results kept with a check-in are the plan\'s right after it, counting any update it made to the plan, always with Assumed returns. Earlier portfolios are restated in this year\'s dollars.',
            'Check-ins are stored in their own file beside the plan, not in the plan, so scenarios and imports don\'t carry them. Export them with “Export JSON with check-ins”.',
          ],
          limits: [
            'A household that retires decades from now has no band yet: the Monte Carlo covers retirement years only.',
          ],
        },
        drivenBy: 'Your check-in balances and the baseline frozen when you started tracking.',
        useWhen: 'Once a year or after a big change, to see whether reality is keeping up with the plan.',
      },
    ],
  },
  {
    label: 'FIRE Readiness', icon: '↗',
    tabs: [
      {
        icon: '↗', name: 'Projection', id: 'projection',
        plain: "A year-by-year forecast of your money from today through retirement, with the key milestones marked along the way.",
        purpose: 'The master year-by-year simulation. A milestone timeline chart shows your full portfolio trajectory with key life events marked (CoastFIRE, reaching the target before Social Security, both retirements, SS start, RMDs, debt payoff). Below it, a table in 5-year groups lets you open any period. It starts with the main columns, and All columns adds the rest.',
        metrics: [
          'Milestone timeline: portfolio vs. each year’s target before Social Security, with colored vertical markers',
          'Key milestones detected: CoastFIRE, target reached, P1/P2 retire, SS start, RMDs, debt free',
          'Under All columns: balances by account type per person, debt, healthcare, dividends and interest, and gains harvested',
          'Target and funded share each year, both before Social Security',
          'Debt paydown (vehicle loans included) and life expense years',
          'Yearly draw in retirement',
          'Salary trajectory chart — both partners\' income over time with career break gaps shown',
          'Export CSV — every column, every year, as a spreadsheet-ready file',
        ],
        calc: {
          formulas: [
            { f: '401k = min(salary × rate, IRS limit) + employer match' },
            { f: 'realRet (accum) = (1 + returnAccum) / (1 + inflation) − 1' },
            { f: 'realRet (retire) = (1 + returnRetire) / (1 + inflation) − 1', note: 'switches once both retire; a single-filer household (P2 off) counts as "both retired" the moment P1 retires, not never' },
            { f: 'ssTaxCost = taxableSS × ssRate, where ssRate is retTaxRate (federal + state) except in a state that exempts Social Security, where it is the federal share only (pre-retirement rows keep FICA in that share too', note: "see State Income Tax), and taxableSS follows the real IRS provisional-income test (0/50%/85% tiers on other income + half of SS) rather than a flat 85% — a household living mostly on SS owes little or no tax on it. The $25k/$32k/$34k/$44k thresholds themselves (IRC §86) are permanently unindexed — fixed in nominal dollars since 1983/1993 — so they shrink in real terms as the projection advances, taxing progressively more of an identical (in today's dollars) SS benefit the further out the row is, unlike the (indexed) federal tax brackets, which are held flat" },
            { f: "RSU vest income = each person's active grants for the year (age within [startAge, endAge)), paused during that person's retirement or an active career break", note: "taxed via the same bracket/FICA-aware effective tax rate as salary and deposited net of tax into that person's taxable account; counted in ssOtherIncome, and therefore IRMAA MAGI, ACA MAGI, and NIIT MAGI" },
            { f: 'spend = first spend phase covering this age, else annualSpend once retired (currentAnnualSpend before)' },
            { f: 'grossNeed = spend + HC + home carrying cost + LTC net cost (while each is active)' },
            { f: 'netDraw = max(0, grossNeed + debtPmt − SS − pension − bridge + bridgeTaxCost − workingPartnerTakeHome + ssTaxCost + pensionTaxCost)', note: 'in years someone is retired; debtPmt is every loan, both cars included. With nobody retired it is long-term care costs, plus any living costs pay does not cover during a career break' },
            { f: "LTCG tax = real progressive 0/15/20% tax on the gain the year's taxable sales realise (taxableDrawn × the account's gain share), stacked on the year's ordinary income together with any home-sale gain", note: "settled with the year's other taxes; the gain share starts at your taxable gain % and then follows a cost-basis ledger: growth adds gain, deposits add basis; the state's own tax on that gain is addlStateTax below" },
            { f: 'income tax = the tax a return would show on the year\'s actual income (pre-tax withdrawals, RMDs, SEPP payments, pension, taxable SS)', note: 'in every year, less the tax that comes out of pay: with someone still working, other income is taxed at the rates above the salary. Withdrawals that pay taxes, penalties and premiums are income too, so each year is redrawn and repriced until they all agree' },
            { f: 'addlStateTax (only under a picked state', note: 'exactly $0 under Custom) = the incremental state income tax on Roth conversions (401(k) ladder and Traditional IRA → Roth), on taxable-account gains, and on a home-sale gain above the §121 exclusion: stateTax(base + amount) − stateTax(base) over the same stacking base the federal slice uses — paid as an extra draw alongside the federal tax. It sits beside the ordinary/SS/LTCG tax columns, never inside them, so an all-in total is ordinaryTax + ltcgTax + ssTax + niit + addlStateTax' },
            { f: "funded, before Social Security = combined portfolio / that year's target (spend + that year's healthcare, Medicare cost from 65, healthcare grown above inflation) / SWR", note: 'the same target and share the Dashboard and FIRE Summary show for today and for the day you retire' },
            { f: 'CoastFIRE milestone: first year before retirement where combined ≥ the retirement-year target before Social Security / (1 + realRet)^(retireAge − age), the same test the Dashboard and Timeline use' },
          ],
          rules: [
            'each year: balances += contributions → deduct draws → × (1 + realRet)',
            'SS starts at the claiming age whether or not that person has retired; claimed while still working it is banked after tax into taxable',
            'pension income starts at its own start age (independent of retiring, same as SS) and is fully taxable — no 85% inclusion break — grown by colaPct as a fraction of general inflation',
            'spending phases and one-time life expenses are unlimited lists; overlapping phases resolve to the first one in list order',
            'HC, insurance/maintenance and LTC grow by their category-inflation excess rate — real cost above general inflation, compounded from today; property tax and mortgage P&I stay flat',
            "pre-Medicare HC is a flat estimate (ACA tab) by default; if a benchmark (SLCSP) premium is set, it is instead priced from that year's actual MAGI against the real 100–400% FPL subsidy schedule — the same schedule the ACA tab uses, applied per year instead of once; the FIRE target is not repriced this way and keeps using the flat estimate, so a plan with only a benchmark premium has a target that leaves pre-Medicare healthcare out",
            "workingPartnerTakeHome (staggered retirement only): the still-working partner's salary, net of their own pre-tax 401k/HSA, IRA contributions and Mega Backdoor, offsets the household need so the portfolio only covers the shortfall — their bonus and RSU are excluded here since those are banked into taxable, not spent",
            'once one partner has retired, income left after the year\'s costs (pay, bridge income, pension, SS) is invested in taxable; while everyone still works, pay you do not plan to save is treated as spent',
            'a career break: with nobody retired, living costs, debts and planned contributions that pay does not cover come out of the portfolio; in other working years they are assumed to be met from pay',
            "IRMAA MAGI = ssOtherIncome + taxableSS (salary/bonus/RSU/pension/bridge income/taxable windfall/Roth conversion + taxable SS), corrected same-year for what the year's own withdrawals realize: the gain share of a taxable draw, pre-tax draws and the RMD; the surcharge is priced from this figure two rows earlier (Medicare's 2-year lookback, on the lookback year's filing-status ranges; the first years, the retirement year and the year after, and the two years after a partner's death use their own), and the standalone ACA capital-gains estimate input is not included",
            'required distributions and 72(t) payments pay the year\'s spending first, whatever the draw order; what is left over is reinvested in taxable',
            'draw waterfall: taxable → 401k/Traditional IRA → Roth → HSA  (tax-efficient order; pre-tax first when retirementPretaxFirst is on)',
          ],
          traces: ['portfolioAtRetirement', 'portfolioAt90'],
        },
        drivenBy: 'All inputs — every field in the Inputs tab feeds this simulation; also uses the LTCG breakpoints (updated with each app release) and the taxable account\'s cost basis (seeded from the taxable gain %, default 50%; growth adds gain, deposits add basis, and each sale realises the current gain share at real progressive LTCG rates)',
        useWhen: 'Reading the full story of your financial life, or auditing a specific year.',
      },
      {
        icon: '⊕', name: 'FIRE Summary', id: 'fire',
        plain: "The main answer to \"do I have enough to retire?\": whether the plan lasts, and how much of your FIRE target you have.",
        purpose: 'The definitive FIRE readiness report. It puts the success rate first, then the portfolio against the FIRE target today and at retirement, before Social Security. A separate block shows what the target comes to after Social Security: the need once Social Security and Medicare have started, plus the years before that. It also shows your retirement income before and after Social Security, whether the household has reached CoastFIRE, and how the answer changes if you spent more or less.',
        metrics: [
          'Plan success rate, and whether it clears the 85% bar',
          'Your FIRE target today and at retirement, before Social Security',
          'Funded today and at retirement, against those targets, and the amount above or still needed today',
          'What the target comes to after Social Security, split into the steady-state need and the years before Social Security and Medicare',
          'Today’s target before Social Security, which the growth charts and the Projection table use',
          'Portfolio at retirement (held the day Person 1 retires, before that year\'s withdrawals) and at age 90',
          'Can retire at: the earliest age that reaches 85% success, with its own plan success rate',
          'Yearly need before Social Security, and yearly draw after it',
          'CoastFIRE number, before Social Security, and whether it is reached',
          'If you spent more or less (LeanFIRE, BaristaFIRE, ChubbyFIRE, FatFIRE): each level’s spending a year, target today before Social Security, share funded today and the age it can retire at',
          'Two other targets, half of yours (Flamingo FIRE) and a lower withdrawal rate (Conservative FIRE), and when the portfolio reaches them',
          'What one more year of work adds, in growth and contributions, while Person 1 is still working',
        ],
        calc: {
          formulas: [
            { f: 'can retire at = calcEarliestFIREMC(inputs)', note: 'the earliest retirement age whose plan success rate is at least 85% (10,000 runs per age on the same seed and "success" definition as the plan success rate). Found by bisecting up from the average-return survival age (calcEarliestFIRE), which is only a lower bound because it ignores bad-sequence risk. The Dashboard\'s plan success rate is the same simulation at your planned age (also 10,000 runs).' },
            { f: 'target today, before Social Security = (spend + healthcare) / SWR', note: "what you'd need if SS paid you $0. Healthcare is the Medicare cost from 65." },
            { f: 'steady-state target = (spend + Medicare − SS + ssTaxCost) / SWR', note: "assumes you're already at steady state: both on Medicare and both collecting Social Security, at the share still paid when a benefit cut is set." },
            { f: 'ssTaxCost = 0.85 × SS × effectiveTaxRate', note: "SS is 85% taxable, so the portfolio has to cover that tax too, not just net spend. In a picked state that exempts Social Security, the rate drops its state share (federal + FICA share only), so the target no longer depends on that state's brackets; where the state taxes SS, it keeps the same accumulation-year state share it always carried." },
            { f: 'target after Social Security = steady-state target + bridge premium', note: 'a separate line, not used for any funded figure; the steady state alone may be years away when you stop work.' },
            { f: "bridge premium = Σ (this-bridge-year draw − steady-state draw) / (1 + realRet)^t, summed year by year from retirement (or from today once Person 1 has retired) for as long as that year's draw exceeds steady state", note: "driven by paying ACA-era healthcare before Medicare eligibility (65) and by not yet collecting Social Security before each partner's own claiming age. Retiring earlier lengthens the bridge and raises this number; retiring at/after both Medicare and SS age gives a bridge premium of $0. Someone already retired is charged only for the years still ahead." },
            { f: 'funded = portfolio / FIRE target for that year', note: 'FIRE target = (spend + that year’s healthcare) / SWR, with no Social Security in it' },
            { f: 'CoastFIRE number = retirement-year FIRE target before Social Security / (1 + realRet) ^ (retireAge − age)' },
            { f: 'yearly need before Social Security = spend + ACA healthcare  (100% from portfolio)' },
            { f: 'yearly draw after Social Security = max(0, spend + Medicare − SS + ssTaxCost)  (SS offsets portfolio need, net of SS tax cost)' },
            { label: 'Spending level targets', f: 'level target = FIRE target today, at that level’s spend or withdrawal rate', note: 'Worked out the same way as your plan’s own target, before Social Security. Healthcare is the same at every level.', table: { head: ['Level', 'What changes'], rows: [['Lean', '60% of spend'], ['Barista', 'spend − $20k part-time income'], ['Chubby', '150% of spend'], ['Fat', '200% of spend'], ['Conservative', 'withdrawal rate of 3%, or yours if lower'], ['Flamingo', 'half of your own target']] } },
          ],
          rules: [
            'Every funded figure and the CoastFIRE number are measured against the target before Social Security. The one after it is lower and is listed for reference.',
            'The age beside the Lean, Barista, Chubby and Fat levels is the earliest retirement age that clears the same 85% bar as your own, run at that level’s spending. The funded share only compares today’s portfolio with that level’s target.',
            'Flamingo and Conservative change the target, not the spending. Their date is the first year the projection covers the target, with no market test.',
            'The ages beside the levels use assumed returns, whatever the Returns setting is.',
          ],
          traces: ['fundedNow', 'surplusNow', 'bridgeTarget', 'ssTarget', 'fireTarget', 'planSuccess'],
        },
        drivenBy: 'Annual spend, SWR, return rates, inflation, retirement ages, life expectancy, account balances, salaries, SS benefits (both partners), SS claiming ages, ACA & Medicare costs',
        useWhen: 'Answering "do we have enough?" with a complete income breakdown, and seeing what the target is made of.',
      },
      {
        icon: '⇢', name: 'CoastFIRE', id: 'coast',
        plain: "Tells you whether you could stop saving today and still reach your retirement target through investment growth alone.",
        purpose: 'Answers the question: "If we stopped contributing today, would compound growth alone get us to FIRE by retirement?" Shows the exact dollar amount needed now to coast, and by how much you\'re ahead or behind that threshold. It no longer applies once Person 1 has retired.',
        metrics: [
          'Progress to CoastFIRE: today’s portfolio as a share of the CoastFIRE number, and about how many years until you reach it',
          'CoastFIRE number for the household',
          'Portfolio against the CoastFIRE number: the amount above it or still needed',
          'Portfolio against the CoastFIRE number at each age, as a chart (Show data lists the values)',
        ],
        calc: {
          formulas: [
            { f: "CoastFIRE number = retirement-year target before Social Security (spend + that year's healthcare, grown above inflation) / SWR, / (1 + realRet) ^ (retireAge − currentAge)" },
            { f: 'realRet = (1 + returnAccum) / (1 + inflation) − 1' },
            { f: 'reached: portfolio today ≥ CoastFIRE number' },
            { f: 'above it / still needed = portfolio − CoastFIRE number' },
            { f: 'years to CoastFIRE = first age before retirement where the projected portfolio ≥ that age’s CoastFIRE number − age today', note: 'contributions carry on until then' },
          ],
          rules: [
            'chart: the CoastFIRE number at each age is compared with the portfolio projected for that same age, not with today\'s balance',
          ],
          traces: ['coastFire', 'coastProgress'],
        },
        drivenBy: 'Annual spend, SWR, accumulation return, inflation, ages, retirement ages, account balances (all accounts, both partners), ACA healthcare costs, Social Security',
        useWhen: 'Evaluating whether you could reduce savings rate or take a career break.',
      },
      {
        icon: '⚖', name: 'What-If Scenarios', id: 'scenarios',
        plain: "Tests how your plan changes if you retire a few years earlier or later, and which of your assumptions matter most.",
        purpose: 'Runs five side-by-side what-if retirement ages (your target, ±2 years, ±5 years) so you can see the dollar cost of retiring early vs. the gain from working longer — including the impact on Social Security and healthcare. Below that, a tornado chart moves each assumption down and up on its own and ranks which ones change your plan the most.',
        metrics: [
          'Plan success rate at each retirement age, worked out like the Dashboard\'s with your partner\'s retirement age left as planned',
          'Portfolio at each retirement age, and the share of the FIRE target at that age, before Social Security, it covers',
          'Yearly need before Social Security and yearly draw after it, per scenario',
          'Portfolio at age 90 per scenario',
          'CoastFIRE status today for each scenario',
          'Tornado: for each assumption, the plan success rate, the age you can retire at or the portfolio at retirement with it moved down and up, against your plan\'s own value',
        ],
        calc: {
          formulas: [
            { f: 'funded = portfolio at retirement / FIRE target at that age, before Social Security', note: 'each scenario gets its own target, since healthcare differs with the age it starts at' },
            { f: 'over or under = portfolio − that target' },
            { f: "yearly need before Social Security = spend + ACA healthcare at that retirement age (a turned-off partner's healthcare is left out)" },
            { f: 'yearly draw after Social Security = max(0, spend + Medicare − SS + ssTaxCost)', note: 'steady-state Medicare-era figure' },
            { f: "CoastFIRE today = portfolio today ≥ CoastFIRE number for that scenario's retire age", note: "the same CoastFIRE number the Dashboard uses (that retirement year's target before Social Security, discounted)" },
          ],
          rules: [
            'runs full calcProjection() at retireAge −5, −2, 0, +2, +5',
            'tornado: moves one assumption at a time with everything else held at your plan, then re-measures the chosen result; swings are inflation, investment return and healthcare cost growth ±1 pt, return volatility ±3 pts, spending and salary ±10%, retirement and Social Security claim age ±2 yrs (the benefit is restated for the new claim age, and a claim never moves to an age already passed), life expectancy ±5 yrs',
            'every tornado run uses the same random draws and 10,000 paths as the Dashboard, so the baseline equals the Dashboard figure and a bar reflects the input, not luck',
            'a bar is red where the change makes the result worse and green where it makes it better; an assumption that changes nothing, or does not apply (already retired, partner off), is listed under the chart instead of drawn',
          ],
        },
        drivenBy: 'Retirement ages (P1 & P2), life expectancy, annual spend, SWR, return rates, inflation, account balances, salaries, SS benefits, SS claiming ages, ACA & Medicare costs; runs full projection at five retirement age offsets, and a Monte Carlo or earliest-age search per tornado bar',
        useWhen: 'Deciding whether 5 more years of work makes a meaningful difference, or finding which assumption deserves a second look.',
      },
      {
        icon: '⇅', name: 'Bull / Bear', id: 'bullbear',
        plain: "Stress-tests your plan against a strong market and a weak one, so you see the good and bad cases and not just the average.",
        purpose: 'Side-by-side stress test of your base-case plan against a bull market and a bear market. The bull case boosts your portfolio 10% and raises forward return assumptions (9% accumulation / 6% retirement); the bear case applies a 20% correction and lowers them (5% accumulation / 4% retirement). All three scenarios run a full Monte Carlo alongside the deterministic projection so you can compare plan success rates, not just average outcomes.',
        metrics: [
          'Base, bull, and bear portfolio balances today',
          'Plan success rate per scenario (10,000 runs each)',
          'Years to FIRE and delta vs. base case',
          'Funded today and at retirement per scenario, against the FIRE target before Social Security (the same one the Dashboard uses)',
          'The target itself under each case, since lower returns make the years before Social Security cost more',
        ],
        calc: {
          formulas: [
            { f: 'bull assets = each account balance × 1.10' },
            { f: 'bear assets = each account balance × 0.80' },
            { f: 'bull: returnAccum = 9%, returnRetire = 6%, returnStdDev = 12%' },
            { f: 'bear: returnAccum = 5%, returnRetire = 4%, returnStdDev = 18%' },
            { f: 'yearsToFIRE delta = scenarioYears − baseYears; each is the first projection year the portfolio covers that year’s FIRE target before Social Security' },
          ],
          rules: [
            'the plan success rates follow the top-bar Returns setting; on historical returns your return and volatility inputs only drive growth until retirement, so the cases differ mainly by their starting balance shock, and Show both gives ranges',
            'runs calcProjection() + calcMonteCarlo(10000) independently per scenario',
          ],
        },
        drivenBy: 'All portfolio balances (p1 & p2: pre-tax [401k + Traditional IRA], Roth, taxable, HSA), accumulation & retirement return rates, return std deviation, inflation, retirement ages, life expectancy, annual spend, SWR, SS benefits & claiming ages, ACA & Medicare costs',
        useWhen: 'Stress-testing your plan under extreme market scenarios to see how resilient your FIRE timeline is.',
      },
      {
        icon: '⇌', name: 'Compare Scenarios', id: 'compare',
        plain: "Puts two or three plans side by side, such as retiring at 55 in Texas versus 60 in California, to show which does better.",
        purpose: 'Lines up two or three plans side by side and shows which parts of each are ahead. Pick from your saved scenarios and the current plan, which is compared as it stands and is not saved. Unlike the What-If Scenarios tab (which varies the current inputs), this compares whole plans — e.g. "Retire 55 in Texas" vs. "Retire 60 in California". The rows are grouped into Safety, Timing, Funding, Spending, Taxes & health and Legacy; the plan that is ahead on each row is tinted and named in the Ahead column. There is no overall winner. Also shows a portfolio-value-over-time chart, the specific inputs that differ, and a warning when one selected scenario runs out of money before 90 while another does not.',
        metrics: [
          'Plan success rate, the same with spending guardrails and typical years of spending cuts per scenario (10,000 runs each)',
          'Can retire at (85% success), and the age the target is reached',
          'Funded at retirement and the amount over or under the target, before Social Security, with the portfolio at retirement and at 90',
          'Annual spend, yearly need before Social Security and yearly draw after it',
          'Lifetime taxes on withdrawals, early-withdrawal penalties and lifetime healthcare including IRMAA',
          'Median ending balance from the Monte Carlo run',
          'Per-part tally of the rows each plan leads (never added into one score)',
          'Portfolio value vs. age, one line per selected scenario, with each retirement age marked',
          'Table of every input whose value differs across the selected plans, grouped by Inputs section',
        ],
        calc: {
          formulas: [
            { f: 'ahead = within the tie margin of the best value in the row: 2 percentage points for rates, 1 year for ages, max(1% of the best, $1,000) for dollars. Plans inside the margin are all tinted ("tie")', note: "if every plan is inside it, nobody is ahead. Lower is better for ages, draws, taxes, penalties, healthcare and years of cuts; higher is better for the rest. No leader is named until every plan's result for that row has finished; a failed result is left out" },
            { f: 'lifetime taxes on withdrawals = Σ (ordinaryTax + ltcgTax + ssTax + niit + convTaxCost + iraConvTaxCost + addlStateTax) over calcProjection rows', note: 'convTaxCost and iraConvTaxCost are the federal tax on 401(k) and Traditional IRA conversions; addlStateTax is the extra state tax on conversions and gains (zero under Custom); wage tax and FICA are not included, and IRMAA is counted under healthcare' },
            { f: 'lifetime healthcare = Σ totalHC (ACA and Medicare costs plus the IRMAA surcharge); penalties = Σ earlyWithdrawalPenalty' },
            { f: 'age the target is reached = first projection row where combined portfolio ≥ that year’s FIRE target before Social Security' },
            { f: 'earliest age = calcEarliestFIREMC(scenario)', note: "the earliest retirement age whose plan success rate is at least 85% (10,000 runs per age). It searches each plan's finances and ignores its planned retire age, so two plans that differ only in retire age tie on it" },
            { f: "plan success rate = calcMonteCarlo(scenario, 10000).successRate at each plan's own planned retirement age; median ending balance = the last point of its p50 band" },
          ],
          rules: [
            'each plan: calcScenarios(scenario, [{overrides:{}}])[0] for the outcome bundle',
            'rows marked † (balances, draws, taxes, healthcare, ending balance) scale with spend and retire date, so "ahead" there is a fact, not a verdict; plan inputs such as retire age and annual spend are shown but never scored',
            'The run-out-before-90 warning is checked for every pair of selected scenarios',
          ],
        },
        drivenBy: 'The current plan and your saved scenarios, two or three at a time (a scenario saved in an earlier year gets an "older" badge: its ages are recomputed to today but its balances and tax year stay as saved); each runs a full projection and a Monte Carlo seeded identically, so any survival-rate gap comes from the inputs rather than the draw. All FireInputs feed the outcomes; the inputs-that-differ table covers every field on the Inputs tab except names.',
        useWhen: 'Choosing between two or three concrete alternatives, or checking an edited plan against the scenario it came from, and seeing which parts of each plan (safety, timing, funding, spending, taxes) come out ahead.',
      },
      {
        icon: '⇆', name: 'Change Attribution', id: 'attribution', navTab: 'compare',
        plain: 'Why two saved plans differ: how much of the gap in one number comes from each part of the plan you changed.',
        purpose: 'The "Why these differ" card on the Compare tab takes plan A and plan B and splits the difference in one metric (portfolio at age 90, portfolio at retirement, lifetime taxes or plan success rate) into a share for each Inputs section that changed. The shares always add up to the whole difference, so you can see, for example, that retiring three years earlier accounts for most of a lower balance at 90 and a higher return assumption for the rest.',
        metrics: [
          'One bar per changed Inputs section, largest first, green where the change helps the metric and red where it hurts',
          'The total change in the metric, and the two plans\' values',
          'Change in the age you can retire at, as a total only',
        ],
        calc: {
          formulas: [
            { label: 'Shapley share of group i', f: 'share(i) = Σ over subsets S without i [ |S|! (k − |S| − 1)! ⁄ k! × (v(S ∪ {i}) − v(S)) ]', where: [['k', 'the number of Inputs sections that differ'], ['v(S)', 'the metric for plan A with the sections in S taken from plan B']], note: 'The shares sum exactly to v(all) − v(none), the full difference between the plans.' },
          ],
          rules: [
            'Up to 8 changed sections are computed exactly. With more, the share is an average over 64 random orders of the changes, labelled approximate with its margin; with more than 16, the card splits by the top-level Inputs groups instead.',
            'The yearly tax-law figures count as one group of their own. Rates the app derives from other inputs are recomputed for every mix, so they never count as a change.',
            'Plan success rate uses the same 10,000 paths and fixed seed as the Compare table, on the plans\' return model, so its A and B rates match the table; when the two plans use different models it uses Assumed returns. Taxes are computed on the average-return path.',
            'The age you can retire at moves in whole years, which can\'t be split fairly, so only its total change is shown.',
          ],
          limits: [
            'When the changes interact (one-at-a-time effects differ from the total by more than 20%), each share includes part of their combined effect; the card says so.',
          ],
        },
        drivenBy: 'The two plans being compared and the metric picked.',
        useWhen: 'You have two versions of a plan and want to know which changes made the difference.',
      },
      {
        icon: '⚑', name: 'Timeline', id: 'timeline',
        plain: "All the key ages in your plan on one line: when you could retire, when Social Security starts, and when required withdrawals begin.",
        purpose: 'Every milestone in your plan on one horizontal spine — CoastFIRE, the age you can retire at (85% success), planned retirement, the age your portfolio is actually funded, Social Security claiming, and RMD start — instead of hunting for each date across separate tabs. A larger, clickable version of the milestone strip on the Dashboard, reachable from the sidebar\'s FIRE Readiness group or via the "View full timeline" link on the Dashboard\'s FIRE Milestone Timeline card.',
        metrics: [
          'CoastFIRE age, the age you can retire at (85% success), planned retirement age, and FIRE-funded age',
          'Social Security claiming age per person',
          'RMD start age per person (73 or 75 depending on birth year)',
          'Milestones at the same age share one dot; every label has its own row',
          'A scrollable list view of every milestone with a "View →" link into the tab that explains it',
        ],
        calc: {
          formulas: [
          ],
          rules: [
            'CoastFIRE, can-retire and FIRE-funded ages: same calcProjection and calcEarliestFIREMC results as the Dashboard',
            "SS claiming milestone: FireInputs.p1SSAge / p2SSAge, shown only when that person's SS benefit is non-zero",
            "RMD milestone: rmdStartAge(birthYear) — SECURE / SECURE 2.0: born 1960+ → 75, born 1951–1959 → 73, born 1950 or earlier → 72. Reads the stored birth year directly rather than approximating one from age, so it's correct year-round, not just after that year's birthday",
            'P2 milestones are expressed as the equivalent P1 age, so every marker sits on one shared age axis',
          ],
        },
        drivenBy: "Each person's current age, retirement age, Social Security benefit and claiming age, and birth year — plus the same for a partner when enabled. The CoastFIRE and can-retire inputs match the Dashboard.",
        useWhen: 'Getting the shape of your whole plan at a glance, or jumping straight from a milestone to the tab that computes it.',
      },
    ],
  },
  {
    label: 'Tax-Advantaged Accounts', icon: '⬆',
    tabs: [
      {
        icon: '⬆', name: 'Contributions', id: 'contrib',
        plain: "A grid showing how much you would have at retirement at different savings rates, so you can find the least you need to save.",
        purpose: 'A matrix showing what your combined portfolio would be at retirement across 8 contribution rates (2%–20%) and three retirement age scenarios. Helps you find the minimum contribution rate that hits your FIRE target.',
        metrics: [
          'Portfolio at retirement per contribution rate',
          'Three retirement age comparison (−5, base, +5), leaving out ages before today',
          'Current contribution rate highlighted',
          'Heatmap visualization — cell shading (greener = larger portfolio) across the full rate × retirement-age matrix',
        ],
        calc: {
          formulas: [
            { f: 'annual 401k = min(salary × rate, IRS limit)' },
            { f: 'result = combined portfolio at each retirement age' },
          ],
          rules: [
            'sweeps 8 contribution rates: 2%, 5%, 8%, 10%, 12%, 15%, 18%, 20%, plus your own if it is not one of them',
            'runs full calcProjection() per rate × 3 retirement ages',
            'employer match always added on top: salary × matchPct',
          ],
        },
        drivenBy: 'Salaries, current contribution rates, employer match, IRS 401k limits, return rates, inflation, retirement ages, life expectancy, account balances; sweeps 8 contribution rates × 3 retirement age scenarios via full projection',
        useWhen: 'Finding the contribution rate that achieves FIRE on your timeline.',
      },
      {
        icon: '⛃', name: 'Traditional IRA & Backdoor Roth', id: 'tradira', navTab: 'inputs',
        plain: "Explains how a regular (Traditional) IRA works and how the \"backdoor Roth\" lets high earners still get money into a Roth account.",
        purpose: `A standalone Traditional IRA — separate from a 401(k)/403(b) — shares one combined annual contribution limit with Roth IRA. High earners phased out of Roth still have that same room available as a Traditional contribution; whether it's deductible depends on workplace-plan coverage and a separate income phase-out. Converting nondeductible (already-taxed) dollars to Roth (a \"backdoor Roth\") is the classic way around the Roth income limit. A cumulative nondeductible-basis figure (Form 8606) makes sure only the pre-tax share of any conversion or withdrawal is taxed. The balance is entered in ${inputsPath('balances')}, contributions in ${inputsPath('iras')}, and basis in ${inputsPath('ira-basis')}.`,
        metrics: [
          'Traditional IRA balance and annual contribution, per person',
          'Workplace-plan coverage toggle and cumulative nondeductible basis (Form 8606)',
          'Annual Traditional IRA → Roth IRA conversion amount',
          'RMDs — computed and forced independently of a 401(k)\'s own RMD',
          'IRA-specific early-withdrawal-penalty exceptions (first-time homebuyer, higher education, medical, health insurance while unemployed) and the shared 72(t) SEPP source account selector',
        ],
        calc: {
          formulas: [
            { f: 'combined limit room: tradRoom = irsIraLimit + irsIraCatchupLimit (age 50+) − Roth room your own Roth contribution actually used', note: 'whatever the Roth phase-out excludes stays available as Traditional' },
            { f: 'pro-rata conversion (Form 8606): taxFree = converted × (basis ÷ all IRA balances, including SEP and SIMPLE) just before the conversion; taxable = converted − taxFree; remaining basis −= taxFree' },
          ],
          rules: [
            'deductibility (Pub 590-A), independent of the room split above: not covered by a workplace plan → fully deductible at any income; covered → deductible room shrinks linearly across the deduction phase-out band (reduction rounded down to the next $10, never below $200 until fully phased out), $0 above it',
            'a 100%-basis conversion (backdoor Roth) is entirely tax-free: taxFree = converted, taxable = $0',
            'once you pick a state, a taxable conversion also carries incremental state tax (stateTax(base + taxable) − stateTax(base), stacked person 1 then person 2 on other income) — paid from the same draw as the federal cost and reported in addlStateTax; nil under Custom',
            'the taxable part counts toward ACA income and IRMAA MAGI like a 401(k) conversion, and its federal tax is in the Withdrawal Sequencing chart and in lifetime taxes',
            'it repeats every year from next year until the IRA is empty; only the 401(k) conversions have start and stop ages',
            'every other distribution (waterfall draw, SEPP, RMD) is pro-rated the same way — only the taxable share feeds ordinary income, MAGI, and the 10% penalty base',
            'early withdrawal before 59½: 10% penalty on the taxable share, minus first-time-homebuyer/education/medical/unemployed-health-insurance exception amounts — while a 72(t) SEPP series is designated against this account, only the series itself is exempt; anything else drawn from it before 59½ is penalised',
            'RMD divisor is the same age-indexed IRS Uniform Lifetime Table figure a 401(k) uses — only the family-pooling rule differs',
          ],
        },
        drivenBy: `Traditional IRA balance (${inputsPath('balances')}); basis — ${inputsPath('ira-basis')}; contribution/conversion amounts and workplace-plan coverage (${inputsPath('iras')}); early-withdrawal-exception amounts — ${inputsPath('ira-exceptions')}; the combined IRA contribution limit and its age-50+ catch-up — ${inputsPath('irs-limits')}; Roth phase-out thresholds and IRA deduction phase-out bands (updated with each app release); which account a 72(t) SEPP series draws from, if enabled — ${inputsPath('sepp')}`,
        useWhen: "You hold — or want to model — a standalone Traditional IRA, are phased out of direct Roth contributions and considering a backdoor Roth, or want a 72(t) SEPP series to draw from an IRA instead of a 401(k).",
      },
      {
        icon: '⚕', name: 'HSA Real Tax Treatment', id: 'hsa', navTab: 'inputs',
        plain: "How a Health Savings Account (HSA) is taxed: money goes in tax-free, and comes out tax-free when it pays for medical costs.",
        purpose: `A Health Savings Account's real IRS tax treatment: a genuine contribution limit shared between spouses under family HDHP coverage (not an independent limit each), and a withdrawal split into a medical share (always tax- and penalty-free, at any age) and a non-medical share (ordinary income always, plus a 20% penalty before age 65). Coverage type and each person's expected annual qualified-medical spend are entered in ${inputsPath('hsa')}.`,
        metrics: [
          'Household HDHP coverage type (self-only vs. family) — governs both spouses\' HSAs, since the family limit is shared',
          "Each person's qualified-medical-spend input — the dollar threshold that splits an HSA withdrawal into medical vs. non-medical",
          `HSA self-only / family contribution limits and the age-55+ catch-up — ${inputsPath('irs-limits')}`,
        ],
        calc: {
          formulas: [
            { f: "withdrawal split (a threshold, not tradIra's pro-rata basis fraction): medical = min(distributed, qualifiedMedicalSpend); nonMedical = distributed − medical", note: 'a household drawing less than its qualified-medical input in a year shows $0 non-medical, not a scaled-down fraction of the input' },
          ],
          rules: [
            "contribution ceiling: self-only coverage — each spouse independently capped at selfLimit + their own catch-up (never pooled); family coverage — one shared pool (familyLimit) split however the couple requests it, plus each spouse's own catch-up, which can never be contributed to the other spouse's HSA",
            "a 55+/55+ family couple's combined ceiling is familyLimit + 1,000 + 1,000 (e.g. $11,000 for 2027) — not familyLimit × 2 or 2 × (familyLimit + catch-up)",
            'medical share: never taxed, never penalized, at any age',
            'from 65, premiums for Medicare Part B, Part D and Medicare Advantage are medical spending; Medigap premiums are not',
            'non-medical share, before age 65: ordinary income tax + a 20% penalty (double the standard 10% used elsewhere, and gated on age 65 — Medicare eligibility — not the standard 59½)',
            'non-medical share, at/after 65: ordinary income tax only, no penalty',
            'non-medical share feeds ordinary income and (same-year) ACA/IRMAA MAGI and SS provisional income, exactly like a Traditional IRA distribution; the medical share feeds none of those, at any age',
            'HSA has no RMDs, at any age — unaffected by this real tax treatment',
          ],
        },
        drivenBy: `Household HDHP coverage type, each person's qualified-medical-spend input and employee/employer contributions (${inputsPath('hsa')}); HSA balance (${inputsPath('balances')}); HSA self-only/family limits and catch-up — ${inputsPath('irs-limits')}`,
        useWhen: "You're using an HSA as a long-term investment account (the \"shoebox\" FIRE strategy — save receipts, reimburse tax-free decades later) rather than spending it down on current medical costs, and want an accurate projection of what a withdrawal actually costs before vs. after 65.",
      },
      {
        icon: '⛨', name: '457(b) Governmental Plan', id: '457b', navTab: 'inputs',
        plain: "A retirement plan for some government and nonprofit employees, whose big advantage is that you can withdraw early without the usual 10% penalty.",
        purpose: `A governmental 457(b)'s two defining traits: its contribution room stacks independently alongside a 401(k)/403(b) in the same year (not a shared elective-deferral limit), and — its single biggest FIRE-relevant advantage — no 10% early-withdrawal penalty at any age. In the plan's final three years before its own Normal Retirement Age, a special catch-up (up to double the standard limit, based on your own historical underutilized room) can apply in lieu of the standard age-50+ catch-up. Entered in ${inputsPath('workplace')} alongside your 401(k), with the balance in ${inputsPath('balances')} (these fields appear once you use them; Show more fields).`,
        metrics: [
          `457(b) balance and contribution rate, per person (${inputsPath('balances')} and ${inputsPath('workplace')})`,
          "Plan Normal Retirement Age and cumulative underutilized deferral room — anchor the final-three-years special catch-up",
          'RMDs — computed and forced independently of a 401(k)\'s own RMD (same employer-plan family, but each plan satisfies its own requirement)',
          'No early-withdrawal penalty at any age — drawn ahead of a 401(k)/Traditional IRA in retirement to avoid a penalty on an otherwise-identical pre-tax dollar',
        ],
        calc: {
          formulas: [
            { f: 'in that window, in lieu of (not stacked with) the standard catch-up tiers: ceiling = min(2 × irs401kLimit, irs401kLimit + your underutilized room)' },
            { f: 'worked example: NRA 65, $30,000 room, age 62 → min(2 × $25,500, $25,500 + $30,000) = $51,000, not $25,500 + $11,750 = $37,250 (ages 60–63) or + $8,500 (ages 50–59)' },
          ],
          rules: [
            'standard-years limit: same base, age-50+ catch-up, and age-60–63 super catch-up tiers as a 401(k) (irs401kLimit/irs401kCatchupLimit/irs401kSuperCatchupLimit) — no separate 457(b) limit fields exist. The super catch-up replaces, not stacks with, the standard catch-up, same as the 401(k) itself',
            "final-three-years window: the 3 years ending immediately before the year you reach your plan's Normal Retirement Age",
            'in those three years you get the larger of the standard catch-up and this special one, so a $0 underutilized-room figure (the default) leaves just the standard age-50+ and ages-60–63 catch-up until you enter your real figure',
            "contribution room is fully independent of the 401(k)/403(b) limit — maxing both in the same year gets both ceilings' full sum",
            'early withdrawal, any age: $0 penalty — ordinary income tax still applies, same as a 401(k)/Traditional IRA distribution',
            'draw order: ahead of a 401(k)/Traditional IRA in both the retirement waterfall and a liquidity draw (conversion tax cost, home down payment) — same after-tax outcome once both are past 59½, but avoids a real 10% cost before then',
          ],
        },
        drivenBy: `Your 457(b) balance (${inputsPath('balances')}) and contribution rate (${inputsPath('workplace')}); your plan's Normal Retirement Age and your historical underutilized room; the 401(k) limit and the age-50+/ages-60-63 catch-ups it shares — ${inputsPath('irs-limits')}`,
        useWhen: "You have a governmental 457(b) (common for public-sector employees) alongside a 401(k)/403(b), are within three years of your plan's Normal Retirement Age and have historical unused deferral room to claim, or are planning a pre-59½ withdrawal and want to avoid the standard 401(k)/IRA penalty.",
      },
      {
        icon: '🧰', name: 'Self-Employed Plans (Solo 401(k) / SEP-IRA / SIMPLE IRA)', id: 'selfemployed', navTab: 'inputs',
        plain: "Retirement accounts for people who work for themselves (Solo 401(k), SEP-IRA, SIMPLE IRA), with limits based on your business profit rather than a salary.",
        purpose: `Three retirement plans for self-employment income, each with its own contribution mechanics computed on net self-employment earnings — never salary. Solo 401(k) combines an employee elective deferral with an employer profit-sharing contribution; SEP-IRA is employer-only, computed on comp-capped earnings; SIMPLE IRA has its own deferral limit, a required employer contribution, and a 2-year early-withdrawal penalty window. Net self-employment earnings are entered in ${inputsPath('self-employment')}; the plans themselves in ${inputsPath('self-employed-plans')}.`,
        metrics: [
          `Net self-employment earnings, shared compensation basis for all three plans (${inputsPath('self-employment')})`,
          "Solo 401(k) elective deferral rate; employer contribution, % of net earnings, for a Solo 401(k) or SEP-IRA; SIMPLE IRA elective deferral ($) and mandatory employer contribution rate; SEP-IRA has no employee-deferral field at all",
          'SIMPLE IRA first-contribution year — anchors the 2-year 25%-penalty window',
          'RMDs — Solo 401(k) joins the employer-plan family (independent of trad401k/457b); SEP-IRA and SIMPLE IRA join the IRA family (pooled with Traditional IRA into one combined RMD)',
        ],
        calc: {
          formulas: [
            { f: 'worked example: 52-year-old, $300,000 net SE earnings → $25,500 deferral + $8,500 catch-up + $60,000 (20% × $300,000) profit-sharing = $94,000 uncapped, clamped to $83,500 ($75,000 + $8,500) by §415(c) plus catch-up' },
            { f: 'worked example: $400,000 net SE earnings → capped at $375,000 by the comp limit → 20% × $375,000 = $75,000 → also equals (and is capped by) §415(c) → $75,000 final' },
            { f: 'worked example: 61-year-old → $17,500 + $5,250 = $22,750 deferral cap; 3% mandatory employer contribution on $80,000 of net SE earnings adds $2,400' },
          ],
          rules: [
            'Your earnings fund one plan, chosen from what you enter: a SIMPLE IRA deferral, else a Solo 401(k) deferral rate or balance, else a SEP-IRA balance, else a SIMPLE IRA balance. With none of those, nothing is contributed',
            'Solo 401(k): employee elective deferral, capped at the standard 401k limit (eff401kLimit — same irs401kLimit/catch-up figures as a regular 401(k)), plus employer profit-sharing at the share of net SE earnings you enter (20% by default, which is also the most allowed; 0% for none) — combined total clamped by the §415(c) limit plus catch-up headroom and never more than 100% of net SE earnings (§415(c)(1)(B))',
            'SEP-IRA: the employer share you enter (20% by default, 0–20%) of net SE earnings, limited to the §401(a)(17) compensation limit at the 25% plan rate ($93,750 in 2027), then capped by §415(c) — not 25% of net earnings',
            "SIMPLE IRA: base deferral limit + age-appropriate catch-up — ages 60–63 get a higher catch-up that REPLACES (not stacks with) the standard age-50+ catch-up, same rule a 401(k)'s own age-60–63 super catch-up follows",
            "SIMPLE IRA early-withdrawal penalty: 25% within the account's first two years of participation (from its first-contribution-year input), 10% after — layered on the same age-59½ exemption every other pre-tax kind uses",
            'worked example: a $10,000 SIMPLE withdrawal at 45 incurs $2,500 (25%) inside the first two years, $1,000 (10%) after',
            'all three distributions feed ordinary income and therefore ACA MAGI, IRMAA MAGI, and SS provisional income, same as a Traditional IRA',
          ],
        },
        drivenBy: `Your net self-employment earnings (${inputsPath('self-employment')}); Solo 401(k) elective-deferral rate, SIMPLE IRA contribution, employer match rate, and first-contribution year — ${inputsPath('self-employed-plans')}; Solo 401(k), SEP-IRA, and SIMPLE IRA balances (${inputsPath('balances')}); the SIMPLE IRA base limit and its catch-ups, and the §401(a)(17) compensation limit — ${inputsPath('irs-limits')}, updated with each app release`,
        useWhen: "You're self-employed (sole proprietor, freelancer, small business owner) and want to model retirement contributions from your business earnings separately from any W-2 salary — including the higher Solo 401(k)/SEP-IRA ceilings a side business can unlock, or a SIMPLE IRA's required employer contribution and shorter penalty-free-withdrawal ramp.",
      },
      {
        icon: '🗓', name: 'Non-Qualified Deferred Comp (NQDC)', id: 'nqdc', navTab: 'inputs',
        plain: "Non-qualified deferred compensation is pay your employer holds back and pays out later, on a date you lock in ahead of time.",
        purpose: `An unlimited list of deferral elections per person, each with its own deferred amount and a fixed calendar-year payout — the real IRC §409A constraint: no IRS contribution limit, no early access, and no schedule change once elected. Modeled the same way as a pension or windfall (a per-year income term, not a balance the waterfall draws from) rather than joining the account-kind registry every other kind in this app uses. Entered per person in ${inputsPath('inherited')}, alongside inherited IRAs.`,
        metrics: [
          `Each election's label, deferred amount, and payout year — ${inputsPath('inherited')}`,
          'Scheduled payment this year, per person, and combined — $0 in every year except an election\'s own payout year',
          'No balance, no RMD, no early-withdrawal penalty — there is nothing to draw down or exempt',
        ],
        calc: {
          formulas: [
            { f: "nqdcPaymentForYear(deferrals, year) = the sum of every election whose payoutYear equals the current row's calendar year, ÷ (1 + inflation)^years from today", note: 'an exact-year match, not an age-gated ongoing payment like a pension; the amount is fixed when elected, so inflation shrinks it in today\'s dollars' },
          ],
          rules: [
            "never touched by the retirement withdrawal waterfall: the payment is added directly to the same ordinary-income total a pension's payment feeds, not drawn from any balance map",
            "fully taxable ordinary income in its payout year, same treatment as pension income — netted into netDraw with its own tax cost the same way pensionTaxCost is, and banked into the earner's own taxable account if claimed before either partner has retired",
            'feeds ordinary income and therefore ACA MAGI, IRMAA MAGI, SS provisional income, and NIIT MAGI in exactly its payout year — and none of the five in any other year, since the amount itself is $0 outside that year',
            'no contribution limit, no vesting/forfeiture modeling — deferred amounts are assumed fully vested once contributed',
          ],
        },
        drivenBy: `Each partner\'s list of deferred-comp elections — a label, deferred amount, and fixed payout year per election — ${inputsPath('inherited')}`,
        useWhen: "You (or your spouse) have an executive deferred-compensation plan with a fixed, already-elected payout schedule — model each scheduled distribution as its own election so it lands as ordinary income in exactly the right year, independent of how your other retirement accounts are drawn down that year.",
      },
      {
        icon: '⚱️', name: 'Inherited IRA', id: 'inheritedira', navTab: 'inputs',
        plain: "A retirement account you inherited, which the IRS requires you to empty on a set schedule whether or not you need the money.",
        purpose: `An unlimited list of inherited retirement accounts per person, each with its own tracked, compounding balance and a legally forced distribution schedule the beneficiary has no discretion over — the real IRC §401(a)(9) constraint. Two distribution regimes: the SECURE Act's 10-year rule (most non-spouse beneficiaries) or eligible-designated-beneficiary (EDB) stretch treatment (spouse, minor child, disabled/chronically-ill beneficiary, or a beneficiary less than 10 years younger). Modeled like NQDC — a per-year term summed directly into the same income accumulator, bypassing the retirement withdrawal waterfall entirely — but with its own balance layered on top, since real inherited money compounds and depletes over the run the way a flat NQDC election never does. Entered per person in ${inputsPath('inherited')}, alongside deferred comp.`,
        metrics: [
          `Each entry's label, current balance, decedent's death year, source type (traditional/Roth), rule (10-year/stretch), and — for the 10-year rule — whether the decedent had already begun their own RMDs — ${inputsPath('inherited')}`,
          "This year's required distribution and remaining balance, per person, summed across every entry",
          'Never subject to the 10% early-withdrawal penalty, at any beneficiary age',
        ],
        calc: {
          formulas: [
            { f: 'First required distribution year = decedentDeathYear + 1 (the calendar year after death); yearsSinceDeath = year − decedentDeathYear' },
            { f: '10-year rule: full remaining balance distributed in year 10 (yearsSinceDeath = 10)', note: "this satisfies, rather than adds to, that year's RMD. Years 1–9: if the decedent had already begun their own RMDs and the account is traditional, an annual single-life-expectancy RMD is required (§401(a)(9) 2024 final regulations); if not — or if the account is a Roth, which is treated as if its owner died before the required beginning date (Reg. §1.408A-6 A-14) — $0 is required (a documented simplification of 'free-form by year 10' — this app has no discretionary-withdrawal mechanism for a kind that bypasses the waterfall entirely)" },
          ],
          rules: [
            'Stretch (EDB): an ordinary single-life-expectancy RMD every year, indefinitely — no forced final-year emptying',
            "Both regimes' annual RMD uses the same divisor mechanic: fixed once (singleLifeExpectancy at the beneficiary's own age in the first distribution year — rmd.ts) and decremented by exactly 1.0 each subsequent year, floored at 1.0, rather than a fresh table lookup at the beneficiary's current age every year",
            "The tracked balance compounds at the same real-return assumption every other balance in this plan uses, minus each year's distribution — subtract-then-compound, the same order every other RMD-applicable balance in this engine already uses",
            "sourceType: 'traditional' distributions feed ordinary income and therefore ACA MAGI, IRMAA MAGI, SS provisional income, and NIIT MAGI; 'roth' distributions feed none of the five — tax-free — but still deplete the balance on exactly the same forced schedule",
          ],
        },
        drivenBy: `Each partner's list of inherited IRA entries — a label, current balance, the decedent's death year, source account type, 10-year-rule-vs-stretch distribution rule, and whether the decedent had already begun RMDs, per entry — ${inputsPath('inherited')}`,
        useWhen: "You've inherited a retirement account (from a parent, sibling, or anyone other than a spouse who qualifies for spousal rollover treatment) and need to model its forced distribution schedule and tax treatment separately from your own accounts — including the materially different income profile between a decedent who had already started RMDs (spread annual distributions) versus one who hadn't (a single large year-10 event), and between a traditional (taxable) and Roth (tax-free) inheritance.",
      },
      {
        icon: '⛓', name: 'Roth Withdrawal Ordering', id: 'rothordering', navTab: 'inputs',
        plain: "When you take money out of a Roth account early, the order it comes out in decides whether you owe tax or a penalty.",
        purpose: "How a non-qualified Roth withdrawal is actually taxed and penalized — Roth IRA and Roth 401(k) follow genuinely different IRS rules, not just a labeling difference. A Roth IRA draws contribution basis first (always tax- and penalty-free), then conversions oldest-year-first — each carrying its own independent 5-year recapture clock — then earnings (taxable, plus a 10% penalty pre-59½). A Roth 401(k) has no such ordering: every distribution is pro-rata between its own contribution-equivalent share (mainly Mega Backdoor Roth deposits) and earnings. Both are bypassed entirely once a Roth IRA distribution is \"qualified\" — the owner is 59½ and the account itself has been open 5 years — which makes the whole withdrawal tax- and penalty-free regardless of what's inside it.",
        metrics: [
          `Roth IRA cumulative contribution basis and first-contribution year, in ${inputsPath('ira-basis')}: the account-level 5-year qualified-distribution clock`,
          'Roth IRA conversion ledger — one entry per conversion, each with its own amount, year, and taxable flag',
          `Roth 401(k) balance (${inputsPath('balances')}) — funded mainly by Mega Backdoor Roth, reclassified here instead of landing in Roth IRA`,
          `The one-time reclassification notice (${inputsPath('iras')}) — this app previously deposited every dollar (including Mega Backdoor) into Roth IRA; anyone with real Roth 401(k) money needs to move it manually once`,
        ],
        calc: {
          formulas: [
            { f: 'qualified test: p1age ≥ 59.5  AND  (year − p1RothFirstContributionYear) ≥ 5  →  $0 tax, $0 penalty, no ordering applied at all' },
            { f: 'non-qualified Roth IRA: basisWithdrawn = min(distributed, contribBasis)', note: 'always tax/penalty-free' },
            { f: 'then, oldest-year-first across the conversion ledger: consumed = min(remaining, entry.amount)', note: 'a taxable:1 entry is penalized 10% only if (year − entry.year) < 5; a taxable:0 entry (backdoor Roth) is never penalized, regardless of its clock — it was never taxable to begin with' },
            { f: 'remainder = earnings: taxed as ordinary income; also penalized 10% if age < 59.5', note: 'note this penalty exception is gated on age alone, separately from the qualified-distribution test above, so a 60-year-old whose account is only 3 years old owes tax on earnings but no penalty' },
            { f: 'Roth 401(k), non-qualified distribution: contribWithdrawn = distributed × (contribBasis ÷ balanceBeforeDraw); earningsWithdrawn = distributed − contribWithdrawn', note: 'no FIFO, no contributions-first option; once 59½ and 5 years from the first Roth contribution year (§402A(d)(2)), every dollar is tax- and penalty-free, as with a qualified Roth IRA' },
          ],
          rules: [
            'Mega Backdoor Roth deposits land in Roth 401(k) contribution-equivalent basis, not the Roth IRA ledger — an in-plan conversion, not an ordered rollover',
          ],
        },
        drivenBy: `Your Roth IRA contribution basis, first-contribution year, and conversion ledger — ${inputsPath('ira-basis')}; your Roth 401(k) balance (${inputsPath('balances')}) and Mega Backdoor Roth contribution (${inputsPath('workplace')}); each person's own age and the projection year`,
        useWhen: "Modeling an early (pre-59½) Roth withdrawal, a Roth ladder's actual tax-free/penalized breakdown once the money comes back out, or reconciling a migrated Roth balance that's really part Roth 401(k).",
      },
    ],
  },
  {
    label: 'Withdrawals & Taxes', icon: '$',
    tabs: [
      {
        icon: '↺', name: 'Roth Ladder', id: 'roth',
        plain: "Moves money from pre-tax accounts to Roth in low-income years, paying some tax now so later withdrawals are tax-free and forced withdrawals are smaller.",
        purpose: 'Models a systematic Roth conversion strategy during the early retirement window — before Social Security kicks in and while tax brackets are low. Shows how converting pre-tax funds to Roth reduces future RMDs and creates tax-free income. Two modes: a fixed annual amount, or fill-to-target — convert just enough each year to reach an income ceiling, solved fresh every year against that year\'s actual income, withdrawals included. A later non-qualified Roth IRA withdrawal follows the account\'s real ordering rule against every conversion this strategy produces — see "Roth Withdrawal Ordering" below.',
        metrics: [
          'Annual conversion amount and tax cost',
          'Conversion window (start and end age)',
          'Total lifetime tax cost of the conversion plan',
          'Year-by-year pre-tax and Roth balance trajectory',
          'Compare conversion strategies: lifetime tax, healthcare, after-tax wealth and success for no conversions, your setting and each bracket filled',
        ],
        calc: {
          formulas: [
            { f: 'tax cost = calcFederalIncomeTax(otherIncome + convAmt) − calcFederalIncomeTax(otherIncome)', note: "the conversion's own marginal slice of real federal brackets stacked on that year's other ordinary income, not a flat per-dollar rate (paid from taxable → 401(k) → Roth IRA)" },
            { f: "state tax on the conversion = stateTax(otherIncome + convAmt) − stateTax(otherIncome) over the same base, only once you've picked a state (exactly $0 under Custom or unset)", note: "this tab's total tax, blended rate and Rate column add it to the federal cost" },
            { f: 'window = pNRothConvertStartAge to pNRothConvertEndAge (exclusive end), on that person\'s own age', note: "62 to 67 converts at ages 62–66, five years; each converter's own 401(k) is the one converted, never an IRA" },
            { f: 'fixed mode: convAmt = each active person\'s own amount every year in their window' },
            { f: "total tax = Σ(each year's marginal bracket cost) over the full window", note: 'varies year to year as other income (salary, pension, RMDs) changes, unlike a flat rate would' },
          ],
          rules: [
            'each year in window: 401(k) −= convAmt ;  Roth IRA += convAmt (not Roth 401(k) — a pre-tax 401(k) conversion always lands in Roth IRA; Mega Backdoor Roth is the separate path that lands in Roth 401(k)) ;  a taxable: 1 ledger entry {convAmt, year} is appended (a pre-tax 401(k) conversion is always fully taxable at conversion time — the ledger is what later gives it its own 5-year recapture clock, per "Roth Withdrawal Ordering" below)',
            'fill mode (target above 0; larger pre-tax 401(k) converts first): convAmt solved so the settled year\'s ordinary income ≤ target — other income + the year\'s withdrawals (including the one that pays the conversion\'s tax) + convAmt + taxableSS — found by simulating the year with trial amounts, since withdrawals, their tax and Social Security\'s taxable share (IRS Pub. 915) all move with the conversion; also capped so the settled MAGI stays at or under 400% FPL if a benchmark premium is on file (ACA tab), and at the available pre-tax balance; with rothConvertIrmaaCap on, also capped so MAGI stays at or under the first IRMAA tier in any year someone alive is 65 or older two years on',
            'what it changes later: money moved to Roth is taxed once, now. After that it grows and comes out tax-free, and it is not part of an RMD. The conversion itself counts as income that year, for ACA subsidies too',
            'Traditional IRA money converts through its own yearly amount instead (see "Traditional IRA & Backdoor Roth"): no age window, taxed on its pre-tax share. That tax and income count in ACA income, IRMAA, the tax chart and lifetime taxes, but not in this tab\'s figures',
            'net effect: shifts pre-tax to Roth — lowers future RMDs, creates tax-free draws once actually withdrawn in the right order (see "Roth Withdrawal Ordering")',
          ],
          traces: ['rothAnnualConversion', 'rothTotalTax', 'rothEffectiveTax'],
        },
        drivenBy: `Roth conversion amount or fill-to-target ceiling, conversion start & end ages — ${inputsPath('roth-strategy')}; the tax cost is computed automatically from real federal brackets stacked on that year\'s other income and withdrawals, not a stored rate; pre-tax 401(k) balances; SS benefits (for the fill-target search); benchmark premium (for the ACA cliff cap); full projection inputs for the underlying balance trajectory`,
        useWhen: 'Planning early retirement tax strategy — especially before Social Security starts. Use fill-to-target to bracket-fill or stay under the ACA subsidy cliff without recalculating the dollar amount by hand every year.',
      },
      {
        icon: '⚡', name: 'Early Withdrawal Penalties', id: 'earlywithdrawal',
        plain: "Shows ways to take money out of retirement accounts before age 59½ without paying the 10% early-withdrawal penalty.",
        purpose: 'Models 72(t) SEPP (Substantially Equal Periodic Payments) for penalty-free pre-59½ withdrawals from pre-tax retirement accounts. Shows all three IRS-approved calculation methods side-by-side — Fixed Amortization, Annuitization, and RMD Method — and compares SEPP against paying the 10% early withdrawal penalty or using a Roth conversion ladder. The comparison appears once a SEPP amount is set and is hidden once everyone is past 59½.',
        metrics: [
          'SEPP status (active / off) and age window',
          'Annual SEPP payment (Fixed Amortization method)',
          'Penalty saved vs. paying 10% on unqualified distributions',
          'Total early withdrawal penalties in current projection',
          'Three-method comparison table: Fixed Amortization, Annuitization, RMD Method',
          'Pre-59½ withdrawal schedule showing annual penalty / SEPP impact per year',
          'Strategy comparison: 10% penalty vs. 72(t) SEPP vs. Roth conversion ladder',
        ],
        calc: {
          formulas: [
            { f: 'Fixed Amortization & Annuitization: payment = balance × AFR / (1 − (1+AFR)^(−n))' },
            { f: 'RMD Method: payment = balance / n  (recalculated each year in practice)' },
            { f: 'n = IRS Single Life Expectancy from Pub 590-B Single Life Table at start age' },
            { f: 'AFR cap (Notice 2022-6) = the greater of 5% or 120% of the federal mid-term rate for either of the two months before distributions begin', note: "not a flat 120%-of-midterm figure (the pre-2022 rule). The mid-term rate changes monthly and isn't tracked as an app constant, so it isn't enforced as a hard cap here — a rate above the always-safe 5% floor gets a warning to verify against irs.gov instead" },
            { f: 'SEPP window = max(5 years, until age 59½)', note: 'both conditions must be met' },
            { f: 'penalty saved = SEPP annual amount × 10% × years in SEPP window' },
          ],
          rules: [
            "once set, the Fixed Amortization/Annuitization payment is fixed in NOMINAL dollars for the life of the series — no inflation adjustment, ever — so in this constant-real-dollar model it decays in real terms each year after the series' own first year, the same real-dollar-erosion shape a colaPct: 0 pension or the unindexed SS/NIIT thresholds already model",
            'the 10% penalty is applied per person against their own age — one partner being under 59½ does not penalise the other',
            'Rule of 55 (per-person toggle): a 401(k) or Roth 401(k) draw after leaving that employer in or after the year you turn 55 skips the penalty before 59½; it needs a retirement age of 55 or later and never covers an IRA',
            'modifying SEPP before window ends triggers retroactive 10% penalty + interest on all prior distributions',
          ],
        },
        drivenBy: 'SEPP enabled toggle, SEPP start age, SEPP annual amount, SEPP account balance, AFR; P1 retire age, P1 401k balance; full projection for pre-59½ row filter',
        useWhen: 'Planning early retirement before 59½ and evaluating whether SEPP is worth the inflexibility vs. simply paying the 10% penalty or running a Roth conversion ladder.',
      },
      {
        icon: '$', name: 'Withdrawal Sequencing', id: 'tax',
        plain: "Shows which accounts to draw from, and in what order, during retirement to keep your tax bill as low as possible.",
        purpose: 'Shows the tax-efficient account withdrawal sequence during retirement and how Social Security income reduces your portfolio draw over time. Helps minimize lifetime taxes by drawing from accounts in the right order.',
        metrics: [
          'Yearly need before Social Security and yearly draw after it; each year\'s figures are in the Projection',
          'Comparison of withdrawal orders: tax and penalties, healthcare, after-tax wealth and success for each',
          'SS phase-in impact on portfolio draws',
          'RMD start age reference',
          'Annual tax breakdown chart — stacked bars for LTCG tax, ordinary income tax (federal + state), tax on Social Security (federal + state), NIIT, and the extra state tax on conversions and gains each retirement year, plus the federal tax on Roth conversions, for every retired year (the ordinary and SS bars already include their state share; the LTCG bar is federal only, and the state tax on gains is the extra-state-tax bar)',
        ],
        calc: {
          formulas: [
            { f: 'grossNeed = spend + HC (ACA before 65, Medicare at 65+) + home carrying cost + LTC' },
            { f: 'netDraw = max(0, grossNeed + debt − SS − pension − bridge + bridgeTaxCost − working-partner take-home + ssTaxCost + pensionTaxCost)', note: 'see the Projection entry for each term' },
            { f: 'yearly need after Social Security = max(0, spend + Medicare − P1 SS − P2 SS)', note: 'From your inputs, with no tax term; the Dashboard’s yearly draw comes from the projection and also reflects taxes, claiming ages and healthcare' },
            { f: 'NIIT = 3.8% × min(net investment income, MAGI − $200k/$250k threshold)', note: "net investment income is the taxable-gain portion of account draws (plus any home-sale gain above the §121 exclusion); MAGI is the year's settled figure, after every pre-tax and RMD draw. The $200k/$250k threshold (IRC §1411) is permanently unindexed — fixed since the ACA's 2013 effective date — so, like the SS provisional-income thresholds above, it shrinks in real terms as the projection advances rather than holding flat" },
          ],
          rules: [
            'before Social Security starts, taxable income is often low, so conversions and gains land in low brackets. Once Social Security (up to 85% of it taxable) and then RMDs arrive, they fill those brackets and the same withdrawal is taxed at a higher rate. Money converted earlier is no longer part of an RMD, but each conversion counts toward ACA income in the year it is made',
            'draw waterfall: taxable → 457(b) → 401k/Traditional IRA → Roth → HSA (in ACA years the ACA withdrawal-order setting can put Roth, or taxable then Roth, first), otherwise the same order every year ',
            'SS phases in independently at p1SSAge and p2SSAge',
          ],
          traces: ['taxNet', 'annualNeed'],
        },
        drivenBy: 'Annual spend, retirement ages, life expectancy, SS benefits & claiming ages (both partners), ACA & Medicare costs, account balances, LTCG breakpoints, effective tax rate; full projection for draw sequence and balance trajectory',
        useWhen: 'Seeing how the tax on your retirement draw changes as SS and RMDs phase in, and timing Roth conversions into the low-bracket years before that happens.',
      },
      {
        icon: '🏛', name: 'State Income Tax', id: 'statetax', navTab: 'inputs',
        plain: "How your state's income tax is figured: pick your state and the app uses its real tax rates, or enter your own flat rate instead.",
        purpose: `How your state's income tax is modeled. Pick your state (${inputsPath('filing')}, or the Guided Setup) and the app taxes income through that state's real brackets and deduction instead of one flat rate and taxes Social Security only if your state does. Roth conversions and taxable gains are taxed either way. Choose \"Custom flat rate\" to keep a single effective rate you type yourself — the right choice for a territory or a hypothetical rate. If you plan to move, add the new state and the age you move there, and later years use its rules (see State Move). Saved plans from before this feature load as \"not chosen\" and compute exactly as Custom, so their numbers don't move; a warning asks you to pick a state only while it is not chosen, never after you deliberately pick Custom. If you edited a state's figures, switching to another state or to Custom asks you to confirm discarding those edits first.`,
        metrics: [
          'Selected state, and the table year its figures came from (shown in Compare; \"edited\" if you changed any figure from the bundled table)',
          'Effective tax rate and retirement tax rate, now with a real state share instead of a flat percentage',
          'State tax on Roth conversions and taxable-account gains (the Roth Ladder tab and the Withdrawal Sequencing chart)',
          'Whether the state taxes Social Security (all-or-nothing flag)',
          'An \"unverified\" note on any state with a figure that could not be confirmed against a source',
        ],
        calc: {
          formulas: [
            { label: 'State tax on an income', f: 'stateTax(income) = max(0, Σ over brackets [ part of (income − deduction) in the bracket × rate ] − credit)', where: [['brackets', 'stored as lower bounds, so a state that starts above $0 (ND, OH, DE and others) has an implicit 0% band'], ['deduction', 'the state’s standard deduction (and personal exemptions where the state takes them as a deduction), per filing status; Connecticut, South Carolina and Wisconsin shrink it as income rises'], ['credit', 'the exemption credit of AR, CA, DE, NE, OR and UT, taken off the tax and never below zero; Utah’s shrinks 1.3% of income over $18,213 single / $36,426 joint, and Oregon’s is lost above $100,000 single / $200,000 joint, where Oregon also subtracts the federal tax you owe (up to $8,750, stepped away over $125,000 single / $250,000 joint) from income']], note: 'States that start from federal taxable income (CO, IA, ID, MT, ND, NM) use your federal standard deduction field instead. Some states first leave pension, IRA and 401(k) distributions out of the income. With no limit: Illinois at any age, Iowa from 55, Mississippi and Pennsylvania from 59½. Up to an amount per person: Arkansas $6,000, New York $20,000 and Michigan $67,610 from 59½, Delaware $12,500 from 60, Georgia $65,000 from 65, Wisconsin $24,000 from 67.' },
            { label: 'Working years', f: 'state tax = stateTax(AGI)\neffective rate = (federal + state + FICA) ÷ household gross', where: [['AGI', 'household gross − employee pre-tax 401(k) and HSA, the same approximation the federal calc uses']], note: 'Under Custom, state tax is AGI × your flat rate, so 401(k) and HSA deferrals are not taxed.' },
            { label: 'Retirement years', f: 'retirement rate = (federal tax(need) + stateTax(need)) ÷ need', where: [['need', 'the year’s gross spending need']], note: 'The rate is applied to pensions, pre-tax draws, SEPP, RMDs and taxable windfalls, the same proxy federal uses. A deduction and brackets make the average depend on the need, so retirement-year state tax is approximate: two households with the same taxable income but different funding mixes can land on slightly different state rates.' },
            { label: 'Social Security', f: 'SS tax rate = retirement rate, if the state taxes SS\nSS tax rate = federal share only, otherwise', note: 'Pre-retirement rows, which fall back to the working-year rate, keep FICA in the federal share. The FIRE target follows the same rule: in an SS-exempt state it no longer depends on that state’s brackets, and a state that taxes SS keeps the accumulation-year state share it always carried.' },
            { label: 'Extra state tax on conversions and gains', f: 'extra state tax = stateTax(base + amount) − stateTax(base)', where: [['base', 'other income for conversions, the year’s ordinary income for gains'], ['amount', 'the conversion, the taxable-account draw gain, or a home-sale gain above the §121 exclusion']], note: 'Covers the 401(k) Roth Ladder, Traditional IRA → Roth conversions (backdoor), taxable-account draw gains and home-sale gains, each taxed as ordinary state income on the same base its federal counterpart uses. Under Custom, or with no state chosen, the flat rate applies to all of these too, and the tax is counted in ordinary income tax instead of here.' },
          ],
          rules: [
            'Picking a state stores its full figures in your inputs: brackets and deduction for both filing statuses, the federal-standard-deduction flag and the Social Security flag, stamped with the table year, plus an untouched copy so the app can tell whether you edited them. The calculation reads only this stored copy, never the bundled table.',
            'The Social Security flag is all-or-nothing. Most states that tax SS also exempt it partly or fully below an income or age threshold, or give credits, so a “taxes SS” flag state-taxes all federally taxable SS and overstates the tax for middle-income retirees there (CT, MN, MT, NM, RI, UT, VT are flagged as taxing it; Colorado is not flagged because it exempts Social Security in full from 65, and from 55 below $75,000 single / $95,000 joint income).',
            'Extra state tax is additive-only. State tax on ordinary income, Social Security, pensions, pre-tax draws, SEPP, RMDs and windfalls stays inside the existing ordinary and SS tax columns, and working-year wage state tax stays inside the effective rate. An all-in total therefore adds the extra state tax on top, and the Withdrawal Sequencing chart’s state bar shows only that extra amount, so nothing is double-counted.',
            'The Roth Ladder tab shows the conversion’s federal tax plus its state tax. Traditional IRA conversions are not on that tab: their federal tax is in the tax chart’s Roth conversion bar and their state tax in the extra-state-tax total.',
            'Each app release updates the federal figures and, in the same step, moves an already-selected state to the newer table year unless you edited its figures. An edited state keeps its figures and table year, so it can sit beside newer federal figures. Some states’ rows are a year behind the table year (AZ, DC, ID, ND, VT, WA carry 2025 figures in the 2026 table), and the selector says so.',
          ],
          limits: [
            "Monte Carlo limitation: Monte Carlo takes each year's draw from the projection, and it replays the full net flow from the projection, so every tax settled from the portfolio, including the extra state tax on conversions and gains, reaches it in full",
            "retirement income left out of tax: Illinois, Iowa (from 55), Mississippi and Pennsylvania (both from 59½) leave 401(k), IRA and pension distributions untaxed. Arkansas, Delaware, Georgia, Michigan, New York and Wisconsin exclude a set amount per person from a set age. Other states’ retirement exclusions are not modelled, and Roth conversions are always taxed",
            "known simplifications: retirement-income exclusions are modelled only for AR, DE, GA, IA, IL, MI, MS, NY, PA and WI, and Roth conversions, windfalls and deferred compensation stay fully taxed, even in Iowa, which exempts conversions; California's high-income credit phase-out and the senior, dependent and 60+/65+ extras are not modelled; deductions shrink with income only for CT, SC and WI, so Alabama's and Rhode Island's stay whole, and the recapture of lower brackets (NY, CT) is ignored; WA is treated as having no wage tax; AR's low-income table is ignored; Ohio's flat $332 above its $26,050 zero band is ignored; Mississippi's $10,000 zero band is applied once to a joint return; state brackets and deductions are held constant in real dollars whether or not the state indexes them, which slightly understates tax in non-indexing states",
            "sources and unverified rows: each row is cross-checked against the state's own revenue department, statute or session law, which wins over the aggregate table where they differ (so 2026 laws passed after the aggregate was published, such as South Carolina's new two-rate schedule and Georgia's, Utah's and West Virginia's rate cuts, are included). A state is marked unverified when a figure (including its Social Security treatment) could not be confirmed against a fetched source; no state currently is.",
            "out of scope: more than one move, pension/IRA exclusions in states other than the ten above, other age-based deductions, income-tested partial SS exemptions, state credits beyond the exemption conversion above, state AMT, local income taxes (every Maryland and Indiana county, NYC, Philadelphia, Ohio and Pennsylvania municipal; Maryland's run from 2.25% to 3.30%), state capital-gains rules (preferential rates, WA's capital gains tax, departures from §121), and territories (use Custom)",
          ],
          engineRef: ['src/state/stateTaxSnapshot.ts', 'src/constants/stateIncomeTax.ts'],
        },
        drivenBy: 'Your selected state (or Custom flat rate and its rate), filing status, salaries and pre-tax contributions, spending and retirement income, Social Security, Roth conversion amounts, taxable-account gains, and the table year your selection carries. The bundled state table itself is refreshed with an app update, usually mid-February once the new year is published; an unedited selection then adopts it automatically.',
        useWhen: 'Choosing your state so brackets, the Social Security exemption and conversion tax are modeled instead of a guessed flat rate — especially if you plan Roth conversions in a high-tax state, or want to see why a scenario\'s lifetime taxes changed.',
      },
      {
        icon: '🧳', name: 'State Move', id: 'statemove', navTab: 'inputs',
        plain: 'Planning to move to another state, often a lower-tax one, at a set age: years from then on are taxed by the new state.',
        purpose: `Models a planned change of state residency, the classic retire-somewhere-cheaper lever. Pick the state you plan to move to and Person 1's age in the first year you live there (${inputsPath('filing')}). Every year from that one on is taxed by the new state's brackets, deduction, Social Security rule and retirement exclusions instead of your home state's, for the couple and for a survivor alike; earlier years are unchanged.`,
        metrics: [
          'The move year on the Withdrawal Sequencing tab',
          'State tax in every later year, inside ordinary and Social Security tax and the extra state tax on conversions and gains',
          'The move as a changed input in Compare',
        ],
        calc: {
          formulas: [
            { label: 'State in force', f: 'state(year) = home state, before the move year\nstate(year) = moved-to state, from the move year on', where: [['move year', 'today + (move age − primary’s age today)']], note: 'An age not after today’s, or no state picked, makes no move.' },
          ],
          rules: [
            'The switch is for a whole calendar year: part-year residency and the two part-year returns of the move year are not split.',
            'The FIRE target’s Social Security tax rate uses the state in force at the primary’s retirement.',
            'The moved-to state stores its own copy of the bundled figures and rolls with each state table, like the home state.',
          ],
          limits: [
            'The expanded-Medicaid setting does not switch with the move: set it for the state you will live in by the first ACA year. A warning shows when the two disagree.',
            'Moving costs and any change in home price or living costs are not part of the move: enter them as a life expense or a spending change.',
          ],
        },
        drivenBy: 'The home state, the moved-to state and the move age, plus everything that sets each year’s income.',
        useWhen: 'Weighing a move in retirement, or how much a lower-tax state is worth over the plan.',
      },
    ],
  },
  {
    label: 'Healthcare & Social Security', icon: '♥',
    tabs: [
      {
        icon: '♥', name: 'ACA & Healthcare', id: 'aca',
        plain: "Estimates what you would pay for ACA marketplace health insurance between retiring early and Medicare at 65, and how keeping your income low can cut that bill.",
        purpose: 'Estimates your ACA (Obamacare) subsidy eligibility and net healthcare premium during the gap between early retirement and Medicare at 65. Income management (MAGI control) can dramatically reduce or eliminate premiums.',
        metrics: [
          'FPL percentage and which subsidy tier you fall in, for the first year anyone is on a marketplace plan',
          'ACA by year — household MAGI, FPL %, contribution cap and net premium for every year someone is retired and under 65, with who retires or reaches Medicare when',
          'Estimated monthly APTC subsidy amount',
          'Net premium after subsidy',
          'Medicaid eligibility check (expansion states)',
          'Subsidy cliff chart — net monthly premium vs. MAGI across the full FPL range with vertical tier markers',
          'FPL income tiers table — contribution cap percentages and dollar thresholds for your household size',
          'How your withdrawals are set up, and why — your plan in phases with the withdrawal order in use, the income the ACA sees, headroom under the 400% cliff and net premium, then each order (Normal, Roth first, Taxable then Roth, Roth first on a partner\'s plan) with why to use it and what to watch',
          'ACA inputs card (folded once a benchmark premium is set) — household size, MAGI override, Medicaid flag, benchmark premium, each person\'s ACA premium and the dividend estimate, edited in place, plus the Guided ACA setup that finds and fills them',
        ],
        calc: {
          formulas: [
            { f: 'FPL = base + (householdSize − 1) × per-person increment  (HHS poverty guidelines, updated with each app release; Alaska and Hawaii have their own, used when that is your state)' },
            { f: 'FPL% = MAGI / FPL' },
            { f: 'credits require 100% ≤ FPL% ≤ 400%', note: 'below 100% it is Medicaid or the coverage gap (from 2027, expansion-state Medicaid also carries a work requirement the app does not model), above 400% it is the cliff (IRC §36B(c)(1)(A): the credit is unavailable only once income exceeds 400%, so 400% itself is still eligible)' },
            { f: 'subsidy = max(0, benchmarkPremium − MAGI × maxContrib%)  [none outside the eligible band]' },
            { f: 'net premium = benchmarkPremium − subsidy  (the full premium when no credit applies)' },
            { f: 'Guided ACA setup: benchmark(person) = quote today × ageFactor(age at enrollment) ÷ ageFactor(age today) (federal age curve, age 21 = 1.000 to 64+ = 3.000', note: "no adjustment in NY and VT); benchmarkPremium = sum of each person's benchmark + other household members' quote; each person's flat ACA premium = first-ACA-year net premium × their share of the age-rated benchmark" },
            { f: 'benchmark share = 1 when both partners are on the plan', note: "when only one is (the other still working or already on Medicare) the benchmark is scaled by that person's share of the two flat ACA premium estimates. MAGI and FPL stay household-wide" },
          ],
          rules: [
            'maxContrib%: 100–133%→2.15%, 133–150%→3.23–4.30%, 150–200%→4.30–6.78%, 200–250%→6.78–8.66%, 250–300%→8.66–10.22%, 300–400%→10.22%  (2027 Applicable Percentage Table, IRS Rev. Proc. 2026-26 §3.01, updated with each app release — the interior bands ramp between the two endpoints shown, not a flat step)',
            'auto-MAGI, per year (the Projection\'s own household figure) = pay + bonus + RSU vest + self-employment profit, less half of self-employment tax and pre-tax contributions, of each person who has not reached their own retire age + pension/NQDC/inherited-IRA income + bridge income inside its age window + Roth conversions (401(k) in window, IRA taxable part) + 100% of both partners\' Social Security + capital gains + taxable-account and traditional-account withdrawals. ACA/PTC "modified AGI" (IRC §36B(d)(2)(B); Form 8962 Worksheet 1-1) is AGI plus the NONTAXABLE portion of Social Security, so the full gross benefit counts — not the ~0-85% fraction that\'s taxable for ordinary federal income tax.',
            'what adds to MAGI: pre-tax withdrawals and Roth conversions from a 401(k) or IRA, dollar for dollar (an IRA\'s already-taxed basis does not count), Required Minimum Distributions, dividends and realised gains, bridge and part-time pay, the full Social Security benefit, and the earnings of a partner who is still working. What does not: Roth and cash withdrawals, qualified HSA withdrawals, and the part of a taxable sale that is your own money back. Realised losses offset gains',
            'A manual MAGI override replaces only the first-ACA-year headline',
            'the headline is the first projected year anyone is retired and under 65 — not today. A partner who keeps working after the other retires keeps their earnings in household MAGI (joint return) until their own retire age, so the subsidy usually reappears only once those earnings stop',
            "future years: only the benchmark grows with premiums (healthcare inflation above general); a subsidized household pays min(benchmark, MAGI × cap%), and the caps themselves are indexed up by premium growth ÷ real income growth (Advanced input, default 1.5%). FPL is not scaled — it tracks inflation like the model's real-dollar MAGI",
            'optional withdrawal order in ACA years (Advanced: Normal, Roth first, or Taxable then Roth): in a year someone is on a marketplace plan and income already fixed for the year (wages, SS, bridge, conversions) is under the 400% cliff, Roth first takes Roth money before taxable and pre-tax accounts so withdrawals add nothing to MAGI, and Taxable then Roth spends taxable money (only its gain share counts) and then Roth, leaving the 401(k) for last; years already over the cliff, or under 100% FPL outside an expansion state, keep the ordinary order. It leaves headroom unused — fill it with Roth conversions',
            "covered by a partner's employer plan (Advanced, per person): while a retired person's partner is still working they are on that plan, so no marketplace premium and no ACA year until the partner retires; they never need a marketplace plan if they reach 65 first, and pay no Medicare cost or IRMAA surcharge while covered (at an employer with fewer than 20 staff Medicare usually pays first, which is not modelled); an optional Roth-first draw in those covered years keeps taxable unsold until ACA years begin",
            "once a benchmark premium is set, the year-by-year Projection also prices your pre-Medicare healthcare cost from this schedule using each year's actual income, in place of the flat ACA premium input — see the Projection tab entry. The Projection includes BOTH partners' full SS whenever either is claimed, regardless of either partner's own Medicare-eligibility age — household MAGI on a joint return doesn't exempt one spouse's income just because that spouse has aged onto Medicare",
          ],
          traces: ['acaMagi', 'acaFplPct', 'acaSubsidy', 'acaNetPremium', 'acaBridgeTotal'],
        },
        drivenBy: "ACA household size, benchmark (SLCSP) premium, state Medicaid expansion toggle, estimated MAGI (or the Projection's auto-MAGI per year from wages until each partner's retire age, bridge income, Roth conversions and their windows, 100% of SS, capital gains, withdrawals), retirement ages, SS claiming ages, Applicable Percentage Table (updated with each app release)",
        useWhen: 'Planning early retirement healthcare costs or managing ACA subsidy eligibility.',
      },
      {
        icon: '⊛', name: 'Social Security Optimizer', id: 'ssoptimizer',
        plain: "Compares claiming Social Security at each age still open to you, from 62 to 70, so you can see which choice pays you the most over your lifetime.",
        purpose: 'Sweeps Social Security claiming ages 62–70 for each partner and shows the annual benefit, total lifetime SS income, and breakeven age vs. claiming at 62. Helps you find the optimal claiming age given your life expectancy, and flags whether your current plan is optimal. For couples, also computes each partner\'s spousal benefit — 50% of the higher earner\'s PIA — and automatically tops up whichever partner it favors, exactly as SSA does. The projection applies that top-up only once both partners have filed.',
        metrics: [
          'Annual benefit at each claiming age still open (62–70); someone already collecting gets no recommendation',
          'Benefit factor vs. Full Retirement Age (FRA)',
          'Total lifetime SS income per claiming age',
          'Breakeven age vs. the earliest claim still open (62, or your next birthday)',
          'Optimal age highlighted (maximizes lifetime SS)',
          'Spousal top-up column, shown when 50% of the higher earner\'s PIA exceeds a partner\'s own PIA',
          'Withheld-while-working column, shown when an early claim falls in years you are still earning above the earnings-test limit',
        ],
        calc: {
          formulas: [
            { f: 'annualBenefit = PIA × ownBenefitFactor(claimAge)' },
            { f: "lifetime = Σ per year from claimAge through lifeExp of the partner's own benefit, stepping up to the spousal level once both partners have filed", note: 'The year of life expectancy counts, so with no top-up this is annualBenefit × (lifeExp − claimAge + 1)' },
            { f: 'breakeven vs 62: age where Σ(benefit_age) = Σ(benefit_62)' },
            { f: "spousal benefit = own benefit + max(0, 50% of the higher earner's PIA − your own PIA) × spousalBenefitFactor(age both have filed)", note: "SSA's excess method; no delayed credit past FRA, unlike a worker's own benefit" },
          ],
          rules: [
            'FRA: born ≤1937→65, 1938–1942 graduated 65+2mo…65+10mo, 1943–1954→66, 1955–1959 graduated 66+2mo…66+10mo, 1960+→67',
            'own benefit early reduction: −5/9% per month for months 1–36 early ;  −5/12% for months 37–60 early',
            'own benefit delayed credits: +2/3% per month past FRA, capped at age 70',
            "each row sweeps one partner's claim age with the other held at their planned age; only that partner's own payments are counted, and survivor benefits are not modeled, so the value of the higher earner delaying is understated",
            'survivor: when one spouse dies the other keeps the higher of the two benefits, not both, so the higher earner’s claiming age sets what the survivor lives on. A claim at 62 passes on a reduced amount and a claim at 70 the largest one. The lower earner’s claiming age affects income only while both are alive',
            'PIA back-calculated from your entered benefit and claiming age',
            `earnings test: before full retirement age, Social Security withholds $1 of benefit for every $2 of wages, net self-employment earnings and bridge income above a yearly limit ($25,560 for 2027; $1 for every $3 above $67,920 in the year you reach full retirement age). The withheld months are credited back as a higher benefit from full retirement age, so a withheld early claim can show a larger lifetime total than the same claim with no earnings. Pensions, investment income and account withdrawals do not count`,
            "spousal early reduction: −25/36% per month for months 1–36 early (steeper than a worker's own) ;  −5/12% for months 37–60 early",
            'the top-up is the excess of half the higher PIA over your own PIA, added to your own benefit — so delaying your own claim to 70 does not shrink it, and it is paid automatically, not elected',
            'the spousal top-up is only payable once the other partner has also filed; in the projection it starts the year both partners are claiming, and a partner claiming early gets their own benefit alone until then, and the spousal early-claiming reduction is measured at the age the spousal benefit actually starts (the later of the two filings), not the age you filed for your own benefit',
            `an optional benefit cut (${inputsPath('social-security')}: a start year and the share still paid) scales every payment from that year on in the projection, the FIRE targets, the ACA estimate and the Survivor Planning tab; this tab stays at the scheduled benefit, since a uniform cut does not change which claiming age pays most`,
          ],
          traces: ['p1PIA', 'p1SSAtOptimal'],
        },
        drivenBy: `P1 & P2 SS benefit amounts, current claiming ages, birth years (determines Full Retirement Age), life expectancy; the optional benefit cut (${inputsPath('social-security')}) is not applied here`,
        useWhen: 'Deciding when to claim Social Security — especially whether to delay to 70 for the survivor benefit, or when one partner\'s own benefit is small enough that a spousal top-up applies.',
      },
      {
        icon: '✧', name: 'Plan Optimizer', id: 'planoptimizer', navTab: 'optimizer', flag: 'tabPlanOptimizer',
        plain: 'Tries combinations of retirement age, Social Security claim age, withdrawal order, Roth conversions, a 72(t) series and gain harvesting, and shows the one that best meets the goal you pick.',
        purpose: 'Searches the settings that interact most (delaying Social Security opens low-income years, which moves the best conversion window and withdrawal order) together, rather than one at a time. Pick a goal: retire as early as possible, spend as much as possible at your retirement age, or leave the most after tax, each at a success target. The result shows what would change, how much each change contributes, how solid the answer is, and the runner-up. Your plan is always one of the candidates, and it stands unless something beats it by the margin.',
        metrics: [
          'The goal\'s headline: earliest retirement age, sustainable yearly spending, or after-tax legacy',
          'Plan success rate of the suggestion, and of your plan today',
          'Worst 10% of markets: the age the money runs out, or what is left if it lasts',
          'Each changed setting, its value now and suggested, and its share of the gain',
          'Robustness: retiring a year earlier or later, two bad years right after retiring, and living 5 years less or more',
        ],
        calc: {
          formulas: [
            { label: 'Share of setting i', f: 'share(i) = Σ over subsets S without i [ |S|! (k − |S| − 1)! ⁄ k! × (v(S ∪ {i}) − v(S)) ]', where: [['k', 'the number of settings the suggestion changes'], ['v(S)', 'the goal\'s measure with only the settings in S changed']], note: 'The shares add up exactly to the headline gain.' },
          ],
          rules: [
            'Screening scores every combination at 1,000 simulated markets with one fixed seed, so every candidate sees the same markets; the 5 best and your plan are then rerun at 10,000.',
            'Success here is the plan success rate, with no spending rule: the guardrail is not applied, and a year you can\'t cover counts as a failure.',
            'Differences under 2 points of success, or under 1% of a dollar figure (at least $1,000), are ties, and a tie keeps your plan; among other tied candidates the better worst decile wins.',
            'A candidate that leaves spending unfunded while waiting to claim Social Security, or whose 72(t) series would break, cannot be suggested.',
            'Applying a new claim age also rewrites the stored benefit to that age\'s amount.',
            'Legacy counts pre-tax money left to heirs net of a 22% tax, and leaves out cash that sat unused while spending went short.',
          ],
          limits: [
            'Taxes come from your plan\'s average-return path and are replayed on every simulated market, so a conversion-heavy suggestion\'s taxes are approximate.',
            'The search stops at 8,000 evaluations and says so when it does.',
          ],
        },
        drivenBy: 'Every input of the plan; the candidates change retirement ages, each person\'s Social Security claim age and benefit, the withdrawal order, the Roth conversion mode, target and windows, a 72(t) series, 0% gain harvesting and (for the spending goal) annual spending and spend phases. The Returns switch picks the market model (Show both runs on Assumed).',
        useWhen: 'Looking for the best combination of the big levers at once, or checking whether your current choices are already as good as they get.',
      },
    ],
  },
  {
    label: 'Risk & Longevity', icon: '〜',
    tabs: [
      {
        icon: '〜', name: 'Sequence Risk', id: 'sequence',
        plain: "Shows how a bad run of market returns right after you retire can hurt, using both set scenarios and thousands of random market simulations.",
        purpose: 'Stress-tests your retirement portfolio two ways: four hand-crafted scenarios (bad sequence, base, conservative, optimistic) show the range of outcomes; 10,000 simulated markets give a band for the middle half of outcomes, a wider one for the middle 80%, and the plan success rate. The Monte Carlo has two return models, picked with Returns in the top bar: an i.i.d. normal distribution, or historical block bootstrap — resampling real 5-year blocks of actual S&P 500 real returns (1872–2025) instead of independent random draws, preserving real multi-year sequences like the Depression or 2008.',
        metrics: [
          'Four scenario trajectories from retirement until the last partner reaches life expectancy, the same years the Monte Carlo covers',
          'Base and bad-sequence portfolio value at year 10 (when the window is that long) and at the age the window ends',
          'Bands for the middle half and the middle 80% of simulated markets, plus the middle result, over retirement',
          'Plan success rate: % of 10,000 simulations with money at life expectancy (or above your bequest target, if set)',
          'The same rate with Guyton-Klinger guardrails applied — see Variable Spending for what that flexibility is worth',
        ],
        calc: {
          formulas: [
            { label: 'Why the order matters', f: 'share sold = withdrawal ÷ portfolio after the year’s return', note: 'Two portfolios can average the same return over 20 years and end far apart, because the withdrawal stays the same while the balance does not. What is sold after a drop is not there for the recovery. Order makes no difference while nothing is being withdrawn.', table: { head: ['$1M, $50,000 withdrawn', 'After the return', 'Share sold', 'Left'], rows: [['First year −30%', '$700,000', '7.1%', '$650,000'], ['First year +30%', '$1,300,000', '3.8%', '$1,250,000']] } },
            { f: 'realRet = (1 + returnRetire) / (1 + inflation) − 1  (Fisher equation)' },
            { f: 'bands = 10th/25th/50th/75th/90th percentile of portfolio balance across 10,000 runs per year' },
            { f: 'plan success rate = simulations that cover every year’s draw and end with portfolio > bequestTarget at life expectancy / 10,000', note: `bequestTarget defaults to $0, so this is "any money left" unless you set a legacy goal (${inputsPath('assumptions')})` },
          ],
          rules: [
            'each year: portfolio = max(0, (portfolio − spend) × (1 + return))',
            'base scenario: realRet every year',
            'bad sequence: −10% years 1–3, then realRet resumes',
            'what softens it: a larger bond or cash share going into retirement, spending that falls after a bad year (Variable Spending), a later and larger Social Security benefit, and income in the first years, since each lowers what has to be sold after a drop',
            'conservative: fixed +1% real return ;  optimistic: fixed +5% real return',
            'Monte Carlo, normal mode: each sim draws annual return from Normal(realRet, returnStdDev) — realRet is the Fisher-adjusted real return (the accumulation return until both partners are retired, then the retirement return), not the nominal input',
            'Monte Carlo, historical mode: each sim resamples 5-year contiguous blocks from a real 1872–2025 S&P 500 real-return series (Shiller), wrapping circularly — a fresh random block start every 5 years, not independent per-year draws',
            'the return model comes from the top-bar Returns setting (Assumed, Historical or Show both); Show both draws the two side by side on one axis with a table of why they disagree',
            'returns come from a seeded PRNG, so the same plan gives the same answer every run, in either mode',
            'spending is fixed at the projection’s draw — the rigid case; the guardrail figure re-walks the same paths with the spending rule applied',
          ],
        },
        drivenBy: 'Retirement return rate, return std deviation, inflation, annual spend, life expectancy, bequest target; portfolio at retirement sourced from full projection (all projection inputs apply). Historical mode ignores the return and std-dev inputs, and its portfolio is 100% S&P 500 whatever your allocation — it draws from real historical data instead, so it runs more optimistic than normal mode unless your return assumption is high.',
        useWhen: 'Understanding the probability of your portfolio lasting — not just the average case.',
      },
      {
        icon: '±', name: 'Variable Spending', id: 'variable',
        plain: "A spending rule where you spend a little less after weak markets and a little more after strong ones, to help your money last.",
        purpose: 'Models a rules-based way to flex retirement spending up or down based on how your portfolio is tracking: Guyton-Klinger guardrails (the default), amortization-based withdrawal or Vanguard dynamic spending. Cutting spending when markets are down prevents sequence-of-returns damage; raising it when ahead spends gains you would otherwise leave unspent.',
        metrics: [
          'Plan success rate with no spending rule vs. the same paths with the selected rule applied',
          'What flexibility is worth, in percentage points, and the years spending falls',
          'All three rules compared on the same markets: success, lifetime spending on a typical and a bad path, the worst year and the years spending falls',
          'Lifestyle spending across the middle 80% of markets under the selected rule',
          'For guardrails: year-by-year withdrawal rate vs. guardrail thresholds, and the CUT / RAISE signal and adjusted spend in each year the rule acts',
          'For amortization and Vanguard dynamic: the yearly change and the lifestyle spending it settles on, on the average-return path',
        ],
        calc: {
          formulas: [
            { f: 'initialRate = baseSpend / portfolioAtRetirement' },
            { f: 'upperGuard = initialRate × guardCeiling  (default 120% of initial rate)' },
            { f: 'lowerGuard = initialRate × guardFloor  (default 80% of initial rate)' },
            { f: 'currentRate = adjustedSpend / currentPortfolio  each year' },
          ],
          rules: [
            'if currentRate > upper → spend ×0.90  (capital preservation rule)',
            'if currentRate < lower → spend ×1.10  (prosperity rule)',
            'from Guyton & Klinger (2006) — same trigger direction and ±10% magnitude',
            'cumulative adjustment is bounded to 75%–150% of base spend; without a floor, compounding cuts drive spending toward zero and every plan "survives"',
            'only lifestyle spend flexes — healthcare, home carrying costs and taxes stay rigid',
            'a dollar less of lifestyle spend is a dollar less drawn, floored at zero',
            'both survival rates run down identical simulated return paths, so the gap is the spending rule alone',
            'both survival rates follow the top-bar Returns setting: on historical returns guardrails are worth little because the plan rarely runs hot, and Show both gives ranges, assumed to historical',
          ],
        },
        drivenBy: 'Spending rule; annual spend, guard floor %, guard ceiling %, SWR (guardrails); assumed return and bequest target (amortization); largest yearly raise and cut (Vanguard dynamic); retirement ages, return rates, return volatility, inflation, account balances; full projection inputs for the underlying portfolio trajectory and a Monte Carlo run with and without the rule',
        useWhen: 'Deciding whether a spending rule is worth adopting — and seeing how many lean years it would cost you.',
      },
      {
        icon: '△', name: 'Inflation', id: 'inflation',
        plain: "Shows how rising prices change how much you need to retire, by testing your plan against inflation rates from 2% to 5%.",
        purpose: 'Tests your plan against six inflation rates (2%–5%) to show how sensitive your FIRE target and portfolio are to inflation uncertainty. Higher inflation lowers real returns, meaning you need more invested today to coast and fewer real dollars at retirement.',
        metrics: [
          'Portfolio at retirement across 6 inflation scenarios',
          'Growth after inflation and CoastFIRE number per inflation rate',
          'Retirement-year FIRE target per scenario (spend is real; healthcare grows above inflation, with the Medicare cost from 65)',
        ],
        calc: {
          formulas: [
            { f: 'realRet(i) = (1 + nominal) / (1 + i) − 1  (Fisher equation applied per scenario)' },
            { f: "% funded = portfolio at retirement ÷ the target for the retirement year, not today's target" },
            { f: 'CoastFIRE number(i) = retirement-year FIRE target before Social Security / (1 + realRet(i)) ^ years', note: 'rises as inflation rises' },
          ],
          rules: [
            'tests 6 inflation rates: 2%, 2.5%, 3%, 3.5%, 4%, 5%',
            'higher inflation → lower real return → larger CoastFIRE number → portfolio shortfall',
            'full calcProjection() run with each inflation value independently',
          ],
          traces: ['realReturn', 'realReturnRetire'],
        },
        drivenBy: 'Nominal accumulation & retirement return rates (held fixed), base inflation assumption (swept across 6 values), annual spend, SWR, ages, account balances; full projection inputs for each inflation scenario',
        useWhen: 'Checking how sensitive your FIRE date is to inflation being higher than expected.',
      },
      {
        icon: '⏱', name: 'RMD Projections', id: 'rmd',
        plain: "Shows the minimum the IRS forces you to withdraw from pre-tax retirement accounts each year once you reach your 70s, and the tax that creates.",
        purpose: 'Projects the IRS-mandated Required Minimum Distributions from your pre-tax accounts starting in your 70s — 401(k), 457(b), Solo 401(k), Traditional IRA, SEP-IRA, and SIMPLE IRA. Large pre-tax balances can force significant taxable income.',
        metrics: [
          'Annual RMD per person from age 73 (or 75)',
          'Combined RMD and estimated tax bill each year',
          'RMD as a percentage of annual spending need',
          'IRS Uniform Lifetime Table divisors used',
        ],
        calc: {
          formulas: [
            { f: 'RMD = pretaxBalance / IRS_divisor, computed and forced independently per RMD-applicable kind' },
            { f: 'estimated tax = RMD × that year\'s retirement tax rate', note: 'federal + state, with no payroll tax, so it includes state tax on the RMD' },
            { f: 'RMD = prior 31 Dec balance in that family / Uniform Lifetime divisor', note: 'this year’s conversions and draws do not reduce it' },
            { f: 'RMD % of spend = RMD / annualSpend', note: 'how much exceeds your actual need' },
          ],
          rules: [
            "the employer-plan family (401k, 457(b), Solo 401(k)) never pools — each kind's own RMD must come from that same kind",
            'the IRA family (Traditional IRA, SEP-IRA, SIMPLE IRA) pools into one combined RMD, satisfiable from any member',
            'the "still working" exception (IRC §401(a)(9)(C) — defers RMDs from your current employer\'s plan while still employed there) only applies to a 401(k)/457(b): Traditional/SEP/SIMPLE IRA RMDs are forced starting at your RMD age regardless of employment status, and Solo 401(k) is never eligible either — a Solo 401(k) participant is always a 5%-or-greater owner of the plan sponsor (their own business), which the exception explicitly excludes',
            'HSA, Roth IRA, Roth 401(k), NQDC, and Inherited IRA are never in this pool — HSA/both Roth kinds have no RMD at all; NQDC and Inherited IRA have their own separate forced-distribution schedules instead (see their own Glossary entries)',
            'divisors from IRS Pub 590-B Uniform Lifetime Table (T.D. 9930, updated 2022)',
            'size: the balance sets it, so a larger pre-tax balance means a larger RMD. Money converted to Roth in earlier years is no longer in it, and the conversion was taxed in the year it was made',
            'example: age 73→26.5, age 80→20.2, age 85→16.0, age 90→12.2',
            'start age: born 1950 or earlier → 72 ;  born 1951–1959 → 73 ;  born 1960 or later → 75  (SECURE / SECURE 2.0)',
          ],
        },
        drivenBy: 'Pre-tax balances (P1 & P2): 401k, 457(b), Solo 401(k), Traditional IRA, SEP-IRA, SIMPLE IRA; birth years (determines SECURE 2.0 RMD start age: 73 or 75), effective tax rate, annual spend; projected balances at RMD start sourced from full projection',
        useWhen: 'Understanding the tax impact of large pre-tax balances in your 70s+.',
      },
      {
        icon: '◎', name: 'Survivor Planning', id: 'survivor',
        plain: "Shows whether the surviving partner's money would hold up if one of you died, at retirement or at an age you choose.",
        purpose: 'Models what happens if one partner passes away, at the year the household retires unless you choose another age on the tab. The survivor inherits the larger Social Security benefit, their own pension continues, and each of the deceased partner\'s pensions continues at its survivor-continuation share — but the survivor typically spends less and must fund a full retirement alone. Shows whether the portfolio remains sustainable in both scenarios.',
        metrics: [
          'Survivor annual spend (configurable % of couple spend)',
          'Survivor SS benefit (the higher of the survivor\'s own and the widow(er) benefit, reduced for the age the widow(er) benefit starts — real SSA widow(er) rule)',
          'Life insurance death benefit added to survivor\'s starting portfolio, when the death falls at or before the age cover ends, in today\'s dollars: death benefit ÷ (1 + inflation)^years to the death',
          'Portfolio trajectory: both alive vs. each survivor scenario',
          'Survivor tax filing single, and how much more that costs than the same income taxed jointly (the widow(er)\'s penalty)',
          'Year-1 draw (after tax) and the survivor\'s portfolio at age 90 per scenario, or at their age in the plan\'s last year when it ends sooner',
        ],
        calc: {
          formulas: [
            { f: 'survivorSpend = annualSpend × survivorSpendPct  (default 70%)' },
            { f: "survivorSS = max(survivor's own SS once claimed, deceased's SS × survivorBenefitFactor(survivor benefit start age, survivor's FRA) once started)", note: "SSA widow(er) rule: starting the survivor benefit before your survivor Full Retirement Age reduces it, from 71.5% at 60 to 100% at FRA. It starts apart from your own claim, at the age from 60 (or when widowed) to FRA that pays the most to life expectancy. A deceased who never claimed leaves their PIA plus credits earned before death; one who claimed before FRA leaves their PIA, capped at the greater of their reduced benefit or 82.5% of PIA (the widow(er)'s limit). The survivor FRA uses the widow(er) table (calcSurvivorFRA in ss.ts, 20 CFR 404.409(b)), so someone born in 1960 is 66 and 8 months, not 67" },
            { f: "survivor pension = own pensions (full) + Σ deceased partner's pensions × survivorContinuationPct, each still receiving its own COLA as if the original recipient had lived" },
            { f: 'survivor tax = single-filer federal tax (brackets, standard deduction, the 65+ additional and senior deductions, taxable Social Security) + state tax on survivor pension + taxable SS + pre-tax share × draw', note: 'IRMAA at the single-filer tiers is added to healthcare once on Medicare' },
            { f: "pre-tax share = pre-tax balances ÷ total balances on the retirement-year row (or a later death's); only that share of each draw is ordinary income, the Roth, taxable and cash share is untaxed" },
            { f: 'netDraw = max(0, survivorSpend + healthcare + IRMAA + survivor tax − survivorSS − survivor pension), solved by iterating because the tax depends on the draw', note: 'healthcare = (premium before 65, Medicare cost after) × (1 + healthcare inflation above general)^years from today, as in the main projection' },
            { f: 'realRet = (1 + returnRetire) / (1 + inflation) − 1  (Fisher equation)' },
          ],
          rules: [
            'each year, to the end of the projection: portfolio = max(0, (portfolio − netDraw) × (1 + realRet))',
            'couple baseline from calcProjection() (its rows end the "both alive" line at the first death); each survivor runs independently from the year of death, filing single from the first year (the year of death itself, and a qualifying-surviving-spouse window with a dependent child, are not modeled); the main projection applies the same survivor rules from the year after the first partner passes their life expectancy, and pays any life insurance still in force, untaxed',
            'a death before retirement follows the main projection, with the survivor\'s own pay and saving, up to the household\'s retirement year',
            `with a benefit cut set (${inputsPath('social-security')}), the year-1 draw and the trajectory use the share still paid; the survivor benefit shown is the scheduled amount, and the start-age choice ignores the cut`,
          ],
          traces: ['survivorSpend', 'survivorSSMax'],
        },
        drivenBy: `Survivor spend % — ${inputsPath('survivor')}; annual spend, SS benefits & claiming ages (both partners), pensions incl. survivor continuation % (${inputsPath('pensions')}), life insurance death benefits and the age cover ends (${inputsPath('life-insurance')}), healthcare and Medicare costs and their growth above inflation, retirement return rate, inflation, life expectancy; couple baseline from full projection`,
        useWhen: 'Ensuring the surviving partner is financially protected.',
      },
    ],
  },
  {
    label: 'Terms', icon: '§',
    tabs: [
      {
        icon: '§', name: 'Returns model', id: 'term-returns-model', navTab: 'dashboard',
        plain: "Which kind of market returns the success rate is tested against: random returns built from your own assumptions, or the real history of the US stock market.",
        purpose: "The top-bar Returns setting picks how Monte Carlo draws each year's market return. Assumed uses your return, inflation and volatility inputs. Historical resamples real S&P 500 returns from 1872 to 2025 in 5-year blocks, so real crashes and long bad stretches are in the sample. Show both turns each success rate into a range. Historical is all US stocks and one country's history, so treat it as an upper bound, not a forecast.",
        metrics: [], calc: {
          formulas: [
            { f: 'assumed: yearly real return ~ Normal(realRet, returnStdDev)\nrealRet = (1 + nominal return) / (1 + inflation) − 1' },
            { f: 'historical: yearly real return = a 5-year block of the 1872–2025 S&P 500 real-return series, resampled' },
          ],
          rules: [
            'in historical mode volatility is not used, and the return input only drives growth until you retire',
            'the Needs attention alerts and the Plan summary PDF always use assumed returns',
            'Compare can set the model per plan; a mixed comparison still names winners but marks those rows *',
          ],
        },
        drivenBy: '',
        useWhen: "Judging whether a low success rate comes from your plan or from cautious return assumptions: if it clears on history but not on your assumptions, the assumptions are doing the work.",
      },
      {
        icon: '§', name: 'SLCSP', id: 'term-slcsp', navTab: 'aca',
        plain: "The benchmark health insurance plan the government uses to work out your ACA subsidy. It is not necessarily the plan you buy.",
        purpose: "Second Lowest Cost Silver Plan — the ACA marketplace benchmark premium your subsidy dollar amount is calculated against. It is not necessarily the plan you actually buy; it's just the yardstick the subsidy formula uses. Look yours up at healthcare.gov (the second plan after sorting Silver plans by premium) — the Guided ACA setup on the ACA tab walks through it and ages the quote to the year you enroll.",
        metrics: [], calc: {
          formulas: [
            { f: 'subsidy = max(0, SLCSP premium − MAGI × applicable %)', where: [['applicable %', 'the share of MAGI you are expected to pay, from the IRS table for your income as a % of FPL']] },
          ],
          traces: ['acaBenchmark'],
        },
        drivenBy: '',
        useWhen: "The ACA marketplace benchmark premium your subsidy is calculated against — not the plan you have to buy.",
      },
      {
        icon: '§', name: 'ACA age curve', id: 'term-aca-age-curve', navTab: 'aca',
        plain: "The standard schedule for how much more ACA health plans cost as you get older, such as about 1.8 times the age-21 price at 50.",
        purpose: "The federal default schedule of how much a marketplace plan costs at each age relative to age 21 — about 1.28x at 40, 1.79x at 50 and 3.0x at 64 and older. It is why a quote you pull today at 45 understates what the same plan costs when you enroll at 55. Most states use it; a few use their own curve, and New York and Vermont don't price by age at all.",
        metrics: [], calc: {
          formulas: [
            { f: 'premium at age B = premium at age A × factor(B) ÷ factor(A)' },
          ],
        },
        drivenBy: '',
        useWhen: "Turning a healthcare.gov quote at your age today into the benchmark for the year you retire and enroll — the Guided ACA setup does this for you.",
      },
      {
        icon: '§', name: 'FPL', id: 'term-fpl', navTab: 'aca',
        plain: "The government's official poverty-line income, which rises with household size. Your income compared with it decides how much help you get with health insurance.",
        purpose: "Federal Poverty Level — the HHS income threshold your household income is compared against (as a %) to determine ACA subsidy eligibility and tier. It resets every year (updated with each app release) and scales up with household size.",
        metrics: [], calc: {
          formulas: [
            { f: 'FPL % = MAGI ÷ FPL for your household size\nFPL = base + (household size − 1) × per-person increment' },
          ],
          traces: ['acaFpl', 'acaFplPct'],
        },
        drivenBy: '',
        useWhen: "The HHS poverty-line income figure your MAGI is compared against, as a %, to size your ACA subsidy.",
      },
      {
        icon: '§', name: 'MAGI', id: 'term-magi', navTab: 'aca',
        plain: "Your income as measured for certain tax rules, including health insurance subsidies and Medicare surcharges. The exact way it is counted differs by rule.",
        purpose: "Modified Adjusted Gross Income — the income figure ACA subsidies and IRMAA surcharges are judged against. It is not one universal number: ACA/PTC's definition counts the FULL Social Security benefit, while ordinary federal income tax only counts its taxable (~0–85%) portion — the two contexts use different rules for the same underlying benefit.",
        metrics: [], calc: {
          formulas: [
            { label: 'Two definitions of the same income', f: 'ACA MAGI = other income + 100% of Social Security\nincome-tax income = other income + taxable Social Security (about 0–85%)', where: [['other income', 'wages, pensions, taxable withdrawals, conversions and gains']], note: 'The two contexts use different rules for the same benefit, which is why a household can sit in a low income-tax bracket and still be near an ACA subsidy threshold.' },
          ],
          traces: ['acaMagi'],
        },
        drivenBy: '',
        useWhen: "The income figure ACA subsidies and IRMAA are judged against — counts 100% of Social Security, unlike ordinary income tax.",
      },
      {
        icon: '§', name: 'IRMAA', id: 'term-irmaa', navTab: 'aca',
        plain: "An extra monthly charge on Medicare premiums if your income is high, based on your income from two years earlier.",
        purpose: "Income-Related Monthly Adjustment Amount — a Medicare Part B and Part D surcharge that kicks in above a MAGI threshold. Medicare prices it from your income two tax years earlier, and so does this app: a Roth conversion or home sale raises the surcharge two years later. The first years of a plan, the retirement year and the year after, and the two years after a partner's death (when the SSA-44 form is assumed filed, a setting under Healthcare costs), use that year's own income, and the tier ranges follow the filing status of the year the income comes from. Thresholds update with each app release.",
        metrics: [], calc: {
          formulas: [
            { label: 'Which income sets the surcharge', f: 'IRMAA MAGI (year Y) = MAGI of year Y − 2', note: 'The first years of a plan, the retirement year and the year after, and the two years after a partner’s death (when the SSA-44 form is assumed filed), use that year’s own income instead; the tier ranges follow the filing status of the year the income comes from.' },
          ],
        },
        drivenBy: '',
        useWhen: "The Medicare premium surcharge that kicks in once your income crosses a threshold.",
      },
      {
        icon: '§', name: 'Senior and 65+ deductions', id: 'term-senior-deductions', navTab: 'inputs',
        plain: "Extra tax deductions you get from age 65 that lower your federal taxable income.",
        purpose: "Two federal deductions that apply from the year you turn 65. The additional standard deduction (§63(f)) adds $1,700 per spouse on a joint return, or $2,100 for a single or head-of-household filer, and has no end date. The senior deduction (§151(d)(5)(C)) is an extra $6,000 per person for 2025 through 2028 only; it shrinks by 6 cents for every dollar of income over $75,000 ($150,000 joint) and is gone at $175,000 single or $250,000 joint, whatever the number of qualifying spouses. Both reduce federal taxable income, not MAGI, so they do not change ACA subsidies, IRMAA or how much Social Security is taxed. They are applied to federal tax only, never to the state calculation, and blindness is not modeled.",
        metrics: [], calc: {
          formulas: [
            { f: 'federal deduction = standard deduction + additional amount × people 65+ + (2025–2028 only) people 65+ × max(0, 6,000 − 6% × (MAGI − 75,000 or 150,000))' },
          ],
        },
        drivenBy: '',
        useWhen: "Understanding why a household's federal tax drops in the year someone turns 65, and why it rises again after 2028 when the senior deduction ends.",
      },
      {
        icon: '§', name: 'Self-employment tax and the QBI deduction', id: 'term-se-tax', navTab: 'inputs',
        plain: "The Social Security and Medicare tax a self-employed person pays on business profit, and the 20% deduction on that profit.",
        purpose: "Schedule C net profit carries self-employment tax: 15.3% on 92.35% of it, the 12.4% Social Security part only up to the wage base less any W-2 wages, the 2.9% Medicare part uncapped, and nothing under $400 of net earnings. Half of it is deducted from income. Solo 401(k), SEP and SIMPLE contributions are sized on net profit less that half. Below the threshold ($416,600 joint, $208,300 otherwise, 2027) the federal return also takes the qualified business income deduction: 20% of profit after those deductions, capped at 20% of taxable income. Above it the plan phases the deduction out as for a specified service business (consulting, medicine, law and the like) with no employees or business property, the conservative case, to nothing at $566,600 joint or $283,300 otherwise. Otherwise it never falls below $415.",
        metrics: [], calc: {
          formulas: [
            { f: 'SE tax = 12.4% × min(92.35% × profit, wage base − W-2 wages) + 2.9% × 92.35% × profit' },
            { f: 'QBI deduction = min(20% × (profit − SE tax ÷ 2 − plan contributions), 20% × taxable income) × phase-out' },
          ],
        },
        drivenBy: '',
        useWhen: "Understanding why self-employment earnings take home less than the same salary, and why a solo 401(k) holds less than 20% of profit.",
      },
      {
        icon: '§', name: 'Dividend and interest yield', id: 'term-taxable-yield', navTab: 'inputs',
        plain: "The dividends and interest a brokerage account pays out each year, which are taxed every year even if you reinvest them.",
        purpose: "Part of a taxable account's return arrives as dividends and interest rather than price growth. The yields you set are shares of the balance, inside the return you already set, not extra. Qualified dividends are taxed at long-term capital gains rates (0%, 15% or 20%), interest and non-qualified dividends at ordinary rates, both by your state, and both can owe the 3.8% net investment income tax. Both count in income for Social Security taxation, IRMAA and ACA subsidies every year. Reinvested, they add to cost basis, so later sales owe less.",
        metrics: [], calc: {
          formulas: [
            { f: 'yield this year = (qualified + ordinary yield) × taxable balance at the start of the year' },
            { f: 'tax = ordinary rate × ordinary yield + LTCG rate × qualified dividends (stacked above ordinary income) + state + NIIT' },
          ],
        },
        drivenBy: '',
        useWhen: "Seeing why a large brokerage account owes tax in years you withdraw nothing, and why it can raise ACA, IRMAA or Social Security tax.",
      },
      {
        icon: '§', name: 'Gain harvesting', id: 'term-gain-harvest', navTab: 'tax',
        plain: "Selling shares that have gained and buying them straight back, in a year the gain is taxed at 0%, so later sales owe less.",
        purpose: "Long-term gains are taxed at 0% while taxable income stays inside the lowest long-term gains band. In a low-income retired year, realising gain up to the top of that band and rebuying the same shares resets their cost basis at no federal capital gains tax, so a later sale in a higher-income year realises less gain. Roth conversions fill the band first. The extra income can still cost money: it can make Social Security taxable, most states tax it, it can owe the 3.8% net investment income tax, and it shrinks an ACA subsidy. Gains never sold get a stepped-up basis at death anyway.",
        metrics: [], calc: {
          formulas: [
            { f: 'harvest = largest gain with taxable income + all long-term gains ≤ top of the 0% band (and ACA MAGI ≤ 400% FPL while on a marketplace plan)' },
            { f: 'basis after = basis before + harvest' },
          ],
        },
        drivenBy: '',
        useWhen: "Deciding whether to switch on gain harvesting: the Withdrawal Sequencing tab shows lifetime tax and premiums saved against harvesting off.",
      },
      {
        icon: '§', name: 'Amortization-based withdrawal (ABW)', id: 'term-abw', navTab: 'variable',
        plain: "A spending rule that re-works each year how much you can spend so the portfolio would run down to your bequest target by the end of the plan.",
        purpose: "Each year the rule takes today's portfolio, the plan's remaining fixed costs and later income such as Social Security, and an expected return, and solves for the lifestyle spending that would spend the portfolio down to your bequest target by the plan's last year. Good markets raise spending and bad ones lower it, every year. It spends more than a rule that keeps a margin, so it fails more often when markets disappoint. In this app it moves lifestyle spending only, between 75% and 150% of the plan's. It is not VPW, which reads its rate from a published table by age and allocation.",
        metrics: [], calc: {
          formulas: [
            { f: 'portfolio = PV(fixed costs) + m × PV(planned lifestyle spending) + PV(bequest target)' },
            { f: 'lifestyle spending this year = planned × m, with m held between 75% and 150%' },
          ],
        },
        drivenBy: '',
        useWhen: "Comparing spending rules on the Variable Spending tab, or picking one under Strategies → Spending rule.",
      },
      {
        icon: '§', name: 'Vanguard dynamic spending', id: 'term-vanguard-dynamic', navTab: 'variable',
        plain: "A spending rule that aims each year's withdrawal at a fixed share of the portfolio, but limits how far spending can rise or fall from one year to the next.",
        purpose: "The rule takes the share of the portfolio your plan withdraws in its first retirement year and aims every later year's withdrawal at that share. Real lifestyle spending then moves toward the aim but rises at most 5% and falls at most 2.5% a year, Vanguard's illustrative ceiling and floor (Vanguard Research, 2020). Spending follows the markets more smoothly than a pure percentage of the portfolio. In this app it moves lifestyle spending only, between 75% and 150% of the plan's.",
        metrics: [], calc: {
          formulas: [
            { f: 'aim = first-year withdrawal rate × portfolio' },
            { f: "spending change from last year held between −2.5% and +5% (your settings)" },
          ],
        },
        drivenBy: '',
        useWhen: "Comparing spending rules on the Variable Spending tab, or picking one under Strategies → Spending rule.",
      },
      {
        icon: '§', name: 'AFR', id: 'term-afr', navTab: 'earlywithdrawal',
        plain: "A monthly interest rate published by the IRS, used here to size the payments in two of the three penalty-free early-withdrawal methods.",
        purpose: "Applicable Federal Rate — the IRS interest rate two of the three 72(t) SEPP withdrawal methods (Fixed Amortization and Annuitization) use to size the payment. Check irs.gov for the current month's 120% mid-term rate; using the rate from either of the two months before your SEPP starts is standard, IRS-permitted practice.",
        metrics: [], drivenBy: '',
        useWhen: "The IRS rate used to size a 72(t) SEPP payment under two of its three calculation methods.",
      },
      {
        icon: '§', name: 'PIA', id: 'term-pia', navTab: 'ssoptimizer',
        plain: "Your base Social Security benefit: the monthly amount at your full retirement age, before any early-claiming cut or later-claiming boost.",
        purpose: "Primary Insurance Amount — your Social Security benefit at exactly your own Full Retirement Age, before any early-claiming reduction or delayed-claiming credit is applied. You never enter this directly; the app derives it internally from whatever benefit amount you enter at your actual planned claiming age, since that's what SSA statements actually show you. Change the claiming age and the entered benefit is rescaled by the same factors.",
        metrics: [], calc: {
          formulas: [
            { f: 'benefit at your claiming age = PIA × claiming factor\nPIA = entered benefit ÷ claiming factor at your claiming age' },
          ],
          traces: ['p1PIA'],
        },
        drivenBy: '',
        useWhen: "Your Social Security benefit at exactly Full Retirement Age — the number spousal and survivor benefits are a % of.",
      },
      {
        icon: '§', name: 'FRA (Full Retirement Age)', id: 'term-fra', navTab: 'ssoptimizer',
        plain: "The age, 66 to 67 depending on when you were born, when you get your full Social Security benefit. Claim sooner and it is permanently smaller; claim later and it is larger.",
        purpose: "Full Retirement Age — the age (66–67, depending on birth year) Social Security treats as the baseline: claim before it and your monthly benefit is permanently reduced; claim after it and your benefit keeps growing up to age 70. It's also the threshold the real SSA spousal and survivor benefit reduction rules key off of.",
        metrics: [], calc: {
          formulas: [
            { label: 'Claiming early', f: 'claiming factor (before FRA) = 1 − 5/9% × months early (first 36) − 5/12% × months early (beyond 36)' },
            { label: 'Claiming late', f: 'claiming factor (after FRA) = 1 + 2/3% × months delayed, up to age 70' },
            { f: 'monthly benefit = PIA × claiming factor' },
          ],
        },
        drivenBy: '',
        useWhen: "The age SS benefits are neither reduced nor boosted — the reference point every early/delayed claiming adjustment is measured from.",
      },
      {
        icon: '§', name: 'SWR (Safe Withdrawal Rate)', id: 'term-swr', navTab: 'fire',
        plain: "The share of your savings you plan to withdraw each year in retirement. 4% is the classic rule of thumb.",
        purpose: "The % of your portfolio you plan to draw each year in retirement. 4% is the traditional rule of thumb (the '4% rule'), historically survivable over a 30-year retirement in most market scenarios; 3.5% or lower is more conservative for a longer horizon.",
        metrics: [], calc: {
          formulas: [
            { f: 'FIRE target before Social Security = (annual spend + healthcare) ÷ SWR' },
          ],
          traces: ['withdrawalRate'],
        },
        drivenBy: '',
        useWhen: "The % of portfolio you draw each year — the rate your whole FIRE target is built from.",
      },
      {
        icon: '§', name: 'Target before Social Security', id: 'term-gross', navTab: 'fire',
        plain: "The savings you would need if your portfolio paid for all your spending alone, with no Social Security or pension help. This is your FIRE target.",
        purpose: "The portfolio needed to fund your full spending from withdrawals alone, with no Social Security, pension, or bridge income subtracted — what this app means by your FIRE target. Every funded figure, the growth charts, the Projection table and the CoastFIRE number use it. FIRE Summary also lists what it comes to after Social Security, a smaller figure because it credits the benefits.",
        metrics: [], calc: {
          formulas: [
            { f: 'target before Social Security = (spend + healthcare) ÷ SWR', note: 'healthcare is the Medicare cost from 65, and grows above inflation in later years' },
          ],
          traces: ['fireTarget'],
        },
        drivenBy: '',
        useWhen: "Seeing what you'd need if Social Security and every other income source paid you nothing.",
      },
      {
        icon: '§', name: 'Real vs. nominal dollars', id: 'term-real-nominal', navTab: 'inputs',
        plain: "\"Real\" dollars are adjusted for inflation so they always buy what they do today; \"nominal\" dollars are the raw amounts on a future statement. This app shows real dollars.",
        purpose: `Real means adjusted for inflation — today's purchasing power. Nominal means the raw, un-adjusted number, the way it would actually appear on a bank statement in a future year. Every dollar figure this app displays is real (today's dollars); the two return-rate fields in ${inputsPath('assumptions')} are the one exception — they're entered nominal, and the app converts them to real automatically. Salary growth, home appreciation, and the healthcare/housing inflation-excess fields are already real: enter how much they beat inflation by, not the raw expected increase.`,
        metrics: [], calc: {
          formulas: [
            { f: 'real rate = (1 + nominal rate) ÷ (1 + inflation) − 1' },
          ],
          traces: ['realReturn'],
        },
        drivenBy: '',
        useWhen: "Real = adjusted for inflation (what this app displays everywhere); nominal = the raw, un-adjusted number.",
      },
      {
        icon: '§', name: 'Pro-rata basis', id: 'term-pro-rata', navTab: 'roth',
        plain: "The IRS rule that when an account mixes taxed and untaxed money, each withdrawal or conversion takes a proportional slice of both, so you cannot pull out the tax-free part first.",
        purpose: "The IRS rule that a withdrawal or conversion from a mixed account — part after-tax contributions or basis, part pre-tax money or earnings — is taxed proportionally across the whole balance. You cannot cherry-pick the tax-free portion first. It governs nondeductible Traditional IRA conversions and Roth 401(k) withdrawals; a Roth IRA is the one notable exception, since the law lets ordinary contributions come out first, tax- and penalty-free, ahead of conversions and earnings.",
        metrics: [], calc: {
          formulas: [
            { f: 'tax-free share of a withdrawal or conversion = after-tax basis ÷ total balance' },
          ],
        },
        drivenBy: '',
        useWhen: "Why you can't withdraw just the tax-free part of a mixed pre-tax/after-tax account — the IRS taxes it proportionally instead.",
      },
      {
        icon: '§', name: 'RMD', id: 'term-rmd', navTab: 'rmd',
        plain: "The minimum the IRS requires you to withdraw from pre-tax retirement accounts each year once you reach age 73 or 75, whether or not you need it.",
        purpose: "Required Minimum Distribution — the IRS-mandated minimum annual withdrawal from pre-tax retirement accounts, starting at age 73 (or 75, depending on birth year, under SECURE 2.0). It's forced taxable income whether or not you actually need the money that year, which is why Roth conversions before RMD age are a common way to shrink future RMDs.",
        metrics: [], calc: {
          formulas: [
            { f: 'RMD = pre-tax balance ÷ IRS divisor for your age', where: [['divisor', 'from the IRS Uniform Lifetime Table']] },
          ],
        },
        drivenBy: '',
        useWhen: "The minimum you're forced to withdraw (and pay tax on) from pre-tax accounts once you reach 73 or 75.",
      },
      {
        icon: '§', name: '72(t) / SEPP', id: 'term-sepp', navTab: 'earlywithdrawal',
        plain: "A schedule of equal yearly payments that lets you take money from a retirement account before 59½ without the 10% penalty, as long as you stick to it.",
        purpose: "Substantially Equal Periodic Payments — an IRS-approved way (IRC §72(t)) to withdraw from a pre-tax account before age 59½ without the usual 10% early-withdrawal penalty, in exchange for committing to a fixed payment schedule for at least 5 years or until you turn 59½, whichever is later. Changing the amount mid-stream retroactively triggers the penalty on everything already withdrawn.",
        metrics: [], drivenBy: '',
        useWhen: "How to tap a pre-tax account penalty-free before 59½, in exchange for a fixed, hard-to-change payment schedule.",
      },
      {
        icon: '§', name: 'Bridge income / bridge years', id: 'term-bridge', navTab: 'fire',
        plain: "The years between retiring and when Social Security and Medicare start, which need extra savings to cover.",
        purpose: "The gap years between retiring and your steady-state income sources — Social Security, Medicare — actually starting. \"Bridge income\" is any part-time work or consulting income you use to help cover that gap; the \"bridge premium\" is the extra portfolio needed on top of your steady-state target to cover the years without those sources.",
        metrics: [], calc: {
          formulas: [
            { f: 'bridge premium = present value of (bridge-year draw − steady-state draw)' },
          ],
          traces: ['bridgeTarget'],
        },
        drivenBy: '',
        useWhen: "The years between retiring and Social Security/Medicare kicking in — and any income you use to help cover them.",
      },
      {
        icon: '§', name: 'CoastFIRE number', id: 'term-coast', navTab: 'coast',
        plain: "The amount you need saved today so that you could stop saving and still reach your retirement goal through investment growth alone.",
        purpose: "The portfolio balance at which you could stop contributing entirely, today, and still reach your FIRE target by your planned retirement age from investment growth alone. Reaching your CoastFIRE number doesn't mean you're done saving — it means you could be, if you chose to, and every dollar you keep contributing past it is optional acceleration rather than a requirement.",
        metrics: [], calc: {
          formulas: [
            { f: 'CoastFIRE number = FIRE target before Social Security at retirement age ÷ (1 + real return)^{years to retirement}' },
          ],
          traces: ['coastFire'],
        },
        drivenBy: '',
        useWhen: "The point where you could stop contributing and still hit your FIRE target on time, from growth alone.",
      },
    ],
  },
]

export type EntryKind = 'tab' | 'concept' | 'term'

// A concept is an entry that explains a feature whose fields live on the Inputs tab (it has
// no tab of its own); a term is a bare definition. Derived so the 48 entries need no flag.
export function kindOf(entry: { id: string; navTab?: string }): EntryKind {
  if (entry.id.startsWith('term-')) return 'term'
  return entry.navTab === 'inputs' ? 'concept' : 'tab'
}

function DetailPanel({ tab, onNav, inputs, mathTab, onMathTab }: {
  tab: Tab
  onNav: (tab: string) => void
  inputs: FireInputs
  mathTab: MathSection | null
  onMathTab: (t: MathSection) => void
}): React.JSX.Element {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>

      {/* Header */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <span style={{ fontSize: 16, lineHeight: 1, color: 'var(--accent2)' }}>{tab.icon}</span>
          <h2 style={{ fontSize: 18, fontWeight: 600, color: 'var(--text)' }}>{tab.name}</h2>
        </div>
        <button className="btn primary" onClick={() => onNav(tab.navTab ?? tab.id)}>
          Open Tab →
        </button>
      </div>

      <p className="glossary-plain">{tab.plain}</p>

      <div className="card" style={{ gap: 0 }}>
        <CardTitle level={3}>In Detail</CardTitle>
        <p style={{ fontSize: 13, color: 'var(--text2)', lineHeight: 1.75, margin: 0 }}>{tab.purpose}</p>
      </div>

      {/* Two column: metrics + driven by */}
      <div className="g2" style={{ gap: 14 }}>
        <div className="card" style={{ gap: 0 }}>
          <CardTitle level={3}>Key Metrics Shown</CardTitle>
          <ul style={{ margin: 0, paddingLeft: 18, display: 'flex', flexDirection: 'column', gap: 6 }}>
            {tab.metrics.map((m, i) => (
              <li key={i} style={{ fontSize: 13, color: 'var(--text2)', lineHeight: 1.6 }}>{m}</li>
            ))}
          </ul>
        </div>

        <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div>
            <CardTitle level={3}>Driven By</CardTitle>
            <p style={{ fontSize: 13, color: 'var(--text2)', lineHeight: 1.65, margin: 0 }}>{tab.drivenBy}</p>
          </div>
          <div>
            <CardTitle level={3}>Use When</CardTitle>
            <p style={{ fontSize: 13, color: 'var(--text2)', lineHeight: 1.65, margin: 0, fontStyle: 'italic' }}>{tab.useWhen}</p>
          </div>
        </div>
      </div>

      <MathCard entry={tab} entryId={tab.id} homeTab={tab.navTab ?? tab.id} inputs={inputs} tab={mathTab} onTab={onMathTab} onNav={onNav} />

    </div>
  )
}

// navTab is the tab route "Open Tab →" navigates to; defaults to id when absent. Split
// from id because id also doubles as the React list key / expandedId — a concept (like
// Traditional IRA) whose fields live on an existing tab (Inputs) needs a unique id of its
// own without losing the ability to navigate to that tab's real route.
type Tab = { icon: string; name: string; id: string; navTab?: string; flag?: FlagName; plain: string; purpose: string; metrics: string[]; calc?: EntryMath; drivenBy: string; useWhen: string; keywords?: readonly string[] }

// An entry with a flag documents a feature still hidden behind it, so it stays out until the flag is on. An entry that
// documents a tab takes the tab's own name, and is still found by the names the tab used to have.
export const SECTIONS = ALL_SECTIONS.map(s => ({
  ...s,
  tabs: s.tabs.filter(t => !t.flag || FLAGS[t.flag]).map((t): Tab => ({ ...t, name: TAB_TITLES[t.id] ?? t.name, keywords: TAB_KEYWORDS[t.id] })),
}))

const ALL_GROUPS = 'all'
const ENTRIES = SECTIONS.flatMap(s => s.tabs)
const GROUP_OF = new Map(SECTIONS.flatMap(s => s.tabs.map(t => [t.id, s.label] as const)))
const GROUP_ICONS = new Map(SECTIONS.map(s => [s.label, s.icon] as const))

export function Glossary({ onNav, inputs, glossaryTarget }: TabProps): React.JSX.Element {
  const p2on = inputs.p2Enabled !== 0
  const initialId = glossaryTarget && GROUP_OF.has(glossaryTarget) ? glossaryTarget : ENTRIES[0].id
  const [query, setQuery] = useState('')
  const [kind, setKind] = useState<KindFilter>('all')
  const [selectedId, setSelectedId] = useState(initialId)
  const [group, setGroup] = useState(GROUP_OF.get(initialId)!)
  const [navHidden, setNavHidden] = useState(false)
  const [mathTab, setMathTab] = useState<MathSection | null>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const detailRef = useRef<HTMLDivElement>(null)

  // Arrival from a GlossaryLink elsewhere in the app — select that entry and its group.
  // glossaryTarget is App.tsx state set right before navigating here.
  const [prevTarget, setPrevTarget] = useState(glossaryTarget)
  if (prevTarget !== glossaryTarget) {
    setPrevTarget(glossaryTarget)
    if (glossaryTarget && GROUP_OF.has(glossaryTarget)) {
      setQuery('')
      setKind('all')
      setSelectedId(glossaryTarget)
      setGroup(GROUP_OF.get(glossaryTarget)!)
    }
  }

  useEffect(() => { detailRef.current?.scrollTo?.({ top: 0 }) }, [selectedId])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey) return
      const el = document.activeElement
      if (el instanceof HTMLElement && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return
      e.preventDefault()
      setNavHidden(false)
      requestAnimationFrame(() => searchRef.current?.focus())
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])

  const hitsFor = (q: string, k: KindFilter) =>
    searchEntries(ENTRIES, q).filter(h => k === 'all' || kindOf(h.entry) === k)
  const inGroup = (g: string) => (h: { entry: Tab }) => g === ALL_GROUPS || GROUP_OF.get(h.entry.id) === g

  // A query or type filter can empty the current group or hide the open entry; fall back to
  // All groups, then to the first visible entry, so the nav never points at nothing.
  const refilter = (q: string, k: KindFilter) => {
    const base = hitsFor(q, k)
    const g = group !== ALL_GROUPS && !base.some(inGroup(group)) ? ALL_GROUPS : group
    const visible = base.filter(inGroup(g))
    setQuery(q)
    setKind(k)
    setGroup(g)
    if (visible.length > 0 && !visible.some(h => h.entry.id === selectedId)) setSelectedId(visible[0].entry.id)
  }

  const trimmed = query.trim()
  const hits = hitsFor(query, kind)
  const visible = hits.filter(inGroup(group))
  const groups: NavGroup[] = [
    { id: ALL_GROUPS, label: trimmed ? 'All results' : 'All entries', icon: '∗', count: hits.length },
    ...SECTIONS.map(s => ({ id: s.label, label: s.label, icon: s.icon, count: hits.filter(inGroup(s.label)).length })),
  ]
  const rows: NavRow[] = visible.map(h => ({
    id: h.entry.id, icon: h.entry.icon, name: h.entry.name, kind: kindOf(h.entry),
    plain: h.entry.plain, group: GROUP_OF.get(h.entry.id)!, matched: h.fields,
  }))
  const selected = ENTRIES.find(e => e.id === selectedId)!
  const selectedGroup = GROUP_OF.get(selected.id)!

  return (
    <div className="glossary">
      <div className="note">
        These descriptions cover the full two-person household model. Person 2 (partner) is optional — when the partner toggle is off in {inputsPath('people')}, all P2 columns, rows, and metrics described here are hidden and the app runs as a solo plan.{!p2on && ' Your plan is currently solo, so P2 content is hidden throughout the app.'}
      </div>

      <div className="glossary-body" data-nav={navHidden ? 'hidden' : 'shown'}>
        <GlossarySearch query={query} onQuery={q => refilter(q, kind)} kind={kind} onKind={k => refilter(query, k)} inputRef={searchRef} />
        <GlossaryGroups groups={groups} active={group} onSelect={setGroup} />
        <GlossaryEntries
          rows={rows}
          heading={group === ALL_GROUPS ? groups[0].label : group}
          query={query}
          selectedId={selectedId}
          onSelect={setSelectedId}
          grouped={group === ALL_GROUPS && !trimmed}
        />
        <div className="glossary-detail" ref={detailRef}>
          <div className="glossary-crumb">
            <button className="btn pill" aria-pressed={!navHidden} onClick={() => setNavHidden(v => !v)}>☰ Browse</button>
            <span>{GROUP_ICONS.get(selectedGroup)} {selectedGroup}</span>
          </div>
          <div id={`glossary-${selected.id}`}>
            <DetailPanel key={selected.id} tab={selected} onNav={onNav} inputs={inputs} mathTab={mathTab} onMathTab={setMathTab} />
          </div>
        </div>
      </div>
    </div>
  )
}
