# Getting started

First-run setup and the Inputs tab. ← Back to the [README](../../README.md).

## First run — Guided Setup wizard

The first time you open the app, the Setup Wizard opens on its own as a welcome screen (only on a true first launch, with no saved plan on disk; an existing plan never triggers it).

- Close it any time, and reopen it later from the sidebar button: **✦ Start Here ✦** before you've begun, **✦ Resume Setup ✦** once you've started and closed it, and **Revise setup** once you've reached Your Plan or your plan holds data.
- Its opening screen offers three choices: **"Walk me through it"** starts the 5-step walkthrough below with inline context and warnings; **"Just the inputs, please"** skips the walkthrough entirely and opens the **Inputs** tab on its first group for manual entry; **"Load sample & go to dashboard →"** loads a fully worked example couple, shows every field the sample fills on the Inputs tab, and jumps straight to the Dashboard so you can see what a funded plan looks like before entering your own numbers. A short notice beneath the three choices states that Corollary is a planning tool, not financial or tax advice.
- If the plan on screen is still mostly the sample, "Walk me through it" first asks whether to **Start blank** or **Keep these values**. Starting blank keeps a backup copy of the old plan and can be undone. While most of the numbers are the sample's, the top bar shows a **Sample plan** tag beside the tab's name.
- **"Take a quick tour"** sits at the bottom of both the opening screen and Your Plan. It closes the wizard, opens the Dashboard and starts the [Quick tour](#quick-tour). It doesn't change your setup progress.
- To start a fresh plan later, use **Reset ALL inputs to defaults** under Settings ▾ → Reset or delete… (see [Settings menu actions](settings-and-data.md#settings--menu-actions)).
- Whichever you pick, the wizard (and the Inputs tab) stays available afterward.

**"Walk me through it"** runs a fixed sequence called **Core** — the same **5 steps** whether you plan solo or with a partner. "Planning with a partner?" is the first question (on by default for a fresh plan); with it on, each step shows your partner's fields below yours, under your partner's name:

| Step | Title | What it collects |
|------|-------|-----------------|
| 1 | You & your partner | The partner toggle (it also sets the filing status: married filing jointly with a partner, single without), then each person's name, birth year, target retirement age, and life expectancy |
| 2 | Income | Each person's salary |
| 3 | Savings | Each person's current balances (401k, Traditional IRA, Roth IRA, Taxable, Cash), 401k contribution rate and employer match, one row each with a column per person. **Add Roth 401(k) or HSA** shows those two balances; it opens by itself when either holds a value |
| 4 | Spending, target & state | Current annual household spending, annual spend in retirement (both without income tax or the loan payments you enter as debts; the retirement figure also without healthcare and home carry costs, all of which are added on top; include any rent you will pay in retirement, which is not), safe withdrawal rate, and your **state** (real state income tax brackets, or a **Custom flat rate** you type yourself; a state also sets the expanded-Medicaid flag for the ACA model). You can skip the state: the wizard says once that the plan will use a flat rate, then lets you continue. That, or closing the wizard early, leaves it unchosen (the sample plan comes with North Carolina already picked), which computes as Custom until you pick one (a warning asks you to pick a state only while it's unchosen, not after a deliberate Custom) |
| 5 | Social Security & healthcare | Each person's monthly Social Security benefit and claiming age, yearly premium before 65 and yearly Medicare costs, then a first look at your retirement target. It asks only what still applies: nobody already 65, or still covered by a job until then, is asked for a premium. **Not sure, skip** beside either heading leaves it blank. Switch on **I have no Social Security benefit** if you have none |

Everything Core doesn't ask about keeps its default — no salary growth or bonus, no IRA or HSA contributions, and this year's default return and inflation assumptions. Social Security and healthcare costs start at $0, so if you skip them the plan has no benefit income and no healthcare spending until you add them.

Finishing Core lands you on **Your Plan** — a hub showing your FIRE target today, before Social Security (the same one the Dashboard shows, so a turned-off partner's healthcare cost and balances are left out) and % funded, cash included as on the Dashboard, followed by two lists:

- **Worth adding next** — per person, whichever of Social Security (a benefit, or a claiming age for a benefit you've entered) and healthcare costs (an ACA premium if you retire before 65, and a Medicare cost) you skipped or left blank, each with a line on what leaving it blank does to the plan and a button that opens its Inputs section. The Social Security section's **Guided Social Security setup** button takes you the rest of the way: it links to ssa.gov for your statement, then enters each person's monthly benefit and claiming age.
  - The statement assumes you keep earning what you earned last year until you claim. If you will stop earlier, your benefit will be lower: use the calculator in your my Social Security account and enter the earnings you expect from now on.
  - Enter the benefit for the claiming age beside it. If you change the age later, the benefit is rescaled to match, and one Undo restores both.
  - If you have no Social Security benefit — a public employee in a job outside Social Security, for example — switch on **I have no Social Security benefit** to clear that item; the same switch sits in the wizard's last step and in the Inputs tab's Social Security section.
  - Entering a benefit later makes the switch moot, and **Reset ALL inputs to defaults** clears it.
- **Refine your plan** — optional cards, grouped under the Inputs tab's groups. Each card closes the wizard and opens the Inputs tab at one section:

| Group | Card | Opens |
|-------|------|-------|
| Income | Social Security | Inputs → Income → Social Security — each person's benefit and claiming age |
| Balances | Other retirement accounts | Inputs → Balances → Balances, where Show more fields adds the 457(b), Solo 401(k), SEP-IRA and SIMPLE IRA balances |
| Balances | Inherited IRAs & deferred comp | Inputs → Balances → Inherited IRAs & deferred comp — inherited IRA entries and NQDC deferrals |
| Retirement | Spending phases | Inputs → Retirement → Spending — any number of spend phases by age range (e.g. active travel years, slow-go years). A phase overrides current spending before retirement and the retirement spend target after it; where phases overlap, the first covering an age wins |
| Retirement | Healthcare costs | Inputs → Retirement → Healthcare costs — each person's ACA premium before 65 and Medicare cost |
| Home & debts | Home | Inputs → Home & debts → Home — a home you plan to buy (price, down payment, mortgage terms) or one you own now (value today, balance owed, payment, years left), with property tax, carry costs (and how much of them is home insurance, so the Real Estate tab can show your full mortgage payment), PMI if you put less than 20% down, real appreciation. Carry costs continue into retirement if you keep the home; selling at retirement ends them and moves the equity — net of capital gains tax above the §121 exclusion — into taxable (so home equity reads $0 from the retirement year on; the Real Estate tab's "Home equity at retire" card quotes the equity the sale releases rather than that $0) |
| Home & debts | Debt & vehicles | Inputs → Home & debts → Debts; vehicle loans are the next section down |
| Life events | Life events | Inputs → Life events — career breaks, life insurance death benefits and the age cover ends, one-time expenses, windfalls, and long-term care episodes |
| Strategies | Advanced strategies | Inputs → Strategies → Roth conversions; the group's other sections (spending rule, bridge income, survivor planning, IRS limits) are in the tree below it |
| Strategies | 72(t) SEPP *(shown only when Person 1 targets retirement before 60, or once SEPP is enabled)* | Inputs → Strategies → 72(t) SEPP — Substantially Equal Periodic Payments planner: source account, start age, annual amount, AFR |

A card opens its Inputs section and, for an advanced field that is still hidden, reveals it. Open any card in any order, or skip it entirely — a card you've entered data into shows a ✓, so you can see what's left at a glance. (Advanced strategies is the one exception — its fields already carry sensible defaults, so it never shows a ✓.) The **Inputs** tab covers anything you never get to.

**Live validation.** As you go through Core, each step is sanity-checked — a birth year that puts you over 100, a life expectancy before retirement, all balances at $0, a 0% 401k rate or one below the employer match, a low household savings rate, a withdrawal rate above 5%, a claiming age outside 62 to 70 — with warnings inline. Press **Next →** with a birth year, retirement age, every salary, every balance, the state, Social Security or a healthcare cost still blank and the wizard points it out once. It does the same when someone under 59½ has a retirement age they have already reached, because the plan then treats them as retired. Fill it in, or choose **Continue anyway →**.

Checks on everything Core doesn't collect — overlapping spending phases, a mortgage rate that looks like a whole number, debt with no payment, an HSA contribution over the IRS limit, and more — show on the Inputs tab instead, beside the field, along with a 0% contribution rate or one below the employer match for either partner.

**Resume where you left off.** Progress is saved as you move through Core.

- If you close the wizard before finishing, the sidebar button changes from **✦ Start Here ✦** to **✦ Resume Setup ✦** and reopening it offers "Resume where you left off" alongside the start-over options — picking it returns you to your last Core step (a step saved by an older version of the wizard maps to the step that now collects it).
- Reaching Your Plan completes setup, even with answers skipped. The button then reads **Revise setup**, and reopening it offers **Open Your Plan** first.
- Choosing "Just the inputs, please" or loading the sample plan also completes it.

## Quick tour

An 11-tile walkthrough of where things live, started on demand from **Take a quick tour** in the Guided Setup wizard. It never runs by itself.

- Each small tile points at one place in the app, and the rest of the screen dims. Use **Next →** and **←**, or the → and ← keys. **✕** or Esc leaves at any point, and **Finish** closes it on the last tile.
- The stops are: the **⚙ Inputs** button (with its Undo), clicking a number to trace it, the **⚙ Tab inputs** button, the **Returns** switch, the Risk & Longevity stress tests, the Plan Optimizer, Scenarios and Compare, check-ins, the Settings menu (Plan Summary PDF, export/import, themes) and the sidebar with the Glossary and the search.
- A tab that is switched off in your build drops its tile, and the "N of 11" count shrinks to match. A tile for a tab inside a collapsed sidebar group points at the group heading instead.
- The tour doesn't change your plan or anything you've entered. Start it again any time from the wizard.

## After the wizard — Inputs tab

The **[Inputs](../features.md#inputs)** tab is the master configuration screen: eight group tabs on the left, each showing one table with collapsible sections and a column per person, and your last change with **Undo** and **Redo**. Every field is covered in [Features → Inputs](../features.md#inputs): the full group and section table, which fields stay hidden until they hold a value, and how state tax and solo mode work. Analysis tabs derive all their numbers from these values, so keep them current and every tab updates automatically. See also [Maintaining your inputs over time](maintenance.md).

**Typing numbers.** Clicking or tabbing into a number selects it, so typing replaces it; click again to place the cursor.

- Enter, Tab or a click elsewhere saves the value. Closing or hiding the window saves it too.
- Escape puts the old value back. In a dialog, a second Escape closes the dialog.
- Dollar amounts take "250k", "1.2m", "$1,234.56" and "(1,000)" for a negative. A comma used as a decimal point ("1.234,56" or "1,5") is refused, and the old value stays.
- Percentages, ages and terms are held to a range, and a note beside the field says so.

To jump straight to any field, tab or Glossary entry, press **Search** at the top (or ⌘K, Ctrl+K on Windows) and type part of its name or an everyday word for it; see [Command palette](../features.md#command-palette).

To take back a change, press ⌘Z (Ctrl+Z on Windows) on any tab; ⇧⌘Z (Ctrl+Y) makes it again. While you are typing in a field those keys undo your typing instead. See [Undo and redo](settings-and-data.md#undo-and-redo).

Everything works from the keyboard: Tab moves through the controls, **Skip to content** is the first stop, every dialog closes with Escape, and ⌘ or Ctrl with + / − zooms the window. See [Accessibility](../features.md#accessibility).

## Finding your best plan

Once your inputs are in, the **[Plan Optimizer](../features.md#plan-optimizer)** (sidebar, **Optimization**) tries combinations of retirement age, Social Security claim ages, withdrawal order, Roth conversions and gain harvesting together, and shows the one that best meets a goal you pick: retire earliest, spend the most, or leave the most. It keeps your plan unless something clearly beats it, and **Apply** can be undone like any other change.

Taxable money can save tax two more ways, both under Inputs → Strategies and Inputs → Balances: switch on **gain harvesting** to realise gains in 0% years, and set your account's **dividend and interest yield** so the plan taxes them every year. Withdrawal Sequencing shows what harvesting saves, or costs, against leaving it off.

If you would change your spending with the markets in retirement, pick a **spending rule** on the **[Variable Spending](../features.md#variable-spending)** tab (or in Inputs → Strategies → Spending rule): guardrails, amortization or Vanguard dynamic. The tab compares all three on the same simulated markets: how often each plan lasts, how much each lets you spend over a lifetime, and how far spending falls in a bad stretch. The success rate with flexible spending on other tabs then follows your choice. The headline Plan success rate never flexes, so it is the same under every rule.

## Tracing a number

Any number marked as traceable can explain itself. Today that is the **CoastFIRE number**, **FIRE target**, **portfolio today**, **funded today**, **progress to the CoastFIRE number**, **portfolio at retirement**, **real return** (accumulation and retirement) and **effective withdrawal rate**, wherever they appear on the Dashboard, the CoastFIRE tab and FIRE Summary.

Also traceable:

- The Dashboard's top row, the Net Worth tab and the Cash Flow tab trace **net worth** (invested accounts plus home equity, less vehicle loans and other debt) and the **retirement savings rate** (contributions by kind, over gross income).
- The Dashboard's **Plan success rate** shows how many of the 10,000 simulated paths covered every year's spending and ended above your target and the settings the simulation ran on: the balance the year before retirement, the years simulated, your retirement return and its volatility, and your bequest target. It reuses the result the Dashboard already has, and it has no **Edit** links.
- The Dashboard's **years until you can retire** shows the age you can retire at less your age now, and what the search measured: the success rate at that age, the rate a year earlier (below the bar, which is why that age is the first), the rate at your planned retirement age, the 85% bar and the 10,000 simulated paths per age. It reuses the search the Dashboard already ran and has no **Edit** links.
- The amount **still needed** or **above target** is traceable as the portfolio less that target (the CoastFIRE number, or the FIRE target today or at retirement, before Social Security), as is the **target at retirement** itself on the Dashboard, FIRE Summary and the CoastFIRE tab. A number that appears on several screens, such as the portfolio today on the Projection and Bull/Bear tabs, opens the same trace everywhere, and FIRE Summary's **Can retire at** opens the same trace as the Dashboard's years until you can retire.
- The Withdrawal Sequencing tab traces its **yearly need after Social Security** and **yearly need before Social Security** (with the first IRMAA surcharge), and the Survivor Planning tab traces the **survivor annual spend**.
- The Real Estate tab traces the **monthly mortgage payment**, **monthly cost to hold**, **monthly P&I**, **annual carry cost**, **total interest paid** and **home equity at retirement**.
- The Roth Ladder tab traces the **annual conversion**, **total tax cost** and **effective tax rate**; the per-year amounts and tax are the projection's own figures.
- The ACA & Healthcare tab traces the estimated **MAGI**, **poverty level**, **MAGI as a share of it**, **required contribution**, **maximum out-of-pocket**, **benchmark premium**, **estimated subsidy**, **net premium** and **total healthcare bridge**. The income for the first marketplace year is the projection's own figure, shown by its parts.
- The Survivor Planning tab also traces the **survivor Social Security benefit** and the **year-1 survivor draw** (after the survivor's tax as a single filer) for each partner.
- The Social Security Optimizer tab traces each partner's **estimated PIA** and the **annual benefit at the optimal claiming age**.
- The Dashboard and FIRE Summary also trace the **yearly draw after Social Security** (read from the projection year everyone has claimed), the **yearly need before Social Security**, the **portfolio at age 90**, the **emergency fund** (cash ÷ a month of your current spending) and each person's **pre-tax, Roth and taxable** balances.
- FIRE Summary also traces the **target after Social Security**, the part of it needed **once Social Security and Medicare have started**, and **funded at retirement**.

Each traceable number carries a faint dotted underline that darkens when you hover it. Click it and a drawer slides over the right side of the screen, with the page behind it dimmed. A number that is a chart's hovered or what-if value is never traceable, only the figure for your plan.

- **Out-of-date warning** — at the top, under the number itself, and shown only when something is off: if your inputs change while the drawer is open, it says so and offers **Refresh**.
- **How it is calculated** — one line of arithmetic with your own numbers, such as the FIRE target ÷ (1 + real return) ^ years, then the parts of that line and the inputs under each, already open: the target and what it is made of (spending, healthcare, the withdrawal rate), the real return and the years to retirement. A deeper breakdown, such as healthcare by person, starts closed behind a **Show breakdown** link on its row; **Hide breakdown** closes it again.
- **Where each figure comes from** — a badge on each row: **Your input**, **Derived** (your age comes from your birth year), **Legal** (the Medicare age, with its citation and a **Source ↗** link) or **Projection** (read from a year of the projection). Rows that are simply calculated carry no badge. Dollar amounts are rounded for display, so add them up with a little slack. The **portfolio at retirement** and the **withdrawal rate** are built year by year by the projection, so the math shows the projection's own figures and says so.

Click **Edit →** on an input row and the drawer folds into a slim strip under the top bar while the Inputs tab opens with the cursor in that field. The strip keeps the traced number live as you edit, shows how far it has moved since you opened the trace, and stays visible on every tab. **Open trace** brings the drawer back with a fresh reading; **✕** closes it.

To close the drawer, click the dimmed page, press Escape or use **✕**. While it is open, Tab stays inside it. Opening another dialog, such as Scenarios or the Setup Wizard, closes it.
