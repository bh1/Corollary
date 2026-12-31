# Development

Build, run, and package Corollary from source. For calculation internals, see [calculations.md](calculations.md); for the feature catalog, see [features.md](features.md).

← Back to the [README](../README.md).

## Contents

- [Running the desktop app](#running-the-desktop-app)
- [Testing](#testing)
- [Performance](#performance)
- [Adding a tab](#adding-a-tab)
- [Colours and tones](#colours-and-tones)
- [Making a number traceable](#making-a-number-traceable)
- [Undo history](#undo-history)
- [Headline results](#headline-results)
- [Installing and distributing the app](#installing-and-distributing-the-app)
- [Annual codebase update](#annual-codebase-update)
- [Rust dependency audit](#rust-dependency-audit)
- [Tech stack](#tech-stack)
- [Project structure](#project-structure)

---

## Running the desktop app

**Day to day:** double-click **Corollary.app** (macOS) or launch **Corollary** from the Start Menu (Windows). That's it — no terminal, no server. All data lives in `~/Library/Application Support/com.corollary.app/` (macOS) or `%APPDATA%\com.corollary.app\` (Windows) as plain JSON files.

**Building the app** (first time, or after code changes) on macOS (for Windows, see [Windows](#windows)):

```bash
# Prerequisites: Node 26 or newer, Rust (one-time: https://rustup.rs)
npm install
npm run app:build
```

The built app lands in `src-tauri/target/release/bundle/macos/Corollary.app`. See [Installing and distributing](#installing-and-distributing-the-app).

For development with hot reload inside the desktop shell:

```bash
npm run app:dev
```

Additional commands:

```bash
npm test            # run unit tests (Vitest)
npm run test:watch  # run tests in watch mode
npm run test:coverage  # coverage of src/calc from the calc tests (report in coverage/; see Testing)
npm run test:mutation  # Stryker mutation testing of a few calc modules (report in reports/mutation/; see Testing)
npm run typecheck   # TypeScript check with no emit: src/, then scripts/ (tsconfig.scripts.json, Node types)
npm run lint        # ESLint (0 errors = clean)
npm run update:annual     # dev-time: fetch next tax year's figures and diff them (see Annual codebase update)
npm run check:legal-refs  # dev-time: legally sourced constants due for review, and changed source pages
npm run check:plan-leak   # before publishing: fails if a test or doc holds figures from the plan saved on this machine (prints field names and lines only)
npm run annual:check      # dev-time: fails until the tax year's update is finished
npm run format      # Prettier auto-format
npm run build       # frontend bundle → dist/ (run automatically by app:build)
```

For changes under `src-tauri/`, also run the Rust checks (2-space
style is pinned in `src-tauri/rustfmt.toml`):

```bash
cargo fmt --manifest-path src-tauri/Cargo.toml --all --check
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
```

---

## Testing

`npm test` runs everything below. `src/calc/engine.domain.test.ts` runs alongside the unit tests and holds engine-wide checks:

- A golden-master regression that snapshots the full year-by-year projection for four scenarios to `src/calc/__fixtures__/golden-*.csv`. The file fakes the clock to local noon on 2026-06-01 (noon local, because a date-only string is UTC midnight and reads as the previous year in US time zones) and `PRESET_PIN` pins the sample preset's relative-year fields to their values on that date, so the fixtures stay the same across 1 January. A two-date test re-imports the engine under two fake dates and asserts the CSVs and Monte Carlo summary match.
- Cross-cutting invariants: no `NaN`, non-negative balances, monotonic response to return/spend/retirement age, RMD/SS timing.
- The default constants the [accuracy table](features.md#calculation-accuracy) documents.
- Shiller-dataset sanity.

`src/calc/swapPartners.invariants.test.ts` swaps every Person 1 / Person 2 field pair and checks the household's balances and taxes match year by year (calendar years), on plans where the person-1-first draw order cannot matter.

The per-function units are split by topic: `src/calc/<topic>.test.ts` for `tax`, `stateTax`, `socialSecurity`, `healthcare` (ACA, IRMAA, Medicare), `accounts` (IRA, 401(k), HSA, 72(t), RMDs), `roth`, `homeAndDebt`, `incomeAndEvents`, `analysis`, `montecarlo` and `optimizer`, and `engine.test.ts` for the FIRE targets and the projection itself. Their shared input fixture, `BASE`, lives in `src/calc/__fixtures__/baseInputs.ts` so `src/constants/annualConsistency.test.ts` can check it against `CURRENT_YEAR_DEFAULTS` without loading them. Tests under `scripts/` run in the same `npm test`, and `npm run typecheck` checks `scripts/` with Node's types through `tsconfig.scripts.json`; the `src/` program still has no Node types, so a test there reads repo files with `import.meta.glob` (`?raw`).

An intentional change to the engine or a default fails it. Review the fixture diff, then regenerate:

```bash
npx vitest -u src/calc/engine.domain.test.ts
```

**Property tests** (`src/calc/properties.test.ts`, [fast-check](https://fast-check.dev)) generate BASE-shaped plans and assert engine properties (finite, non-negative figures; higher returns never end poorer; cash moved between partners changes nothing; one more working year never lowers the balance at the original retirement; $1,000 more spending never raises the Monte Carlo rate). A failure shrinks to a minimal plan, printed as its overrides of `BASE`. The seed is fixed so runs are deterministic; change `SEED` locally to search new plans.

**Broken-value sweep** (`src/brokenValues.sweep.test.tsx`, in `npm test`) renders every tab under a dozen edge-case plans (blank first run, nothing saved, money gone before retirement, $50M, age 18, already retired with and without savings, age 95, retirement after life expectancy, zero spending and SWR, zero returns and volatility) and fails if any tab throws or prints `NaN`, `undefined`, `Infinity`, `null`, `[object Object]`, a minus zero (`−$0`, `-0.0%`) or `$-`. Monte Carlo, the earliest-age search and the FIRE Spectrum run synchronously at a few hundred paths so their numbers are on screen; the sensitivity, optimizer and attribution workers stay stubbed. Add a plan to `EDGE_PLANS` when a new input opens a new edge.

**Statute oracle suites** (`src/calc/statute/{tax,accounts,benefits}.statute.test.ts`) check the engine against the current law rather than against the engine's own behaviour. Each expected value is derived from the statute, regulation or Rev. Proc. text, with the citation in a comment above the test. A disagreement is a candidate bug. When extending them, keep that independence: take expectations from the primary source, never by reading `src/calc` or running the code and copying its output.

A known disagreement is marked `it.fails`: with a `[plan:N]` tag while a fix is planned (`N` is the item in the fix plan), or with `KNOWN` when it is a simplification the app keeps on purpose and [features.md](features.md) lists (the two guardrail sunset cases and the historical blocks that wrap from 2025 to 1872). A fix flips the test back to `it`; a fix that lands without the flip turns the `it.fails` red, so a test cannot stay parked after its bug is gone.

**Tax differential oracle** (`src/calc/statute/tax.oracle.test.ts`, generator and runner in `scripts/oracle/`) compares the federal and state tax functions, composed the way the projection's year-end settlement (`step7bSettleYear`) composes them, with about 2,100 households run through PolicyEngine-US (AGPL-3.0, called from a local venv, never vendored; only the generated fixtures are committed). Every gap over $1 federal or $2 state must match a `KNOWN_DIFFERENCES` entry in `src/calc/statute/__fixtures__/oracleCompare.ts`; an entry that explains nothing, or one left `untriaged`, fails the test. The entries today are unmodelled rules (federal AMT; the CA, IL and NY credits and exemptions; NY recapture; PA forgiveness) and the runner's even split of retirement income between spouses. Setup, commands and the triage rule are in `scripts/oracle/README.md`.

**Benefits differential oracle** (`src/calc/statute/benefits.oracle.test.ts`, `generate_benefit_cases.ts` and `run_benefit_oracle.py` in `scripts/oracle/`) runs about 1,170 households (2026 and 2027) through the same PolicyEngine-US pin for two retiree drivers: the taxable portion of Social Security (IRC §86, on and around the provisional-income thresholds and the 50% and 85% caps, MFJ, single and HoH) and the ACA premium tax credit (IRC §36B, 95%–460% of the poverty line, household sizes 1 and 2, in a non-expansion and an expansion state).

- The oracle is handed Corollary's benchmark premium as `slcsp`, so the credit compares household income, guideline, applicable percentage, eligibility and formula without depending on rating areas.
- Gaps must match `BENEFIT_KNOWN_DIFFERENCES` in `src/calc/statute/__fixtures__/benefitCompare.ts`; its `suspect` kind marks a gap where Corollary looks wrong against the statute or IRS instructions and awaits a decision.
- Today every case matches with no known differences. The two suspects it found (no Form 8962 truncation of the income percentage; the Medicaid 138% line read against the prior-year guideline) were fixed. Medicaid's coverage-year guideline is an inflation-indexed estimate, so a case between 138% of the real guideline and 138% of the estimate would differ; none sits there today.

**Benchmarks against published research** (`src/calc/benchmarks.test.ts`) run a bare plan (single, retired at 65, $1M in a seasoned Roth, a flat real draw, no income, healthcare or tax, 30 draws) through Monte Carlo.

- Historical mode is checked against the Trinity study's 100%-stock rows (Cooley, Hubbard & Walz 1998; its 2011 update) and Bengen (1994), and against a rolling-window computation the test runs straight from `SHILLER_ANNUAL_REAL_RETURNS`. The bundled series is stocks only, so there is no bond mix to compare. The figures are in [calculations.md](calculations.md#validation-against-published-research).
- Normal mode is checked for its statistics: a zero std dev gives a 0% or 100% rate that agrees with the projection running short, and bands equal to the projection's balances; 10,000-path rates over five seeds stay within ±1.5 points; the spread over 30 seeds matches the binomial standard error; more volatility lowers the success of a plan the average path funds and raises it from 0 for one it does not.
- The tolerances are the gap actually measured, not widened to pass. A change to the draws, the PRNG or the bundled data that moves a result outside them is worth a look before the bound is loosened.

**Component smoke and render tests** exercise the UI layer, which the rest of the suite never touches. Besides the two below, `src/` holds `ACAHealthcare.render`, `AlreadyRetired.render`, `Compare.render`, `ScenarioLabels.render`, `Scenarios.rerender`, `Targets.smoke`, `RealEstate.smoke` and `App.test`.

- `src/Dashboard.smoke.test.tsx` renders `<Dashboard>` through `react-dom/server` against the sample-scenario fixture and asserts the KPIs come out populated and currency-formatted. It installs a minimal `document`/`getComputedStyle` shim, scoped and torn down, since the gauges read theme colours during render.
- `src/tabs.smoke.test.ts` imports every tab module listed in `src/tabsManifest.ts` and checks its named export. It also cross-checks that table against the `.tsx` files actually in `src/tabs/`.
- Both live at `src/` level, not colocated in `src/tabs/`: `tabsManifest.ts`'s dynamic tab import makes Vite bundle every `.tsx` in that directory as a shipped chunk, and the cross-check turns the suite red on any unmanifested `.tsx` there.

**Calc coverage** (`npm run test:coverage`, `vitest run --coverage src/calc`) runs only the tests under `src/calc/` and reports statement, branch and function coverage of `src/calc/**` (tests, benches, `__fixtures__/` and `statute/` excluded) with `@vitest/coverage-v8`. It prints a summary and writes `coverage/index.html` (per-line view) and `coverage/coverage-summary.json`; `coverage/` is gitignored. It is not part of `npm test` or CI and has no thresholds, so it never fails a run. Use it to find untested branches; the `src/calc/trace/` modules read low here because most of their tests live in `src/trace/`.

**Mutation testing** (`npm run test:mutation`, Stryker with `@stryker-mutator/vitest-runner`, config in `stryker.config.mjs`) changes one operator, condition or literal at a time in a calc module and reruns the tests that cover it; a mutant that no test notices ("survived") points at a weak or missing assertion. It is local only (not in `npm test` or CI) and has no break threshold.

- Default targets are `src/calc/irmaa.ts`, `src/calc/rmd.ts` and `src/calc/aca.ts` (about 500 mutants, roughly 5 minutes). Pick others with `npm run test:mutation -- --mutate src/calc/ss.ts` (comma-separate several files; a `file:start-end` line range works too).
- The tests come from `vitest.mutation.config.ts`: only `src/calc/**/*.test.ts`, because many calc suites run projections while collecting tests, which Stryker treats as "static" coverage and answers by running every included test for every mutant. Set `MUTATION_TESTS="glob,glob"` to change the set.
- `package.json` has two `overrides`, for Stryker's `minimatch` and `typed-rest-client`'s `qs`, because Stryker 10.2.0 pins versions with open advisories. Drop them once a Stryker release no longer needs them (`npm audit` stays clean without them).
- The report is `reports/mutation/index.html` (plus `mutation.json`); `reports/mutation/`, `.stryker-tmp/` and `.vitest/` are gitignored.
- Stryker does not mutate number literals, so the statutory tables (RMD divisors, bracket figures) are checked by the statute suites, not here. When killing a survivor, take the expected value from the statute or a hand calculation, never from the engine's output; an equivalent mutant (no observable change, e.g. `<` to `<=` at a continuous ramp edge) can be left alone.

**Browser harness** (`npm run test:e2e`, Playwright + axe-core, specs in `tests/e2e/`) runs the real Vite build in Chromium and WebKit (WebView2 and WKWebView's engines). It is not part of `npm test` or the CI gate. One-time setup is `npx playwright install chromium webkit`.

- `tauriMock.ts` stands in for Tauri's fs and app plugins in a plain browser. Files live in `sessionStorage`, so they survive a reload and each test starts clean. `fixtures.ts` seeds one of three plans: `firstRun` (no files, so the Setup Wizard opens), `sample` (the average couple), `sampleWithScenarios` (the sample plus two saved scenarios). To add a fixture, add a case to `filesFor`.
- `a11y.spec.ts` opens every sidebar tab (and Inputs) in both themes for the first-run and sample plans, then the Setup Wizard, Scenarios, Compare picker, Plan summary and command palette, and runs axe with the `wcag2a`, `wcag2aa` and `wcag21aa` tags (Chromium only). It also opens the trace drawer and the tour. Any violation fails the run. If a change has to land with a known violation, `UPDATE_A11Y_KNOWN=1 npm run test:e2e -- --project=chromium a11y` writes `tests/e2e/a11y-known.json` listing each rule per tab or dialog, and the run then passes those; fix them and delete the file (the app passed with none on 2026-12-23).
- `screens.spec.ts` saves screenshots to `tests/e2e/out/screens/` for a person to look at: Dashboard, Inputs, Projection and Compare, dark and light, at 1440×900, at 1280×672 with a 1.5 device scale (a 1080p Windows laptop at 150%) and at the 960×600 minimum window. There are no pixel baselines to compare against.
- `theme.spec.ts` switches the theme on every tab, in both directions, and expects the same colours and chart pixels as a tab opened in that theme.
- Everything under `tests/e2e/out/` is gitignored. `typecheck` and `lint` cover `tests/e2e/` and `playwright.config.ts`; Vitest excludes the folder.

---

## Performance

Features that re-run the engine many times per user action (searches, sensitivity, anything that sweeps inputs) are held to budgets measured against the costliest plan the engine handles, not against `BASE`.

### Benchmarks — `npm run bench`

`src/calc/engine.bench.ts` times `calcProjection` (on `BASE`, a single filer and the slowest plan), `calcMonteCarloRate` (1k and 10k paths), `calcEarliestFIRE`, `calcEarliestFIREMC`, `calcSensitivity` and the plan optimizer's three objectives (`optimize`). It runs only through `npm run bench` (`vitest bench --run`, about 2 minutes, most of it the optimizer), never in `npm test` or CI. Vitest 5 has no top-level `bench` export: a benchmark is a `test` that takes the `bench` fixture and calls `bench.compare(...)` or `bench(...).run(...)`.

The slowest plan is `src/calc/__fixtures__/slowestPlan.ts`: `BASE` with fill-to-target Roth conversions under the IRMAA cap, a SEPP series, a first death at 84 so the survivor years run, a home, a real state and every list populated. Its years are literal, so it does not drift with the calendar. If a new engine path costs more than these, add it to that fixture.

### Budgets

Against the slowest plan on an Apple-silicon Mac:

| Measure | Budget | Measured 2026-12-19 (mean, `npm run bench`) |
|---|---|---|
| `calcProjection`, slowest plan | ≤ 15 ms | 5.7 ms (`BASE` 3.2 ms, single filer 1.4 ms) |
| `calcMonteCarloRate`, 1k paths, slowest plan | ≤ 20 ms | 7.2 ms (`BASE` 4.3 ms; `BASE` at 10k paths 14.8 ms) |
| Plan optimizer, full run, any plan, 4 workers | ≤ 10 s | worst 16.1 s single-threaded (earliest age, random plan 6; plain Node, measured 2026-12-22), about 4 s across 4 workers; slowest plan 11.3 s, random plan 16 8.5 s. The app shares the work since 2026-12-27: sample couple 14.6 → 3.9 s (earliest), 5.0 → 1.4 s (spend), 2.7 → 0.9 s (legacy) with 6 helpers on an M3 Pro |

Re-gated 2026-12-23, after gain harvesting joined the optimizer's search:
- Evaluations rose 1–2% and time 5–10%. The rest of the time is one projection per leader, to check whether it can harvest.
- Random plan 6 went from 14.3 to 15.4 s, the slowest plan from 8.5 to 9.3 s and random plan 16 from 6.7 to 7.2 s (plain Node, same machine and session).
- The single-threaded worst case is over 10 s; the budget is for 4 workers. `npm run bench` times the search on one thread.

For reference: `calcEarliestFIRE(BASE)` 56 ms, `calcEarliestFIREMC(BASE)` 149 ms, `calcSensitivity(BASE, 'portfolio')` 30 ms. Vitest adds 10–15% over plain Node (it warns about module export getters).

A change that breaks a budget may speed the engine up only with pure changes (hoisting, memoizing pure lookups) that leave the golden fixtures byte-identical and the equivalence harness clean. A profile of the slowest plan (`node --cpu-prof`) puts most self time in two places, both safe to fix if a budget is ever missed: `structuredClone` of the year state on each solver trial in `calcProjection` (about 22%), and `drawContextKindOrder` in `src/calc/accounts.ts` re-filtering and re-sorting a static table on every call (about 14%, plus 9% in `drawContextMembers` / `drawByContext`).

### Determinism — `src/calc/projectionDeterminism.test.ts`

Runs in `npm test`. With deep-frozen inputs (any write throws), repeated `calcProjection` calls are deep-equal, a different plan run in between leaves no trace, and a seeded Monte Carlo run repeats exactly.

### Refactor-equivalence harness — `npm run equivalence`

Proves an engine refactor, or a feature that defaults to off, changes nothing. It checks out a baseline commit in a temporary git worktree (with the repo's `node_modules` linked in), loads both engines in one Node process and runs about 590 plans through each: `BASE`, the slowest plan, 300 seeded random plans (`src/calc/__fixtures__/randomPlan.ts`, shared with `randomPlans.invariants.test.ts`) and the `scripts/scenario-audit` grid and edge scenarios. It diffs every projection-row field and the seeded Monte Carlo rate.

```bash
npm run equivalence                                  # baseline origin/main vs the working tree, uncommitted changes included
npm run equivalence -- --base a1633d7 --plans 1000   # another baseline, more random plans
npm run equivalence -- --mc 0 --tol 0.005 --show 50  # skip Monte Carlo, tolerate rounding, print more diffs
npm run equivalence -- --mc-full                     # also diff the whole calcMonteCarlo result (bands, guardrail path, cuts)
```

It exits 1 on any difference and writes the full list to `scripts/refactor-equivalence/out/equivalence-<base>-<head>.json` (gitignored). A run takes about 5 seconds. Attach its summary line to the PR of any engine refactor or default-off engine feature. The worktree is removed even on failure; if a run is killed, `git worktree prune` clears the leftover.

---

## Adding a tab

1. Create `src/tabs/<Name>.tsx` exporting `function <Name>`.
2. Add a `{ route, path: '<Name>' }` row to `MANIFEST` in `src/tabsManifest.ts`.
3. Keep non-tab `.tsx` files out of `src/tabs/`. Use a subdirectory like `src/tabs/dashboard/`, which the glob skips.
4. In `src/tabsManifest.ts`, add the route's name to `TAB_TITLES` (the sidebar, top bar, command palette, Glossary and Tab inputs panel all read it) and the question the tab answers to `TAB_QUESTIONS` (one sentence, at most 15 words: the line at the top of the tab and the sidebar's hover text). A former or plain name people may search for goes in `TAB_KEYWORDS`. Then, if the tab runs on a handful of inputs, an entry in `TAB_INPUTS` in `src/tabs/tabInputs.ts`: a function of the plan returning one row per input (`field(key, label, type)`, or a `stat` line for a list). A route with an entry gets the **Tab inputs** button; one without gets none. `tabInputs.test.ts` checks every key is a real input with a home on the Inputs tab.

## Colours and tones

- **Identity colours** live once, in `packages/ui/src/styles/tokens.css`, for both themes: `--person-1` / `--person-2` (with `-bg` and `-border`), `--acct-p1-*` / `--acct-p2-*` (pre-tax, Roth, taxable, HSA, cash), `--acct-inherited`, `--acct-home`, `--acct-debt` and `--milestone-*`.
- **Colours read in JavaScript** (`getCC()`, `getComputedStyle`) don't follow a theme switch on their own. `ChartCanvas` redraws itself on one; any other effect or `useMemo` that reads a colour must list `activeTheme()` (`src/hooks/useTheme.ts`) in its dependencies. `useTheme` adds a `theme-switching` class for two frames so hover fades don't run during the switch.
- Charts read them through `getCC()` as `cc['person-1']`, `cc['acct-p1-roth']` and so on. A new one also goes in `IDENTITY_TOKENS` in `src/components/ChartCanvas.tsx`. Don't pick green or amber by hand for a person or an account.
- Compare's plans A, B and C keep their own three colours: they are plans, not people.
- **Success rates** take their colour from `successTone()` (`src/utils/successTone.ts`) and funded shares from `fundedTone()`. Both judge the whole percent on screen, so a figure and its colour never disagree. The Plan Summary maps them with `CHIP_TONE`.
- **Windows** use `Dialog` (`src/components/Dialog.tsx`): title, Close button, focus trap, Escape. Step guides add `StepDots` and `StepFooter`. A button that can't be undone, or that deletes, is `btn danger` and names the action.
- **Card titles** use `CardTitle` (`src/components/CardTitle.tsx`), which renders an `h2` (`level={3}` inside a card that already has one). Its `tip` and `extra` sit beside the heading, so they stay out of its name. `CardTitle.test.tsx` fails on a plain `div.ct`.
- **Field tips.** The ⓘ inside a field's label is `<TipIcon inField>`, hidden from the Tab order and from screen readers. Spread `useFieldTip(tip).control` on the control and render its `node` beside it: that gives the description, F1, Option/Alt+Down and Escape. `FieldRow`, `FieldInput`, `ToggleRow` and `ItemField` do it for you. An ⓘ with no control keeps the plain `TipIcon`.
- **KPI tiles** go in one `.kpis` container, whatever their number: at most four to a row, every row full, no tile alone on the last one (three at most below 1100 px). The rules are in `src/style.css` and checked by `src/kpiRows.test.ts`.
- **Signs.** The formatters in `src/format/index.ts` write a true minus (−). The CSV export writes its own numbers with a hyphen, and typed or pasted values accept both.

## Making a number traceable

1. Add its id to `TraceId` and a `compute(I)` (the exact function the screen uses, from the active plan's inputs) to `TRACE_METRICS` in `src/calc/trace/metrics.ts`, with its `format` (`dollar` or `pct`) and `epsilon`. Return `NaN` where the screen shows "—".
2. Add a tree builder in `src/calc/trace/` (see `coastTree.ts`) and register it as `tree` in `TRACES` in `src/trace/registry.ts`. Build every value from the engine's own functions; where the engine returns only a scalar, expose its parts (as `fireTargetParts` does for `fireTargetForYear`) instead of re-deriving them in the trace. Cite a statutory figure with a `constant` source and file its name in exactly one legal registry entry's `fields`; the panel finds the citation and link there.
3. Wrap the displayed value in `<TraceValue id="…" inputs={I} displayed={value}>` on screens where `I` is the active plan. Do not use it on a what-if, hovered or other modified copy of the inputs; `TraceValue` renders plain text when no provider is mounted, so a screen still works on its own.
4. A number that comes from a simulation has no synchronous `compute`. Add it to `AsyncTraceId` and `ASYNC_TRACES` (`src/trace/asyncTraces.ts`), build its tree from the simulation result as `tracePlanSuccess` does, and give its drawer body the same hook the screen uses (see `PlanSuccessBody` in `TracePanel.tsx`); it gets no strip or Edit links. Years to earliest FIRE (`earliestTree.ts`, `EarliestBody`) is the second example; mark a value the simulation produced with a `simulation` source.
5. Add the id to `metricTrees.test.ts`' table (it runs every number through every edge scenario; list it in `OPAQUE` if the projection builds it and its tree cannot name its inputs). Follow `coastFireDrivers.test.ts` and `coastTree.test.ts`: the signs of its drivers, the edge cases that change which inputs matter, and the check that every driver is in the tree. The drawer shows no ranked list of drivers; the driver pass exists so that check can run. Add a tooltip-equals-trace test if the number has a tooltip.

---

## Undo history

`useInputsStore` keeps the last `UNDO_STEPS` (20) changes in memory: `lastChange`, `earlierChanges` and `undoneChanges`. `partialize` saves only `inputs`, so none of it reaches disk.

- `update` joins a step to the last one when it is the same field within a few seconds. `applyMany` is one step with the summary it is given; use it for any button that sets more than one field, never a loop of `update`.
- A change that leaves the plan as it was makes no step and keeps redo. Any other new change clears `undoneChanges`. A step brought back by undo or redo never joins the next edit.
- A step with `replaced` also carries the scenario, its baseline and the Social Security switches. Undo and redo swap them with the current ones.
- `scenarioChanged` tells the history that a scenario was renamed, saved over or deleted, so an undo can't bring back a stale one.
- `setInputs` (launch and the figure migration) clears everything.
- `historyEvent(state, previous)` says whether a store update was a new change, an undo or a redo. `TopBar` uses it for its messages; an Undo or Redo button in a message carries its change's `id` and goes once that change is no longer next.
- The keys are in `App.tsx`. They do nothing in a text field or while a dialog is open.

## Headline results

`useHeadlineResults(I)` returns the three figures shown by `components/HeadlineResults.tsx`, on the results line (Inputs) and in the Tab inputs panel.

- **The comparison** is always `lastChange.previous`, the plan Undo goes back to. There is none when the history is empty, when that plan lacks the basics (`missingBasics`), or for a figure that plan does not have.
- **Simulations** go through `useMonteCarloWorker` and `useEarliestFireWorker` with the Dashboard's own arguments, so both read one cache entry. Both take `enabled`: off starts nothing but still returns a cached result.
- **Order.** The current plan's runs start `RESULTS_WAIT_MS` after the last edit. The earlier plan is nearly always cached; when it isn't, its runs wait until the current ones are in.
- **Never stale.** A figure reads "…" until its own plan's run is done. The earlier plan's figure is only ever the "was" text. "No change" compares the text on screen, not the raw values.
- **One announcement per change**, once every figure has settled, from a polite live region. It has no `role="status"`, so it is not mistaken for a message.

**The docked panel and breakpoints.** The panel takes 400px from the tab at 1,240px and wider. Breakpoints are viewport-based, so a rule that lays out a tab by width also needs its `.inputs-docked` twin 400px higher (`src/style.css`, "Beside the docked Tab inputs panel"). A component that measures itself should use a `ResizeObserver`, since docking fires no window resize.

## Installing and distributing the app

**Install on this Mac:**

```bash
cp -R src-tauri/target/release/bundle/macos/Corollary.app /Applications/
```

Then launch it from Finder, Spotlight (`⌘Space` → "Corollary"), or the Dock. Rebuild with `npm run app:build` and re-copy after code changes.

**Distribute to another Mac (the `.dmg`)** — `npm run app:build` produces a ready-to-share disk image at:

```
src-tauri/target/release/bundle/dmg/Corollary_x.y.z_aarch64.dmg
```

Send that single file, with its checksum (`shasum -a 256` on it). The recipient follows the [macOS install steps in the README](../README.md#macos): mount the `.dmg`, drag **Corollary.app** to Applications, and approve the one-time **Open Anyway** prompt.

The `.app` bundle is fully self-contained (compiled binary + embedded frontend), so the disk image is the only thing you need to copy. (If you'd rather send a zip, `ditto -c -k --keepParent src-tauri/target/release/bundle/macos/Corollary.app Corollary.zip` produces an equivalent archive.)

> The `app:build` script runs the DMG bundler with `CI=true`. This skips the Finder-driven AppleScript that prettifies the disk-image window, because that step needs Automation permission to control Finder and fails in a plain terminal (`Not authorized to send Apple events to Finder (-1743)`). The DMG is fully functional — it just uses the default window layout instead of a custom background.

**What the recipient needs:**

- **No runtime prerequisites** — no Node, Rust, or Docker. The app uses the WebKit built into macOS (12.0+).
- **Apple Silicon Mac.** The build is arm64-only (`minimumSystemVersion: 12.0`). For Intel or a universal binary: `rustup target add x86_64-apple-darwin`, then `npm run app:build -- --target universal-apple-darwin`.
- **The one-time Open Anyway approval** described in the README. The app is ad-hoc signed, not notarized, which is why the first open is blocked. For warning-free public distribution (no prompt at all) you need an Apple Developer ID and notarization — Tauri signs and notarizes during `app:build` when `APPLE_SIGNING_IDENTITY`, `APPLE_ID`, `APPLE_PASSWORD`, and `APPLE_TEAM_ID` are set.

Each Mac keeps its own data ([details](guide/settings-and-data.md#data-persistence-and-backup)); a distributed copy starts fresh with the Setup Wizard. Move a plan between machines with **Export JSON** / **Import JSON** under the **Settings ▾** menu in the top bar.

### Windows

Build on a 64-bit Windows machine with [Node 26 or newer](https://nodejs.org), [Rust](https://rustup.rs) (the MSVC toolchain) and the Visual Studio C++ build tools:

```bash
npm install
npm run tauri -- build --bundles nsis
```

The installer lands in `src-tauri/target/release/bundle/nsis/Corollary_x.y.z_x64-setup.exe`. (`npm run app:build` is the macOS form; its environment settings use shell syntax that Windows does not accept.) A Mac can't produce a Windows build, so the released installer is built on a hosted Windows machine.

Windows-specific behaviour the code takes care of, none of which can be checked on a Mac:

- **One running copy.** On Windows, `tauri-plugin-single-instance` (registered first in `src-tauri/src/lib.rs`) makes a second start bring the open window forward and exit; two copies would each save over the other's plan. macOS does this itself, so the plugin is a Windows-only dependency. The Windows smoke test starts a second copy and checks that one is left.
- **Window size.** `fit_main_window` in `src-tauri/src/lib.rs` shrinks the window to the monitor's work area (the screen minus the taskbar) and centres it when the configured 1440×900 would not fit. A window that fits keeps the OS's placement. `minWidth`/`minHeight` are 960×600 so a 1080p laptop at 150% scaling (about 1280×672 usable) can hold it.
- **No native dialogs.** WebView2 labels `window.confirm()` "tauri.localhost says". ESLint rejects `confirm`, `alert` and `prompt`; use the shared `Dialog` instead (see the Reset flow in `TopBar.tsx`).
- **Title bar.** `useTheme` calls `getCurrentWindow().setTheme()`, so the permission `core:window:allow-set-theme` must stay in `capabilities/default.json`.
- **Keys.** Name a shortcut with `paletteShortcut()`, `undoShortcut()` or `redoShortcut()` (`src/utils/platform.ts`) rather than writing ⌘ or Ctrl.
- **CSV.** The projection export carries a UTF-8 BOM for Excel.

**What the recipient needs:**

- Windows 10 (1803 or later) or Windows 11, 64-bit. The build is x64 only — no ARM64 build.
- The Microsoft Edge WebView2 runtime, which Corollary's window renders in (the Windows equivalent of macOS's built-in WebKit). Windows 11 and a well-patched Windows 10 already have it; the installer downloads it automatically on first run otherwise, which needs an internet connection.
- The one-time SmartScreen **Run anyway** click described in the [README](../README.md#windows) — the installer is unsigned, like the macOS build.

Each Windows machine keeps its own data ([details](guide/settings-and-data.md#data-persistence-and-backup)); a distributed copy starts fresh with the Setup Wizard.

### In-app updater (dormant until there is a signing key)

The app carries Tauri's updater, switched off until the maintainer has a signing key. Until then **Settings → Check for updates** (or the same button on the Dashboard's old-tax-figures warning, which sends `TopBar` a `CHECK_FOR_UPDATES` event) asks GitHub's releases API and offers a link to the releases page, as it always has, and builds need no key.

**How it works once on.**
- **Check:** the same Settings item. `checkForUpdate` (`src/utils/updateCheck.ts`) asks the updater, which fetches `https://github.com/bh1/Corollary/releases/latest/download/latest.json` from Rust. If the updater can't answer (not configured, or the request failed) it falls back to the GitHub check.
- **Install:** the toast's **Install and restart** first writes any edit still waiting for its debounced save (and stops if that save fails). It then downloads the platform's file, verifies its minisign signature against the public key built into the app, installs and relaunches. On macOS that is an atomic swap of the `.app` in place; on Windows, the NSIS installer in passive mode.
- **Failure:** a failed download or bad signature leaves the app as it was and shows the error with a link to the releases page.
- **What turns it on:** `src-tauri/src/lib.rs` registers the updater and process plugins only when `tauri.conf.json` has a `plugins.updater` section, because the plugin stops the app at launch without one. The capabilities `updater:default` and `process:allow-restart` are granted in the same change, not before; `src/securityConfig.test.ts` fails until both sides agree.
- **Tested on macOS (2026-12-23, throwaway key, local server):** 0.9.16 updated itself to 0.9.17 and relaunched; the swapped app had no quarantine flag; a tampered file was refused with "The signature verification failed". Not tested: whether macOS asks for App Management permission when the app lives in `/Applications`, and anything on Windows.

---

## Annual codebase update

The yearly figures ship with each release: rolling `DEFAULTS_BY_YEAR` to the new year is a code edit, and each existing plan takes the new values on its first launch through the [figure migration](#figure-migration--srcstatefiguremigrationts) (users see [Yearly tax figures](guide/maintenance.md#yearly-tax-figures)). The bundled **state income tax table** follows in a mid-February point release, once Tax Foundation publishes it (see [State income tax table](#state-income-tax-table--srcconstantsstateincometaxts) below); unedited state selections adopt it on launch.

The year is finished when `npm run annual:check -- --year <Y>` passes ([details](#checking-the-year-is-done--npm-run-annualcheck)). This section is the process and its source of truth.

### Calendar

`<Y>` is the tax year being prepared. `update:annual`, `check:legal-refs` and `annual:check` share one default target year (`scripts/lib/targetYear.ts`: next year from September on, else this year), so pass `--year <Y>` before September.

| When | What happens | Run |
|---|---|---|
| Jul–Sep | The IRS publishes next year's ACA applicable-percentage Rev. Proc. | A dry run, `npm run update:annual -- --year <Y>`, to see it parse; most other sources still report `not-yet-published` |
| Oct–Nov | SSA (wage base, October), the IRS (the inflation Rev. Proc. and the retirement-plan Notice) and CMS (Part B/D premiums and IRMAA, usually November) publish | Re-run the dry run weekly until every federal field is `ready` or `unchanged`; add `--refresh` when the IRS re-issues a document. Run `npm run check:legal-refs -- --year <Y>` once in this window and work the [law watch](#law-watch) |
| All ready | Roll the year | The steps under [Rolling the year](#rolling-the-year), ending with `npm run annual:check -- --year <Y>` |
| Early Dec | Release | Bump the version and build only when asked: `npm run app:build` for macOS; [Windows](#windows) builds on Windows. |
| Mid-Feb | State table point release | Refresh the rows, bump `STATE_TAX_TABLE_YEAR`, the Tax Foundation URL in the dormant wizard (`AnnualUpdateWizard.tsx`) and its test (`AnnualUpdateWizard.test.ts`), and the `state-income-tax-table` registry entry: see [State income tax table](#state-income-tax-table--srcconstantsstateincometaxts) |

### Rolling the year

Once the dry run shows every federal field `ready` or `unchanged`:

1. **Save the documents as parser fixtures.** `scripts/annual-update/parsers.test.ts` reads saved copies from `scripts/annual-update/__fixtures__/` and asserts they reproduce `CURRENT_YEAR_DEFAULTS` exactly. Replace each with the new year's copy and point the tests at the new names. The IRS text is cached as `scripts/annual-update/out/cache/irs-drop/<rp|n>-YY-N.txt`; save the SSA and CMS pages from a browser. The Tax Foundation page is CC BY-NC 4.0: keep only its table, under the credit lines at the top of the current fixture. The tests pass again once `--apply` lands.
2. **Apply.** `npm run update:annual -- --year <Y> --apply`. It refuses, writing no file, unless every federal field is `ready` or `unchanged`. `--allow-partial` overrides that, but the year rolls once and a later run will not re-roll it. What it writes and prints is under [Fetching the figures](#fetching-the-figures--npm-run-updateannual).
3. **Work the by-hand list** it prints:
   - `BASE` (`src/calc/__fixtures__/baseInputs.ts`) and the four `tax.ts` bracket fallbacks. `annualConsistency.test.ts` fails on a missed one.
   - Each line in its doc and Glossary figure table (`docs/features.md`, `src/tabs/Glossary.tsx`).
   - Citations with no IRS document number in them, which `--apply` cannot rewrite: the registry's `SSA Oct-<year> release` (`std-deduction-ss-wage-base`) and `CMS <year> Medicare Part B/D fact sheet` (`irmaa`), and the dated comments above the `financial.ts` constants. The year-literal sweep in `annual:check` lists any superseded document number left in `src/`, `docs/` or `README.md`.
   - Registry entries it could not verify: run `npm run check:legal-refs -- --year <Y>`, review each flagged source, then `--update` to accept the snapshots and `--update --ids a,b` for the entries you confirmed ([details](#checking-everything-at-once--srcconstantslegalreferenceregistryts)).
   - The [law watch](#law-watch) items.
4. **Regenerate the goldens, after review.** New figures change the golden-master projections. Review the `src/calc/__fixtures__/golden-*.csv` diff, then run `npx vitest -u src/calc/engine.domain.test.ts`. Leave that file's fake-date pins alone (local noon on 2026-06-01, and `PRESET_PIN`): they keep the fixtures stable across 1 January, so only the figures move them, and its two-date test guards that.
5. **Declare the vintage.** Add a `<Y>: [...]` entry to `RULE_CHANGE_NOTES` (`src/state/ruleChangeNotes.ts`), an empty list when nothing structural changed, and a `CHANGELOG.md` bullet under `## Unreleased` → `### Changed` (or `### Added`) that says the figures moved to the year, such as "**<Y> tax figures.** Contribution limits, brackets and thresholds move to their <Y> values."
6. **Check.** Run `npm run annual:check -- --year <Y>` until it passes.
7. **Tax oracle, once PolicyEngine-US ships the year.** Update the pin in `scripts/oracle/requirements.txt`, then run `npm run oracle:parity -- <Y>`: it diffs the package's brackets, deductions and LTCG breakpoints against `DEFAULTS_BY_YEAR`, an independent check on the roll. If rate-schedule parity holds, add `<Y>` to the `--years` default in `generate_cases.ts` and the fixture list in `tax.oracle.test.ts`, run `npm run oracle:cases` and `npm run oracle:run`, likewise for the benefits oracle (`generate_benefit_cases.ts`, `benefits.oracle.test.ts`, `npm run oracle:benefit-cases` and `npm run oracle:benefit-run`), and triage any new mismatch per `scripts/oracle/README.md` ("Test and report"). The mid-February state table moves the state cases to the new `STATE_TAX_TABLE_YEAR`, and `oracleCompare.ts` needs that year's California phase-out threshold (`CA_PHASE_OUT_START_SINGLE`).

### Law watch

Non-numeric rules to confirm each year before the roll. `update:annual` reads none of them. A *not modeled* item needs no edit unless the project decides to model it; a change to a modeled item or a recorded decision is a code edit plus a `RULE_CHANGE_NOTES` note.

| Item | Status | Owning file | What to confirm |
|---|---|---|---|
| ACA enhanced subsidies and the 400% FPL cliff | Recorded decision: the ARP-era enhancements ended after 2025, so the original schedule and the cliff are modeled | `src/calc/aca.ts` (`acaContribCapPct`, `acaSubsidyEligible`), `ACA_FPL_CLIFF` in `src/constants/financial.ts`; registry `aca-structural-schedule` | Whether Congress revived the enhancements. If so, the band edges and the cliff change, not just the rates (see [below](#aca-contribution-cap-schedule--srccalcacats)) |
| The §63(f) additional standard deduction for age 65 and over | Modeled | `src/calc/tax.ts` (`withAgedStdDeduction`) | The yearly `stdDeductionAgedAddl*` amounts (Rev. Proc. §3.15(3) in the 2027 one; the section number moves each year) are rolled with the other figures; applied to federal tax only, never to the state path |
| OBBBA senior deduction (the 2025 federal budget law) | Modeled for 2025–2028 | `src/calc/tax.ts` (`withAgedDeductions`, `seniorDeductionAmount`), `SENIOR_DEDUCTION*` in `src/constants/financial.ts` | It ends after 2028 by statute; if Congress extends it, change `SENIOR_DEDUCTION_LAST_YEAR`. The $6,000, $75,000/$150,000 and 6% are fixed (not indexed) and have a registry entry |
| SECURE 2.0 Roth-only catch-up for high earners | Not modeled | `src/calc/projection.ts` | Catch-up contributions go to the account the plan names, whatever the prior-year wages |
| Social Security rules | Modeled | `src/calc/ss.ts` (full retirement age, own, spousal and survivor factors); `SS_PROVISIONAL_*` in `src/constants/financial.ts`; registry `ss-full-retirement-age`, `survivor-benefit-rules`, `ss-provisional-income-thresholds` | Changes to the claiming factors, the full retirement age schedule or the taxation thresholds |
| Social Security earnings test | Modeled | `src/calc/ss.ts` (`earningsTestYear`), `applyEarningsTest` in `src/calc/projection.ts`; `SS_EARNINGS_TEST_*` in `src/constants/financial.ts`; registry `ss-earnings-test` | The two yearly exempt amounts (SSA, announced each October; `update:annual` reads them from the SSA earnings-test page). Not modelled: the survivor-benefit version, the worker's earnings reducing a spouse's top-up, the first-year monthly test |
| RMD ages | Modeled | `RMD_AGE_PRE_1960`, `RMD_AGE_POST_1960` in `src/constants/financial.ts`, `rmdStartAge` in `src/calc/rmd.ts`; registry `rmd-ages` | The SECURE 2.0 start-age schedule and any technical correction to it |
| Medicaid expansion | Modeled | `src/constants/acaMedicaidExpansion.ts`; registry `aca-medicaid-expansion-states` (reviewed every year) | States that adopted or ended the expansion |
| Alaska and Hawaii poverty guidelines | Modeled | `ACA_FPL_BY_STATE` in `src/constants/financial.ts`, `povertyGuidelineOf` in `src/calc/aca.ts`; registry `aca-fpl` | `update:annual` reads only the 48-state figures, so set these two by hand from the same HHS page |
| Federal rate tables | Modeled | `BRACKET_RATES`, `LTCG_RATES` in `src/calc/tax.ts`; registry `tax-brackets-mfj`, `tax-brackets-single` | Whether the seven ordinary rates or the 0/15/20% capital-gains rates changed; `update:annual` reads only the thresholds |
| Medicare base premium | Not modeled | `MedicareCost` fields in `src/tabs/inputFields.ts`; surcharges in `src/calc/irmaa.ts` | The Part B and D base premiums are part of the user's Medicare cost input; only the IRMAA surcharges above them are yearly figures |

### ACA contribution cap schedule — `src/calc/aca.ts`

The 8 rates themselves (`acaCapPcts`) are a stored input like the other yearly figures, refreshed by the `DEFAULTS_BY_YEAR` roll and carried into existing plans by the figure migration. What still requires a code change is the **structure**: the ARP-extended cap percentages expired at end of 2025, restoring the original ACA schedule with a 400% FPL cliff (`acaSubsidyEligible()`). Verify annually whether Congress has extended ARP-style enhancements again; if so, `acaContribCapPct()`'s band edges and `acaSubsidyEligible()`'s cliff both need updating, not just the rates.

**Source:** IRS Rev. Proc. (Applicable Percentage Table) / CMS guidance, typically released in fall for the following plan year — tracked in `src/constants/legalReferenceRegistry.ts` (`aca-applicable-pct-table`, `aca-structural-schedule`).

### Default fallback constants — `src/constants/financial.ts`

The constants in this file serve as compile-time fallbacks when a user's stored inputs don't yet have a value (e.g. a plan missing a field). `CURRENT_YEAR_DEFAULTS` references them, and `update:annual --apply` rewrites each one in place with the new figure:

- `STD_DEDUCTION_MFJ`, `STD_DEDUCTION_SINGLE`, `STD_DEDUCTION_HOH`
- `SS_WAGE_BASE`
- `SS_EARNINGS_TEST_LOWER`, `SS_EARNINGS_TEST_HIGHER`
- `ROTH_PHASEOUT_SINGLE_LO/HI`, `ROTH_PHASEOUT_MFJ_LO/HI`, and the `IRA_DEDUCTION_PHASEOUT_*` bands
- `IRMAA_MFJ_THRESHOLDS`, `IRMAA_SINGLE_THRESHOLDS`, `IRMAA_PART_B_MONTHLY`, `IRMAA_PART_D_MONTHLY`
- `FALLBACK_401K_LIMIT`, `FALLBACK_401K_CATCHUP`, `FALLBACK_401K_SUPER_CATCHUP`, `FALLBACK_IRA_LIMIT`, `FALLBACK_IRA_CATCHUP`
- `FALLBACK_415C_LIMIT` (Mega Backdoor Roth headroom)
- `FALLBACK_HSA_SELF_LIMIT`, `FALLBACK_HSA_FAMILY_LIMIT`, `FALLBACK_HSA_CATCHUP` (a separate IRS Revenue Procedure from the retirement-account limits)
- `FALLBACK_SIMPLE_*` and `FALLBACK_401A17_LIMIT`
- `ACA_CAP_PCTS` (Applicable Percentage Table — see the ACA section above)
- `FALLBACK_ACA_FPL_BASE`, `FALLBACK_ACA_FPL_PER_PERSON` (the prior year's HHS poverty guidelines, which the marketplace applies to the coverage year)

Rolled by hand, with no fetcher and no `FireInputs` field: the §199A figures `QBI_THRESHOLD_MFJ`, `QBI_THRESHOLD_SINGLE`, `QBI_MIN_DEDUCTION` and `QBI_MIN_DEDUCTION_QBI` (Rev. Proc. section "Qualified Business Income"; 2027: $416,600 / $208,300 / $415 / $1,030 in Rev. Proc. 2026-35 §3.28). They are CPI-indexed, so constant in real dollars; `check:legal-refs` lists them each year (`qbi-threshold-min-deduction`, `annual-indexed`). The phase-in ranges ($150,000 / $75,000) and the $400 self-employment tax floor are fixed.

The default bracket thresholds (`taxBracketsMFJ`, `taxBracketsSingle`, `taxBracketsHoH`, `ltcgBracketsMFJ`, `ltcgBracketsSingle`, `ltcgBracketsHoH`) are literals in `src/state/defaults.ts`, which `--apply` also rewrites.

Two copies stay by hand, and `src/constants/annualConsistency.test.ts` fails until both match `CURRENT_YEAR_DEFAULTS`:

- the bracket fallbacks in `src/calc/tax.ts` (`DEFAULT_BRACKETS_MFJ`/`_SINGLE`/`_HOH`, `DEFAULT_LTCG_BRACKETS_MFJ`/`_SINGLE`/`_HOH`), kept beside `calcFederalIncomeTax` rather than in `financial.ts`;
- the `BASE` test fixture in `src/calc/__fixtures__/baseInputs.ts`.

Changing any of these figures fails `src/calc/engine.domain.test.ts` — both the documented-constant checks (mirror them, and update the `docs/features.md` accuracy table) and the golden-master fixtures (regenerate per **After editing** below).

### State income tax table — `src/constants/stateIncomeTax.ts`

`STATE_INCOME_TAX_TABLE` (51 jurisdictions: 50 states plus DC) and `STATE_TAX_TABLE_YEAR` back the state selector.

- It lives in `constants/` because it is legally sourced and yearly-refreshed like `financial.ts`; the table itself changes only by a code edit shipped in an app update.
- The calculation reads the stored snapshot (`FireInputs.stateTaxSelection`), never this table. On the first launch after a table bump, the figure migration adopts the new table into every unedited snapshot and leaves edited ones alone; Custom and unset are unaffected.

**Provenance.** Rows start from Tax Foundation's [State Individual Income Tax Rates and Brackets](https://taxfoundation.org/data/all/state/state-income-tax-rates-2026/) table for the table year (rate `>` threshold rows, standard deduction, personal exemption and credit columns, plus the footnotes marking states that start from federal taxable income), then every row is cross-checked against a second, state-authored source — the revenue department's instructions, rate schedules, withholding formulas or inflation advisories, or the statute or session law — and the state source wins where they differ.

- That pass (Sept 2026) corrected CA's standard deduction (Tax Foundation carried 2024's), HI's 2026 standard deduction (HRS §235-2.4), DC's (D.C. decoupled from the 2025 federal increase), OR's 2026 exemption credit, NJ's 5.525% rate (rounded to 5.53%), MA's 2026 surtax threshold, and picked up 2026 laws passed after Tax Foundation published: SC's H.4216 two-rate schedule and own deduction, GA's HB 463, UT's SB 60 and WV's SB 392 rate cuts.
- AZ and ME now carry their state-published 2025 figures (the aggregate's 2026 deduction was a pre-2025-federal-law placeholder), and NH is backed by the repeal of RSA ch. 77.
- Row fields: `taxYear` (may trail the table year — AZ, DC, ID, ND, VT and WA carry 2025 figures; Vermont published 2026 schedules in December 2025 that the table does not yet carry, and the rest have not published 2026 figures), `ratesSourceUrl` (the state document backing the brackets and deduction; NM's is a mirror of its revenue department's rate history because the state's own copy is not fetchable), `sourceUrl` (the state page backing `taxesSocialSecurity`, which the wizard step links as the Social Security treatment page; WA's is its capital-gains-only page), and `unverified`.
- Each SS flag is verified per state because no current aggregate source exists (Tax Foundation's SS page is dated 2023).
- Any figure that could not be confirmed against a fetched source is flagged `unverified` rather than guessed — currently none (`stateIncomeTax.test.ts` pins the exact set, so changing it is deliberate); the selector and the wizard step show a generic "unverified" note for any such state.
- Deductions combine the standard deduction and personal exemptions; states that start from federal taxable income set `usesFederalStdDeduction`. A credit-form exemption is stored as a `credit` on the schedule (dollars per return, so a joint return already holds both spouses'), taken off the bracket tax and floored at 0, for AR ($29 / $58), CA ($158 / $316), DE ($110 / $220), NE ($176 / $352), OR ($263 / $526) and UT (6% of the federal standard deduction, $966 / $1,932).
  - Optional per-schedule fields refine it: `creditPhaseOut` (UT: the credit shrinks 1.3% of income over $18,213 single / $36,426 joint) and `creditAgiCap` (OR: no credit above $100,000 single / $200,000 joint; the cap comes from the statute and the state's withholding formulas, which zero the allowances there).
  - `deductionPhaseOut` (`{ over, rate, floor? }`; CT: $1 per $1 over $48,000 joint / $30,000 single; SC: to zero between $80,000 and $190,000 joint, $40,000 and $95,000 single; WI: 19.778% over $29,039 joint, 12% over $20,119 single, down to the $700-each exemptions). `applyStateRow` refuses these rows, as it does the credit rows, so edit them by hand.
  - `federalTaxSubtraction` (OR): the federal income tax liability, capped at $8,750 and stepped down by a fifth for each $5,000 of income over $125,000 single, $10,000 over $250,000 joint, which the engine estimates with `calcFederalIncomeTax` on the same income.
  - The credit's source is the row's `ratesSourceUrl`, or `creditSourceUrl` where that page does not back it.
  - `retirementExclusion` (`{ minAge, perPerson? }` on `StateTaxFigures`): PA (59.5, unlimited; PA DOR gross-compensation guide: distributions from eligible plans "after retirement age" are never taxable), IL (0, unlimited; IL DOR: qualified-plan, 401(k), IRA and government-pension distributions are a subtraction with no age or dollar limit), NY ($20,000 per person from 59½, including IRA distributions; NY DTF seniors page and IT-201 instructions line 29) and DE ($12,500 per person from 60; Delaware DOR pension-exclusion FAQ). Edit by hand; `update:annual` never changes it.
    - Also AR ($6,000 from 59½) and MS (59½, unlimited), then IA (55, unlimited; Iowa DOR retirement income tax guidance), MI ($67,610 from 59½; MCL 206.30, with the 2026 limit from Treasury Form 446, read in secondary reports because michigan.gov refuses automated fetches), GA ($65,000 from 65; O.C.G.A. §48-7-27(a)(5) and the state auditor's summary) and WI ($24,000 from 67; Wisconsin DOR retired-persons page and Publication 106).
    - Not modelled: CO and other states' subtractions, Georgia's $35,000 at 62–64, Delaware's under-60 $2,000 tier, Delaware's counting interest, dividends and capital gains toward the $12,500, and Roth conversions in every state (unconfirmed).
  - AR's brackets are the DFA 2026 withholding formula, whose bracket adjustment above $94,700 is stored as a 13.7% band; its low-income table is ignored. A federal-deduction state's credit (e.g. IA's) is ignored.
- Not modelled: CA's exemption-credit phase-out at high income and its senior and dependent credits, DE's extra 60+ credit and 65+ deduction, and credits for dependents in every state.
- WA is entered as no wage tax (its tax is on capital gains only).
- Known gaps the bracket model can't carry (checked Sept 2026; revisit at each refresh): Ohio's flat $332 added once income passes its $26,050 zero band (OH tax is understated by up to $332 a year); Mississippi's per-spouse $10,000 zero band on a joint return (the table applies it once, so MS is overstated for two-earner couples); Alabama's and Rhode Island's income-phased deductions.
- Social Security is all-or-nothing per state. Colorado is flagged as not taxing it (full subtraction at 65 and over; 55–64 below $75k single / $95k MFJ AGI), which understates tax at 62–64 above those limits. CT, MN, NM, RI and VT exempt it below income thresholds, which the flag overstates; MT and UT are flagged as taxing it.
- Colorado Amendment 87 (passed November 2026, legal challenge pending) replaces the flat 4.4% with a graduated tax from 2027, so the Colorado row is wrong for projection years from 2027 until the February refresh; Hawaii and Rhode Island also change rates for 2027.
- Other 2027 changes already in law, for the February refresh (read at the state unless noted): NC 3.99% → 3.49%; NE top rate 4.55% → 3.99%; NY's first five rates down 0.1 point (3.8% to 5.8%); IN 2.95% → 2.90%; MT 5.65% over $95,000 joint → 5.4% over $130,000. GA's 4.865% with a $30,750 deduction can be delayed by its revenue test, and its exclusion rises to $70,000 at 65 (confirm both). MN brackets and IL's exemption ($3,025) are indexed.
- IL's and IN's `ratesSourceUrl` point at files that already show 2027, and CO's guide stops at 2025: replace the links at the refresh.
- Maryland's 2026 single deduction is $3,400 (2026 withholding guide). The joint amount had not been published, so the row keeps 2025's $6,700.
- Wisconsin's 2026 brackets, deduction and exemptions are from the state's 2026 Form 1-ES instructions.
- The retirement exclusions (DE, IL, NY, PA; AR and MS, then GA, IA, MI and WI, in later point changes) and the CT, SC and WI deduction phase-outs were added in December 2026 on the same terms as the credit rows below: no table-year bump, new selections get them at once, and an unedited snapshot made before keeps taxing retirement income in full until the next launch, which now adopts them. An older snapshot without the field is valid.
- The credit rows (CA, DE, NE, OR, UT) were split out of their folded deductions in December 2026 without a table-year bump: `STATE_TAX_TABLE_YEAR` is the tax year the figures describe, so bumping it mid-year would label every state's 2026 figures as 2027 and show the "update isn't published" note on all of them. A new selection gets the credit rows at once; an unedited snapshot made before that adopts them on its next launch (an unedited snapshot whose bundled row changed within the same table year is refreshed; an edited one is left alone), instead of keeping its folded deduction, which differs from the credit form by $150 to $2,000 a year. An older snapshot with none of the new fields is valid and computes as it always did.
- Tax Foundation's 2026 table can also lag mid-year law changes, so recheck each row against its state's current instructions at every refresh.

**Yearly refresh (mid-February, after Tax Foundation publishes — 2026's edition appeared 17 February, so the January release always precedes it):**

1. Run `npm run update:annual -- --scope state` to fetch and diff the new Tax Foundation table against the bundled one (see *Fetching the figures* below), then re-enter the changed rows' brackets and deductions (or `--apply --states …`), then check each row against its state's own published figures for that year and update `ratesSourceUrl` (the state's figures win; a state that has only published the prior year keeps the prior `taxYear`, sourced rather than `unverified`).
   - Also check for rate changes enacted after Tax Foundation published (the 2026 sessions changed SC, GA, UT and WV).
   - Re-verify each state's `taxesSocialSecurity` and `sourceUrl` against its revenue department, and re-evaluate the `unverified` flags.
2. Bump `STATE_TAX_TABLE_YEAR`, and the year in the `state-income-tax-table` entry's Tax Foundation `sourceUrl` in `legalReferenceRegistry.ts` (the un-yeared URL serves the previous year's page for a while). `--apply --states` bumps both when it rewrites rows; by hand otherwise. The dormant wizard hard-codes the same yeared URL in its state step's source links (`src/components/AnnualUpdateWizard.tsx`), and `AnnualUpdateWizard.test.ts` asserts it: bump both.
3. Update `stateIncomeTax.test.ts` (the pinned unverified set, any row-specific expectations) and run `npm test`; golden fixtures are unaffected because they pin Custom. `update:annual` compares a credit row against Tax Foundation with the credit folded back into the deduction (at the lowest rate), and `--apply --states` refuses a row that carries a credit or `federalTaxSubtraction` (edit those by hand from the state's own forms).
4. Bump the registry entry's `lastVerifiedYear` **only now**, with `npm run check:legal-refs -- --update --ids state-income-tax-table`. A plain `--update` refreshes snapshots and bumps nothing, so a January run can no longer mark this entry verified before the new page and bundle exist. Its `lastVerifiedYear` going stale each January is the entry's only real signal: the URL changes every year so there is never a baseline for a token diff, and the page always mentions the following year, so the `NEW YEAR` warning fires on every run and is a false positive here.
5. Update `docs/features.md`'s accuracy-table state row and the Glossary's vintage/`unverified` wording if the caveats changed. Ship it in a point release: unedited state selections adopt the new table on launch, and the Dashboard banner's state line says so.

### Figure migration — `src/state/figureMigration.ts`

Users never enter the yearly figures. A release rolls `DEFAULTS_BY_YEAR` (and so `DEFAULTS_VINTAGE` and `CURRENT_YEAR_DEFAULTS`), and each existing plan picks the new values up through the figure migration on its first launch. The engine side (what moves, state adoption, idempotence) is in [calculations.md](calculations.md#figure-migration-statefiguremigrationts); the user side is [Yearly tax figures](guide/maintenance.md#yearly-tax-figures).

**The marker.** A `localStorage` key, `corollary_figure_marker`, read and written by `store.ts` beside the Inputs mode and the Social Security dismissals, and kept outside `FireInputs` so loading a scenario or importing a file can't reset it.

**The self-employed notice.** `corollary_se_plan_notice` (`'pending'` or `'done'`), also in `store.ts`, is set once at launch: `'pending'` when the saved plan has self-employment earnings and no plan entered (it used to get an automatic Solo 401(k) contribution), `'done'` otherwise, on a first run and on dismissal.

**The open scenario.** `corollary_open_scenario` holds only the id of the scenario the plan was working from, written by `store.ts` whenever `activeScenario` changes. After the plan is loaded, `reopenScenario` reads that scenario and opens it only if the plan still equals it (the balances' year and schema stamp aside), so no "edited" flag is stored. A scenario that is gone or differs clears the key; a scenarios file that can't be read leaves it for the next launch.

**The Projection's columns.** `corollary_projection_all_columns` (`'1'` when All columns is on), read and written by `src/tabs/Projection.tsx`.

- Shape: `{ vintage, tableYear, pending, pendingVintage }`. `vintage` and `tableYear` are the last applied `DEFAULTS_VINTAGE` and `STATE_TAX_TABLE_YEAR`; `pending` is the banner's content, `{ entries, ruleNotes, stateLine }` (or `null`), and `pendingVintage` the year its heading names.
- The store reads it at creation into `figureNotice`, which `FigureUpdateBanner` (`src/tabs/dashboard/`) renders; the read sits in the store because loading it in a component effect fails `react-hooks/set-state-in-effect`. `dismissFigureNotice` clears `pending` and keeps the rest.
- Writes are best effort. A malformed marker reads as missing.
- A `firstRun` launch writes it current with nothing pending, so a new install never sees the banner.

**Every load path is sanitized.** `sanitizeInputs` (`src/state/sanitize.ts`) runs, in `'load'` mode, on each plan read back from outside the app: `storage.loadActive`, `storage.loadScenario` and `loadScenarios` (the returned value only: a schema write-back still stores the migrated record, never the sanitized one), the `.bak` payload recovered after a corrupt `active.json`, `applyInputs`, and the zustand `persist` hydration (its `merge` option, since `migrate` only runs when the stored version differs). Load mode keeps unknown keys, merges nothing over `DEF` and never supplies a missing `lastAnnualUpdateYear`, so the figure migration below still sees an absent stamp as 0. Imports use `'import'` mode, which drops and reports unknown keys.

**Files from a newer build.** `isFromNewerVersion` in `storage.ts` compares a file's `schemaVersion` (or `historySchemaVersion`) with this build's.

- `active.json` and `history.json`: a dated copy is kept with `backupBeforeMigration` before the load goes on, then a notice. If the copy fails the file is blocked, so it is neither loaded nor overwritten. The next save carries this build's stamp, so it happens once.
- `scenarios.json`: a newer record is read but never written back by the migration pass, only by the user updating it.
- An import sets `newer` on `ParsedImport`, and the confirmation says so.
- This protects only builds that have it, so raise `SCHEMA_VERSION` whenever a field is renamed or changes meaning.

**Correcting a figure within a year.** Not built yet; add it with the first correction that needs it. The figure migration runs only when `DEFAULTS_VINTAGE` rises, so a federal figure fixed mid-year would reach new plans only. List the superseded values for the current year beside `DEFAULTS_BY_YEAR`, and on load replace a stored figure only when it equals one of them, so a value the user typed is left alone. The state table already handles this through `bundledRowDiffers`.

**A half-typed value on the way out.** When the window is hidden or closing, `store.ts` calls `commitOpenDrafts()` (`@corollary/ui`) before flushing the pending save. It confirms the text in the open `FieldInput` as Enter would, without moving focus; text that is not a number is refused as usual.

**Two gates on the active plan.** `finalizeBootstrapInputs`, the closing step of `bootstrapInputs`, migrates whichever inputs won when the marker is missing, or `marker.vintage < DEFAULTS_VINTAGE`, or the plan's own `lastAnnualUpdateYear` stamp (absent counts as 0) is below `DEFAULTS_VINTAGE`.

- The marker is written synchronously in that step, but the plan file is written by the debounced save 500 ms later. Quitting or crashing inside the debounce, a failed save, and an older file coming back through `.bak` recovery or a restored backup would each leave a current marker beside old figures. The stamp is saved in the same file as the figures, so it can't disagree with them.
- The marker owns what the stamp can't: the pending banner and the previous state table year.
- A marker lost after a migration re-runs it; the user's later customisations of legally sourced fields are then overwritten again and tagged as replaced. This is accepted.
- Baselines: the "replaced your value" mark and the due rule notes use the earlier of the marker's vintage and the plan's pre-migration stamp (the stamp alone without a marker); the state line compares against the marker's `tableYear`, or the snapshot's own `tableYear` without a marker, so a Custom or unset plan with no marker gets no state line on that launch.
- New entries merge into an existing `pending` keyed by field, keeping the earliest old value and the latest new one and dropping a field whose two values are equal, so a user who skipped a release sees one cumulative change per field. Rule notes are de-duplicated; a new state line replaces the old one.

**Scenarios and imports** migrate on read in `storage.ts` (`readScenarioPlans`, behind `loadScenario` and `loadScenarios`, and `parseImportedPlan`), gated only by their own stamp read before the merge over `DEF`. They discard the entries, never write figures back to `scenarios.json` and never touch the marker. Residual gap: a scenario saved after 1 January 2027 by an older build that stamped the calendar year carries stamp 2027 with 2026 figures and is skipped.

**The year the balances are from.** `FireInputs.balancesYear` (0 = unknown) travels with the plan and is read only by `staleBalancesWarning` (`planWarnings.ts`). The rules are in `src/state/balancesYear.ts`.

- `store.ts` stamps it with `calendarYear()` when `update` or `applyMany` changes an account balance (`stampChangedBalances`), unless the call names the year itself, as a check-in does; **Balances are still correct** sets it alone. It sits in the inputs, so Undo restores it with them.
- `withBalancesYear` fills in a missing or future year: this year for a sample; the file's own `currentYear` (when the plan was last open) at launch, in `parseImportedPlan` and in `loadScenario`, which falls back to the scenario's `updatedAt`. A plan with no balances stays at 0. No `SCHEMA_VERSION` bump, since an absent field is the 0 case.
- It must never count as a difference between plans: scenario checks compare `planText`, `ATTRIBUTION_IGNORED_KEYS` lists it, and it has no row in `sections.ts`, so Compare and the Plan Summary's inputs never show it.

**`RULE_CHANGE_NOTES`** (`src/state/ruleChangeNotes.ts`) holds plain-language notes per vintage for structural changes a figure diff can't show (a new IRMAA tier, a reshaped ACA schedule). Add a `<year>: [...]` entry with every roll, even an empty list, one entry per line: a script parses the keys as text. The banner shows every note for a vintage above the user's baseline.

**The Annual Update Wizard is dormant.** `AnnualUpdateWizard`, its steps and tests, `computeSmartPrefillUpdates` and `DEFAULTS_BY_YEAR` stay in the codebase; nothing imports the wizard, so Vite doesn't bundle it. Its header and Done stamp read `DEFAULTS_VINTAGE`. To revive it, restore the lazy `AnnualUpdateWizard` import, its `showAnnualUpdate` state and its mount in `App.tsx`, and add one Settings menu item in `TopBar.tsx` (through an `onLaunchAnnualUpdate` prop) that opens it; `git log -S onLaunchAnnualUpdate` finds the commit that removed them.

### Fetching the figures — `npm run update:annual`

`scripts/annual-update/` goes out and finds next tax year's figures, compares them with what the app ships, and prints a report. It is a **dev-time tool** — nothing in the shipped app fetches anything, so the "no cloud dependency" and "only network call is the opt-in GitHub release check" guarantees are unaffected. Needs Node 22.15+ (it loads `src/` through a small resolve hook, `scripts/lib/register-ts.mjs`) and `pdftotext` from poppler (`brew install poppler`) for the IRS PDFs; without it the IRS sources report as unreachable rather than guessing.

```bash
npm run update:annual                          # dry run, target year = next year from September on, else this year
npm run update:annual -- --year 2027 --scope federal
npm run update:annual -- --refresh             # clear the cached IRS documents first, so a re-issued Rev. Proc. is re-read
npm run update:annual -- --apply               # write every `ready` federal value; refuses unless every field is ready or unchanged
npm run update:annual -- --apply --allow-partial   # apply the ready fields anyway (the year rolls once; a later run won't re-roll)
npm run update:annual -- --scope state --apply --states GA,WV   # rewrite only the state rows you reviewed (or `all`)
npm run update:annual -- --url ssa-wage-base=./saved-page.html  # override one source with a URL or a locally saved file
npm run update:annual -- --check-state-sources # also reach every bundled state DOR URL (slow)
```

**Where each figure comes from.** The IRS publishes every Rev. Proc. and Notice at `irs.gov/pub/irs-drop/{rp|n}-YY-N.pdf` the day it is issued, so the tool probes those numbers for the year before the target year and picks the document by content — it does not depend on a news-release index.

- `irs-inflation-revproc` (brackets, LTCG breakpoints, standard deduction and its §63(f) 65+ additional amounts), `irs-retirement-notice` (401(k)/IRA/SIMPLE/§415(c)/§401(a)(17), IRA and Roth phase-outs), `irs-hsa-revproc`, `irs-aca-revproc` (applicable-percentage table); `ssa-wage-base` (cbb.html); `cms-irmaa` (the IRMAA tables in CMS's yearly Medicare premiums fact sheet, `cms.gov/newsroom/fact-sheets/<year>-medicare-parts-b-premiums-deductibles`; a 404 reads as not yet published); `hhs-poverty` (the ASPE poverty-guidelines API — the marketplace applies the *prior* year's guideline to a coverage year, so a 2027 target reads 2026's); `tax-foundation` for the state table.
- Parsers anchor on the Code section each figure is cited under and are tested against saved 2026 documents (`scripts/annual-update/__fixtures__/`), which must reproduce the shipped 2026 defaults exactly.

**Statuses.** Each field comes back `ready` (differs from the shipped value), `unchanged`, `not-yet-published` (the document or page for that year doesn't exist yet — normal before October–November for the IRS/SSA/CMS and before mid-February for Tax Foundation), `parse-failed` (the document is out but its wording changed — read it by hand or pass `--url`), `failed-validation` (a value outside plausible bounds, a bracket list that isn't ascending, MFJ standard deduction not twice single, etc. — see `validate.ts`; never applied), or `unreachable`. A report is also written to `scripts/annual-update/out/proposal-<year>.json` (gitignored, along with the cached IRS documents).

**The partial-apply guard.** `--apply` first checks the federal statuses and refuses, writing no source file, unless every field is `ready` or `unchanged` (`partialApplyRefusal` in `apply.ts`). The roll happens once: a second `--apply` for the same year does not re-roll `DEFAULTS_BY_YEAR`, so applying half a year cannot be repaired by re-running. `--allow-partial` overrides the guard for the rare year that has to ship without one source.

**`--apply`** then edits files mechanically:

- It freezes the outgoing year's `CURRENT_YEAR_DEFAULTS` into `DEFAULTS_BY_YEAR` and rewrites the `financial.ts` constants or `defaults.ts` literals each field lives in.
- `DEFAULTS_VINTAGE` (`defaults.ts`) is the highest `DEFAULTS_BY_YEAR` key, so the roll moves it to the new year; `DEF.lastAnnualUpdateYear` reads it, the figure migration carries the new values into existing plans, and the Dashboard's "this version's figures are older than the calendar year" alert fires while it trails the calendar year.
- It rewrites the `// Vintage:` comment above `CURRENT_YEAR_DEFAULTS`: its years move to the new year, and each IRS Notice or Rev. Proc. number moves to the one in the new source URL.
- It replaces superseded IRS document numbers inside registry `citation` strings, with the `(YYYY …)` year that follows one. Citations without an IRS document number (`SSA Oct-<year> release`, `CMS <year> Medicare Part B/D fact sheet`) stay by hand.
- It bumps `lastVerifiedYear` only on registry entries whose every field was read and verified.
- It prints an exact old-to-new table of the lines in `docs/features.md` and `src/tabs/Glossary.tsx` that quote a superseded figure, then what only a person can do: the `BASE` fixture and `tax.ts` fallbacks, the golden-master regeneration, any IRS source with no document number in its URL, and the registry entries it could not fully verify.
- State rows are **never rewritten unless named with `--states`** — Tax Foundation is the starting point and the state's own source wins (see below), so the report lists each difference with the state source to check; rewritten rows are marked `unverified` until you cross-check them.
- `taxesSocialSecurity` and `usesFederalStdDeduction` are never changed automatically, and Washington (capital gains only) is always manual.

Run it from August to November for the federal figures and again in mid-February for the state table (see the [calendar](#calendar)); it complements, and does not replace, `npm run check:legal-refs`, which still covers the statutory constants it does not read.

### Checking the year is done — `npm run annual:check`

```bash
npm run annual:check -- --year 2027              # every section
npm run annual:check -- --year 2027 --offline    # skip Sources, the only section that needs the network
npm run annual:check -- --year 2027 --root <dir> # run the tree sections against another checkout
```

`scripts/annual-update/check.ts` prints PASS or FAIL per section, each unmet item beneath it with its file and line, and exits non-zero on any failure. It writes no tracked file. The target year defaults like the other two scripts. Sections, in order:

- **Sources.** Runs the `update:annual` dry run and reads `scripts/annual-update/out/proposal-<Y>.json`: every federal field must be `ready` or `unchanged`. The state table's status is printed for information only.
- **Consistency.** Runs `src/constants/annualConsistency.test.ts`, which owns every constants, registry and doc-figure assertion: `BASE` and the `tax.ts` fallbacks equal `CURRENT_YEAR_DEFAULTS`; `DEFAULTS_BY_YEAR` is contiguous from 2026 with matching keys; every registry entry is reviewed for the vintage (`isReviewDue`, honouring `reviewEveryYears`); the listed `docs/features.md` rows and Glossary examples quote the current figures; every legally sourced field has a banner label; `src/calc/` has no bare fallback literals.
- **Vintage.** `DEFAULTS_BY_YEAR`'s newest key is the target year.
- **Year-literal sweep.** `src/`, `docs/` and `README.md` (tests and `__fixtures__` skipped) are searched for IRS document numbers issued two years before the target year and for the previous year in a sentence that also carries a dollar figure. Named exceptions live in `SWEEP_ALLOWLIST` (`scripts/annual-update/sweep.ts`).
- **Docs.** A `### Changed` or `### Added` bullet under `CHANGELOG.md`'s `## Unreleased` has the year followed, in the same sentence, by "figures", "limits", "brackets" or "thresholds" (a bullet under `### Internal` or one that only mentions the year does not count), and `RULE_CHANGE_NOTES` has a key for it (an empty list counts).
- **Gates.** `npm run typecheck` (which includes the `scripts/` typecheck), `npm run lint` and `npm test`, plus the two cargo checks when `src-tauri/` differs from its merge-base with `main`.

`--root` applies to Vintage, the sweep and Docs; the tests run them against the committed fixture trees in `scripts/annual-update/__fixtures__/check/`. Golden-fixture regeneration is never part of the check: it stays a reviewed human step.

### After editing

```bash
npm run typecheck   # confirm no type errors
npm test            # confirm all tests pass
npx vitest -u src/calc/engine.domain.test.ts   # regenerate golden fixtures after reviewing the diff
```

### Checking everything at once — `src/constants/legalReferenceRegistry.ts`

Rather than hand-maintaining a list here of what does and doesn't change annually, `src/constants/legalReferenceRegistry.ts` catalogs every legally-sourced constant in the app — both the release-updated figures above and the ones that only live in code (unindexed SS/NIIT/§121 thresholds, RMD ages, IRC §72(t) penalty rates, the ACA's structural FPL bands, the 72(t) SEPP AFR safe-harbor floor, and the bundled state income tax table in `constants/stateIncomeTax.ts`, etc.), each with its citation, source URL, and the year it was last verified.

- Run `npm run check:legal-refs` to fetch every source URL and print what needs a look: entries whose review is due for the target year, sources whose page content (dollar amounts, percentages, years, Notice/Rev. Proc. numbers) changed since the last snapshot in `scripts/legal-refs-snapshots.json`, annual-indexed sources that now mention the year being prepared, and sources that fail to fetch (a 404 usually means the registry URL rotted).
- **Review cadence.** `isReviewDue` (in the registry) decides when an entry is due: an `annual-indexed` entry every year, a `statutory-fixed` one every `STATUTORY_RECHECK_INTERVAL_YEARS` (3), and an entry with `reviewEveryYears` on its own interval (the ACA structural schedule and the Medicaid-expansion list set 1). The script and `annualConsistency.test.ts` share it.
- Nothing in the app is changed automatically.
- **Annual routine (Oct–Nov, once the sources publish; see the [calendar](#calendar)):** run `npm run check:legal-refs -- --year <Y>`, review each flagged source and update `defaults.ts` / `financial.ts` as needed. Then `npm run check:legal-refs -- --update` saves the current pages as the new baseline in `scripts/legal-refs-snapshots.json` and bumps no `lastVerifiedYear`; `--update --ids a,b` also bumps exactly the named entries to the target year, skipping any whose source was unreachable on that run. Name only entries you actually confirmed.
- Commit both files.
- `--year <Y>` picks the target year (default: the shared rule above). `--offline` skips the network and checks review dates only.
- `legalReferenceRegistry.test.ts` fails if a newly-added `financial.ts` constant isn't filed under either the registry or that test's `NON_LEGAL_CONSTANTS` allowlist, so nothing new can go untracked silently.

### Bundled third-party data — `src/data/shillerAnnualRealReturns.ts`

`SHILLER_ANNUAL_REAL_RETURNS` (annual real S&P 500 total returns, 1872–2025) backs the Sequence Risk tab's historical block-bootstrap Monte Carlo mode.

- It's derived from Robert Shiller's "Irrational Exuberance" dataset (`ie_data.xls`, [shillerdata.com](https://shillerdata.com/)) — the December-to-December ratio of his "Real Total Return Price" column, year by year.
- There is no programmatic refresh: to extend the series, re-download `ie_data.xls`, take the same Dec-to-Dec ratios, append the new year(s), and update `SHILLER_START_YEAR`/the array in place (also update the `BASE` fixture in `src/calc/__fixtures__/baseInputs.ts` and any test expectations in `src/calc/*.test.ts` that pin specific years, plus the length/coverage assertions and the series-sum guard in the "bundled dataset sanity" block of `src/calc/engine.domain.test.ts`).
- Shiller's data is offered for free download with no license agreement required and is treated as freely redistributable factual/historical data, attributed accordingly in the module's own comment — this isn't an annual obligation the way IRS figures are, just an occasional one if the series is worth extending.

### Third-party notices — `THIRD_PARTY_NOTICES.md`

MIT and Apache-2.0 require the license text to travel with binary copies, so the installers carry `THIRD_PARTY_NOTICES.md` as a bundle resource (`bundle.resources` in `tauri.conf.json`) and the repo keeps the same file at its root.

- Everything above the `GENERATED:BEGIN` marker is hand-written (fonts, the Shiller data, government figures). Everything below it is written by `npm run licenses` (`scripts/generate-notices.ts`).
- The generator lists the runtime closure only: npm packages reachable from `package.json` `dependencies`, and Rust crates reachable through normal (non-dev, non-build) dependencies of `src-tauri` for both `aarch64-apple-darwin` and `x86_64-pc-windows-msvc`. It reads `cargo metadata --offline`, so the crates must already be in your local cargo registry (build once, or `cargo fetch`).
- Where a package offers a choice (`MIT OR Apache-2.0`) it elects the cheapest allowed license, preferring one whose text the package actually ships. A license that is not in `ELECTION_COST` (GPL, LGPL-only, a new custom one) fails the run, so adding one is a decision. A package with no license file gets the standard text of its declared license, marked as reconstructed.
- `src/utils/noticesFingerprint.test.ts` fails when `package-lock.json` or `src-tauri/Cargo.lock` gain, lose or change a runtime package without a regeneration. A Corollary version bump or a dev-only dependency change does not trip it. `npm run licenses -- --check` does the same comparison on the full file.
- After adding or upgrading a dependency: `npm run licenses`, read the diff, commit it with the lockfile. A tool that updates lockfiles for you does not regenerate the notices.

---

## Rust dependency audit

`cargo audit` (`cargo install cargo-audit`) checks `src-tauri/Cargo.lock` against the RustSec advisory database. Run it from `src-tauri/`: the config at `src-tauri/.cargo/audit.toml` is not read from the repo root.

- Fix a finding with a targeted `cargo update -p <crate>`, not a blanket `cargo update`, so the diff stays reviewable. A fix that needs a newer tauri also needs the matching `@tauri-apps/*` npm packages (the build rejects a version mismatch), then `npm run licenses` and `npm ci`.
- `audit.toml` ignores only advisories with no fix upstream: `chrono` (in the lockfile but compiled on no target) and `zbus_names`, `zvariant`, `zvariant_derive` (Linux-only, via `tauri-plugin-opener`). Re-check them on every tauri bump and delete an entry once its crate leaves the lockfile.
- The `opener:allow-open-url` capability in `src-tauri/capabilities/default.json` allows `https://*` on purpose: the app opens links to the IRS, SSA, CMS, healthcare.gov, Tax Foundation, GitHub and 50 different state revenue departments (each state row's `sourceUrl` and `ratesSourceUrl`), and a host list that long would go stale with every state-table refresh. The calls all pass fixed URLs from bundled data, never user-typed ones.

---

## Tech stack

| Layer | Technology | Why |
|-------|-----------|-----|
| Framework | React 19.3.x | Component model maps cleanly to the tab-per-feature structure. Concurrent rendering keeps the UI responsive while Monte Carlo runs off-thread in a Web Worker. |
| State management | Zustand 5.1.x (with `persist` middleware) | Single flat `FireInputs` object shared across every tab. Zustand's `persist` middleware keeps a webview-localStorage copy for instant hydration on launch (`active.json` remains the source of truth), and the store is trivially subscribable from any component without prop drilling. Redux would be overkill for a single-user app with no async action queue. |
| Frontend bundler | Vite 8.4.x | Bundles the React frontend that Tauri loads into its webview; `tauri dev`/`tauri build` invoke it internally. Near-instant HMR during development — important when iterating on calculation output. |
| Charts | Chart.js 4.6.x | Canvas-based rendering keeps frame rates high when updating 40+ year projection charts on every keystroke. Lighter than D3 for the declarative chart types (line, bar, doughnut) used throughout the app. |
| Styling | `@corollary/ui` design system + vanilla CSS | `packages/ui` is a workspace package holding the token layer (`--bg`, `--text`, `--accent`, `--green`/`--amber`/`--red`, `--fs-*` type scale, `--sp-*` spacing scale — see [packages/ui/README.md](../packages/ui/README.md)) and presentational components (`KPI`, `StatRow`, `FieldRow`, `ToggleRow`, `Tooltip`). `src/style.css` builds app-specific layout on top of the same tokens. No build-time CSS-in-JS overhead, no framework lock-in. Theme is `html[data-theme]`, switched from the top bar's **Settings ▾** menu (`useTheme` hook); dark is the default and applies when no attribute is set. |
| Testing | Vitest 5.1.x | Same config as Vite — no separate Jest config to maintain. Fast parallel test runs. All calc logic is pure functions, so tests are straightforward input/output assertions with no mocking — the component smoke and render tests at `src/` level (`Dashboard.smoke.test.tsx`, `tabs.smoke.test.ts`, `Compare.render.test.tsx`, …) are the exception, and they lean on a two-global shim rather than a mock framework. `engine.domain.test.ts` adds a golden-master layer on top of the per-function units: `toMatchFileSnapshot` on the full CSV projection for three scenarios, plus invariant sweeps and a check that the shipped defaults still match the documented accuracy table. |
| Language | TypeScript 7 / TSX (a TypeScript 6 copy stays for typescript-eslint, which does not support 7 yet) | `FireInputs` is a single flat interface threaded through every calc function. TypeScript catches mismatched field names and type errors at edit time, which matters when the same field (e.g. `irs401kLimit`) is read by a dozen functions. |
| Fonts | Geist, Geist Mono (`@fontsource-variable/geist`, `@fontsource-variable/geist-mono`) | One family, drawn together: Geist for labels and prose, Geist Mono for every figure so financial tables and numbers keep a consistent width. Variable fonts, so one file covers every weight, and bundled so the app stays offline. Loaded in `src/main.tsx`; `@corollary/ui` ships no fonts, only the `--font` / `--mono` tokens. Set fonts only through those tokens, since `src/fontTokens.test.ts` fails on a literal family name, and canvas text must read the computed `--mono` because canvas ignores `var()`. |
| Desktop shell | Tauri 2 | Wraps the React frontend in a native window — a dock icon on macOS, a Start Menu entry on Windows — double-click to launch, no server or terminal. Tauri renders in the OS's own webview (WebKit on macOS, WebView2/Chromium on Windows) rather than bundling one; the macOS binary is ~10 MB (vs ~150 MB+ for Electron), and the Windows installer is larger since it can bundle a WebView2 bootstrapper as a fallback. The Rust layer is scaffold-only — it registers the `fs`, `dialog` and `opener` plugins, single-instance on Windows, the updater pair once configured and a log plugin in debug builds, and fits the window to small screens; all app logic stays in TypeScript. |
| Persistence | Plain JSON files via `@tauri-apps/plugin-fs` | Human-readable files in `~/Library/Application Support/com.corollary.app/` (macOS) or `%APPDATA%\com.corollary.app\` (Windows) — backed up by copying a folder, inspectable in any text editor, no database engine or native module builds. All persistence goes through one module (`src/state/storage.ts`), which resolves the OS-appropriate path via Tauri's `BaseDirectory.AppData`. |

**Content Security Policy.** `src-tauri/tauri.conf.json` sets a CSP for the built app: scripts, fonts and images only from the app itself (plus `data:` for inline SVG/fonts), styles from the app plus inline (React `style=` attributes need it), and network access only to Tauri's IPC channel and `api.github.com` (the on-demand update check). `base-uri`, `form-action` and `object-src` are `'none'` (they don't fall back to `default-src`, and the app has no `<base>`, form submission or plugin content), and `frame-ancestors` is `'none'` (a no-op in a meta-delivered policy, so a browser may log that it is ignored).

**Capabilities.** `src-tauri/capabilities/default.json` grants only what the app calls: the app-data file operations, `dialog:allow-save` (export; import uses an `<input type=file>`), `core:webview:allow-print`, and `opener:allow-open-url` scoped to `https://*`, not `opener:default`, which would also allow `http:`, `mailto:`, `tel:` and revealing files in the file manager. `src/securityConfig.test.ts` holds the exact permission list, the exact `security` settings and the one-file rule for `capabilities/`, so any change to them fails until the test is edited too. It also checks that the legal-source and state-table links are `https:`.

- It applies only to a built binary — `npm run app:dev` loads the Vite dev server directly and ignores it — so verify a CSP change with `npx tauri build --debug --bundles app`, not the dev server.
- Adding any new network call, external font/image, `eval`, or `blob:` worker means widening the matching directive.
- Tauri adds nonces/hashes to `style-src` only for inline `<style>` elements in `index.html` (there are none; Vite emits an external stylesheet) — if that ever changes, `'unsafe-inline'` stops applying and inline `style=` attributes break.

---

## Project structure

This is the map of the source tree: where each kind of code lives and what owns it.

### `src/`

| Path | Role |
|------|------|
| `state/` | `defaults.ts` (all input fields and defaults); `storage.ts` (all persistence: JSON files in the app-data dir, plus `exportTextFile` for the plan JSON and projection CSV exports, so no component imports a Tauri file plugin); `store.ts` (Zustand store with persist middleware and debounced disk sync; its separate `useInputsStore` holds the undo history (see [Undo history](#undo-history)) and the per-person "no Social Security benefit" dismissals (kept in localStorage rather than the plan file); `replacePlan.ts` (the only way the whole plan is replaced: copy first, then one undoable step; import, sample, scenario load and reset all use it); `useAppStore.ts`; `stateTaxSnapshot.ts` (pure transitions for the state-tax selection: select, Custom, reset, restore, adopt a newer bundled year, edit a figure); `figureMigration.ts` (the figure migration, banner labels and text) and `ruleChangeNotes.ts` (`RULE_CHANGE_NOTES`) |
| `calc/` | Pure calculation functions, no React. Modules listed below; `engine.ts` is the barrel export |
| `constants/` | `financial.ts`: all numeric constants (IRS limits, thresholds, multipliers) in one place, imported rather than inlined. `stateIncomeTax.ts`: the bundled 51-jurisdiction state income tax table and its table year (refreshed by code edit yearly). `acaMedicaidExpansion.ts`: the non-expansion and community-rated state lists behind the ACA defaults |
| `data/` | `shillerAnnualRealReturns.ts`: bundled real S&P 500 total returns 1872–2025 (Robert Shiller dataset), backing the Sequence Risk tab's historical block-bootstrap Monte Carlo |
| `format/` | `r2`, `fmt$`, `fmtK`, `fmtPct`, `fmtAge`, `fmtOrDash`, `displayValue`, `parseValue`, `projectionToCSV` (Projection-tab CSV export) |
| `hooks/` | `useMonteCarloWorker.ts` (runs Monte Carlo as four chunk workers in parallel, merges them, returns result and loading state), `useEarliestFireWorker.ts` and `useSpectrumFireWorker.ts` (the earliest-FIRE and FIRE Spectrum searches, which run many Monte Carlo passes), `useRetireAgeRatesWorker.ts` (the success rate at each What-If retirement age), `useHeadlineResults.ts` (the three figures of the results line and the Tab inputs panel, and what they were; see [Headline results](#headline-results)), `resultCache.ts` (the result cache all three worker hooks read before starting a worker, and `subscribeShared`, which lets two screens mounting the same inputs share one run: results are deterministic for identical inputs, so a hit is exact; all results also persist in the `corollary_result_cache` localStorage key (40 entries; a Monte Carlo entry is the summary without its projection rows, rebuilt on a hit), stamped with app version, `DEFAULTS_VINTAGE` and calendar year, and the persisted tier is off in dev), `useTheme.ts` |
| `workers/` | `montecarlo.worker.ts`: Web Worker entry point for off-thread Monte Carlo; runs one of the `MC_CHUNKS` (4) chunks and posts it back, and the hook merges the four; `earliestFire.worker.ts` and `spectrumFire.worker.ts` are the two search workers; the Spectrum hook starts four `spectrumFire.worker.ts` instances, one per tier, and resolves when all four return |
| `report/` | The Plan Summary PDF: `buildPlanReport.ts` (pure data model), `PlanReport.tsx` (Letter-sized view), `ReportCharts.tsx` |
| `utils/` | `terms.ts`: the one name for each headline figure and the two ways an age is said (`canRetireAt`, `reachedAt`); `terms.test.ts` fails on a retired name in shipped text. `planWarnings.ts`: the warning engine (`getInputWarnings`: abnormal or inert inputs, each tagged with the Inputs section that owns it; `getPlanAlerts`: the Dashboard's Needs attention list; `getSetupWarning`: Setup Wizard step checks; `getCompareWarning`). `planGaps.ts`: which people lack a Social Security benefit or healthcare cost input, given the dismissals. `timeline.ts`: the milestone spine for the Timeline tab. `successTone.ts` and `fundedTone.ts`: the colour of a success rate and of a funded share. `paletteIndex.ts`: the command palette's rows and ranking; `paletteSynonyms.ts`: the everyday words that find a field or an action. `calendar.ts`: the wall-clock helper (`calendarYear`, `yearOf`) behind every `currentYear` fallback; `calendar.test.ts` fails on any other `new Date().getFullYear()` in shipped `src/` |
| `components/` | `AnnualUpdateWizard` (dormant, no entry point), `BinIcon`, `CardTitle` (a card's heading, with its tip), `ChartCanvas`, `Dialog` (the shell every window shares, with its close button and step footer), `FieldRow`, `GlossaryLink`, `GuidedTour` (the Quick tour; its steps are in `tourSteps.ts`, anchored by `data-tour` attributes), `KPI`, `ItemField` (a field for a value held by a window), `NotEnoughYet` (what a result tab shows on a blank plan; `resultsMissing` in `src/utils/planReady.ts` decides), `AcaSetup` (Guided ACA setup), `ScenarioManager`, `SetupWizard`, `Sidebar`, `StateTaxSelect`, `StatRow`, `TabDescription`, `Tooltip`, `TopBar` |
| `tabs/` | Tab components, one file each, plus `dashboard/` subcomponents; `inputFields.ts` holds every `FieldDef` (labels, units, tips) |
| `tabs/aca/` | The ACA tab's drawdown plan (`drawdownPlan.ts`) and card |
| `tabs/checkins/` | Net Worth's check-ins: `CheckInsCard.tsx` (tracking, saving, the update to the plan), `CheckInForm.tsx`, `fields.ts` (which accounts and plan fields the form offers), `useCheckInResults.ts` (the results kept with a check-in) and `ResultsTable.tsx` (then and now), `CheckInFan.tsx` (the chart), `LastCheckInCard.tsx` (the Dashboard line) |
| `tabs/compare/` | Compare's side-by-side table (`rows.ts`, `SideBySide.tsx`); the scenario picker window is `components/ComparePicker.tsx` |
| `tabs/glossary/` | Glossary search and navigation, and the math card: `mathModel.ts` (the `EntryMath` shape: `formulas` with an optional `label`, symbol legend, `note` and small `table`, plus `rules`, `limits`, `traces` and `engineRef`; section and search helpers), `MathCard.tsx` (the tabbed card). Put an entry's math in `calc` on its `Glossary.tsx` row. Equations are plain text (`^{n}` is a superscript, a newline a line break); code names go in `engineRef`, not the prose. `traces` lists `TRACES` ids (`src/trace/registry.ts`) and the card renders their trees on the reader's own plan, so a new traceable number can be explained by adding its id |
| `tabs/inputs/` | The Inputs tab's parts (`Inputs.tsx` itself sits in `tabs/` and renders `ledger/LedgerInputs.tsx`): `sections.ts` (the manifest: groups, sections, each section's tier, the field-key lists, and `inputsPath`, the path label other tabs quote); `keyRenderers.tsx` (turns each manifest key into rows, with a cell per person or one for the household); `SectionView.tsx` (section decorations and the wizard's `KeyListView`); `groupStatus.ts` (group icons and done dots); `lists.ts` (what each list's entries hold); `shared.tsx` (small shared helpers). `ledger/` holds the shell: `LedgerInputs` (group tabs, last change and Undo, the group's table), `SectionBand` (`LedgerTable`, and a section as a band in it), `rowBlocks.ts` (Household / Each person split and the reveal rule), `summary.ts` (each closed section's main figure, one entry per section), `LedgerRow` (every row's label and columns, and the only place that sets their widths), `LedgerList` (a list's entries as rows, with add, copy, move and remove). An advanced entry shows once it holds a value, was edited this session or "Show N more fields" is on; an empty advanced-only section stays closed and reads "Not used". A section with `host: 'aca'` is skipped by the tabs and rendered on the ACA tab in a `LedgerTable` of its own; it stays in the manifest for Compare and the Plan Summary. If the `tabAca` flag is turned off its fields are unreachable. |
| `tabsManifest.ts` | The tab routing table (`MANIFEST` rows; `TABS` derived from it), imported by `App.tsx` and the tab smoke sweep |
| `types/` | `index.ts`: all TypeScript interfaces. `FireInputs` is the flat object every calc function takes; `InputsMode` and `SsDismissed` are the shared Inputs-state types |
| `App.tsx` | App shell; renders `TABS` from `tabsManifest.ts` plus the Dashboard, which it imports normally so launch shows no placeholder. A click sets `place`; the content follows through `useDeferredValue` (`shown`), so the sidebar answers at once and the old tab stays up until the new one is ready. Scrolling (`hooks/useTabScroll.ts`) and field links (`tabs/inputs/flashField.ts`) run once `shown` is on screen |
| `hooks/useStickyState.ts` | `useState` that outlives a tab change for the session; `perPlan` drops the value when another plan is loaded (`state/planReplaced.ts`) |
| `Dashboard.smoke.test.tsx`, `tabs.smoke.test.ts` | Component smoke tests, kept at `src/` level so they are not bundled into the app |
| `trace/` | The "Why this number" drawer: `TraceContext.tsx` (provider), `TraceValue.tsx` (the clickable number), `Drawer.tsx` (the overlay shell: backdrop, dialog, focus, Escape), `TracePanel.tsx` (the trace bodies and the live strip), `TabInputsPanel.tsx` (the panel docked beside the tab, its `TabInputsPill` button, and `AppFrame`, which marks the app `inputs-docked` while it is open), `TraceTree.tsx` (the math rows; the first two layers open, deeper groups behind **Show breakdown**), `registry.ts`, `labels.ts` (names an input and where it lives, for **Edit →**) and `nudges.ts` (test-only: with `calc/trace/drivers.ts` it proves a tree names every input that moves its number). The numbers themselves are `calc/trace/` |
| `style.css` | App-level layout/grid CSS, built on the token layer from `@corollary/ui` |

### `src/calc/` modules

| Module | Role |
|--------|------|
| `fire.ts`, `projection.ts`, `montecarlo.ts`, `analysis.ts`, `cashflow.ts`, `debt.ts` | FIRE targets, the year-by-year projection, Monte Carlo, earliest-age search, current-year cash flow, debt amortization |
| `aca.ts`, `rmd.ts`, `irmaa.ts`, `tax.ts` | ACA subsidy, RMD tables, Medicare IRMAA, federal/state tax |
| `roth.ts` | Fill-to-target Roth conversion solver |
| `ss.ts` | FRA, spousal and survivor benefit factors |
| `spending.ts` | Guyton-Klinger guardrails |
| `accounts.ts` | `AccountKind`/`ACCOUNT_KINDS` registry: draw-context order, RMD family grouping, penalty exemption, income/MAGI routing. The seam `projection.ts`'s per-year loop reaches through instead of naming accounts positionally |
| `ira.ts` | Traditional IRA: combined-limit phase-out split, Form 8606 pro-rata conversion / backdoor Roth |
| `hsa.ts` | HSA: shared self-only/family contribution clamp with per-spouse catch-up, threshold medical/non-medical withdrawal split |
| `rothOrdering.ts` | Roth withdrawal ordering: `rothIra`'s contributions → conversions (FIFO, 5-year clock) → earnings, `roth401k`'s pro-rata split, the account-level qualified-distribution test |
| `selfEmployed.ts` | Solo 401(k)/SEP-IRA/SIMPLE IRA: Solo 401(k)'s two-part elective-deferral + profit-sharing clamp, SEP-IRA's comp-cap-then-rate, the entered employer share both use, SIMPLE IRA's deferral/catch-up limit and time-windowed early-withdrawal penalty |
| `inheritedIra.ts` | Inherited IRA: per-entry tracked/compounding balance, the 10-year rule vs. lifetime-stretch regimes, the single-life-expectancy divisor shared with `rmd.ts`'s SEPP table |
| `sepp.ts` | 72(t) SEPP: Fixed Amortization/Annuitization's shared level-payment annuity formula, plus the RMD method (see `EarlyWithdrawal.tsx` and `rmd.ts`'s Single Life Expectancy table) |
| `networth.ts` | `calcNetWorth`, shared by NetWorthWaterfall and the Dashboard hero so the two figures can't disagree |
| `engine.ts`, `*.test.ts`, `engine.domain.test.ts`, `__fixtures__/` | Barrel export; per-function units by topic (`accounts.test.ts` has the registry, draw-context, RMD and routing tests); golden-master projection regression, invariants and dataset sanity |

### `packages/`

| Path | Role |
|------|------|
| `ui/` | `@corollary/ui` workspace package: the design-system tokens (`src/styles/tokens.css`, `components.css`) and presentational components (`KPI`, `StatRow`, `FieldRow`, `ToggleRow`, `Tooltip`, and `useFieldTip` for a field's tip) the app wraps with store-bound adapters. Built to `packages/ui/dist`; `src/` imports from there, and `packages/ui/dist` is gitignored. `npm install` builds it (the root `prepare` script) and so does every `npm run build`, which `app:build` runs. After editing `packages/ui/src` while developing, run `npm run build --workspace=@corollary/ui` |

### `src-tauri/`

| Path | Role |
|------|------|
| `tauri.conf.json` | App identifier, window config, and both the macOS (`bundle.macOS`) and Windows (`bundle.windows`) bundle config in one file. Windows builds pass `--bundles nsis` |
| `src/lib.rs` | Tauri entry point (registers the fs, dialog, and opener plugins; opener sends the release page, Guided ACA setup's and Guided Social Security setup's source links and the dormant Annual Update Wizard's "official sources" links to the system browser) |
| `src/main.rs` | Thin binary entry point that calls `lib.rs`'s `run()` |
| `rustfmt.toml` | Pins 2-space indentation for `cargo fmt` |
| `capabilities/` | fs/dialog permissions scoped to the app-data folder, plus `core:webview:allow-print` for the Plan summary report's print button |
