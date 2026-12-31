# Warnings — what needs attention

← Back to the [README](../../README.md).

Corollary flags what looks wrong or incomplete in your plan. It doesn't give general advice, and a clean plan shows nothing. Warnings show up in five places, all computed locally from your inputs with no network calls (the one button that goes online, **Check for updates**, does so only when clicked):

- **Beside the field, on the Inputs tab.** An amber box at the top of the section that owns the problem. These are entries that can never take effect or look like typos:
  - A pension, windfall, life expense or long-term-care episode with an amount but no age.
  - A Roth conversion, bridge income or career break whose age window is empty, or a bridge income window that ends before that person retires (bridge income only offsets spending in retirement years).
  - Roth conversions switched on whose pre-tax 401(k) stays empty through every year of the conversion ages, counting contributions made before then (these conversions only draw on the pre-tax 401(k)).
  - A yearly IRA to Roth conversion for someone whose Traditional IRA is empty in every year.
  - A SEPP that starts before that person retires.
  - A SEPP that is on with no usable start age or an interest rate above the always-safe 5% floor.
  - A SEPP the plan breaks: in some year it takes more from the series' account than the series pays, so the 10% penalty the series had spared on every earlier payment is due that year (IRC §72(t)(4)).
  - A mortgage rate that looks like a whole number, or a 0% rate on a financed home (modeled as an interest-free loan).
  - A home you own now with a figure missing (its value, or the payment or years left on a balance), or figures that can't all be right: a payment too small to clear the balance in the years left, or one so large it would mean a rate above 12%. The plan keeps your payment and moves the payoff date.
  - Owing more than the home is worth, or PMI that is no longer charged.
  - A home that sells at retirement with no purchase price entered, when the sale could be taxed. The plan then uses today's value as the price paid.
  - A purchase or expense dated in the past.
  - A debt or vehicle loan with no payment.
  - Overlapping spending phases.
  - An HSA contribution over the IRS limit, or an HSA spend far above your modeled healthcare cost.
  - A Solo 401(k) or SIMPLE IRA with no self-employment earnings.
  - A Social Security claim before full retirement age while you are still earning above the yearly limit, with how much is withheld (the withheld months are credited back at full retirement age).
  - A Social Security claiming age below 62, which the plan would pay too early, or above 70, with how many years of benefits that leaves out. The plan keeps the age you typed. Someone already past that age sees nothing.
  - No salary for someone still working.
  - A 0% contribution rate, or one below the employer match, with the share of the match the projection leaves out.
  - Life insurance whose cover ended before today, so the plan never pays it. A blank "Cover ends at age" means the retirement age.
  - An implausible return, inflation or salary-growth assumption.
  - A debt rate above 40% or a vehicle loan rate above 30%, which is usually a whole number typed into a percentage field.
  - No state picked.
  - Head of household with a household size of 1, since head of household needs a qualifying dependent.
  - In the ACA inputs: a couple with a household size of 1, an expanded-Medicaid setting that contradicts your state (the one you will live in by the first ACA year, if you plan a move), a benchmark quote for someone who goes straight to Medicare, no benchmark quote at all for a household retiring before 65 (the flat healthcare cost is used and the subsidy is not modelled), and a "covered by a partner's plan" switch that can never apply.
- **The Dashboard's "Needs attention" box**, at the top, with a button on each item that opens the tab or Inputs section to fix it. Where one input is the cause, the button names it ("Change withdrawal rate →") and puts the cursor in that field.
  - It carries every warning above (so one in a section you haven't opened still shows) plus these plan-level ones:
    - A blank Social Security benefit or healthcare cost. This is the same per-person check behind the wizard hub's "Worth adding next". The "I have no Social Security benefit" switch clears the Social Security half for that person, and a partner's benefit that gives you a spousal top-up does the same.
    - No retirement spend or withdrawal rate.
    - Pay that does not cover taxes, housing, spending, debts and planned contributions, this year or in later working years (once those add up to $5,000). The projection does not take the shortfall out of savings, except during a career break or once someone has retired.
    - A plan success rate below 70% (shown only when the can-retire alert below doesn't already say it; a rate under 1% reads "under 1%").
    - A projected portfolio under 85% of the FIRE target before Social Security at retirement, or today's portfolio once you have retired, when the plan success rate is also below 85%. A plan that clears the success bar shows nothing. While the simulation is running this one waits for it.
    - An age you can retire at (85% success) later than your planned retirement.
    - A withdrawal rate above 4.5%.
    - Early-withdrawal penalties the plan actually pays, with the total, when no SEPP is on (the Rule of 55 toggle covers a 401(k) when you leave that employer at 55 or later). A plan that retires early but never needs its pre-tax money before 59½ shows nothing.
    - Spending above 80% of household gross income. Once one partner has retired, that income includes their Social Security, pension and other income as well as the other's pay.
    - Savings that are all pre-tax.
    - This version's tax figures older than the calendar year (from 1 January after the year they were published for). **Check for updates** looks for a newer release, as Settings → Check for updates does; the app makes no request until you click it.
    - Account balances last entered or confirmed in an earlier calendar year than the plan now starts in, so the saving, withdrawals and growth since then are missing from every result. **Update balances →** opens the check-in form's card on Net Worth (it reads **Open check-ins →** once you record check-ins; a plan whose only balance is an inherited IRA goes to that section of Inputs), and **Balances are still correct** clears it for the year. See [Updating balances](maintenance.md#updating-balances) for what counts as an update.
  - A benchmark premium alone does not count as a healthcare cost: the FIRE target reads only the flat pre-Medicare figure, so the box and the "Worth adding next" list still ask for it.
- **Compare**, when one of the selected scenarios runs out of money before 90 and another does not (checked for every pair). It also shows a "Worth knowing" note that lists which assumptions (retire age, spend, life expectancy, bequest, withdrawal rate, returns, household) differ between the plans. A solo plan next to a couple is reported once, as a household difference (with filing status folded in when it differs too); person 2's life expectancy and retire age are only compared between plans that both have a person 2.
- **The Setup Wizard**, inline as you go through Core.
- **A tab's Tab inputs panel**, under "Needs attention" at the top, when a warning belongs to one of the inputs that tab runs on. It carries the same fix button as the Dashboard box.
