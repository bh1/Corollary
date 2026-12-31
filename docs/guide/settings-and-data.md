# Settings, scenarios and data

Settings menu actions, saved scenarios, export/import, and where your data lives. ← Back to the [README](../../README.md).

## Settings ▾ menu actions

Open **Settings ▾** in the top bar. **Reset or delete…**, at the bottom, holds the two reset actions, **Delete backup copies…** and **Delete all my data…** (**‹ Back** returns to the main menu). A reset opens the **Inputs** tab first, so what you are resetting is in view.

### Returns (assumed or historical)

The **Returns** button in the top bar picks the return model behind every success rate and every "Can retire at" age.

- **Assumed** (the default) draws random yearly returns from your return, inflation and volatility inputs.
- **Historical** resamples real S&P 500 returns from 1872 to 2025 in 5-year blocks. It is all US stocks and one country's history, so read it as an upper bound.
- **Show both** turns each success rate into a range, assumed to historical. Clicking the range opens a panel with an Assumed and a Historical tab, so you can read how each figure is calculated.
- A banner with **Back to assumed** shows whenever the setting is not Assumed (not on Compare, which has its own per-plan toggle).
- It is an app preference stored on this computer, not part of your plan, scenarios or exports, so it never changes a saved number.
- The **Needs attention** alerts and the Plan summary PDF always use assumed returns, whatever this is set to.
- The button is muted on tabs where nothing changes with it, such as Cash Flow, unless the Tab inputs panel is open there with its results. It still works there.

### Check for updates
Settings → **Check for updates** makes one request to GitHub's releases API when you click it, and reports the result in a toast: you're on the latest version, the releases page couldn't be reached (offline, or GitHub unavailable), or a newer version is available with a **Download** link. The link always opens this project's own releases page in your browser (it is built into the app, never taken from GitHub's response); nothing is downloaded or installed automatically. The Dashboard's warning about old tax figures has the same button. There is no automatic or background check. This is the only network call anywhere in the app — everything else, including every calculation and warning, runs entirely offline.

### Report a problem
Settings → **Report a problem** opens this project's issues page in your browser, where you can describe what went wrong. The app sends nothing: include only the figures you are happy to post publicly.

### Reset a section…
Opens a picker that clears one group of inputs back to its application defaults. These groups are not the same as the Inputs tree's groups and sections, so each label says what it wipes:

- **[Name]'s profile, income, balances, contributions, Social Security & healthcare** — everything about one person: name, ages and timing, wages, RSUs and career breaks, every account balance, contributions (workplace, IRA, HSA, self-employed plans), IRA basis and Roth history, inherited IRAs and deferred comp, Early-withdrawal exceptions, Social Security, and healthcare costs. Person 2's entry shows only while a partner is on. The partner toggle itself is never reset here.
- **Plan-wide spending, assumptions, state tax, pensions, HSA coverage, IRS limits & advanced strategies** — spending and spending phases, return/inflation assumptions, state tax, pensions, HSA coverage type, the IRS and HSA limits, and the Advanced strategies (Roth conversions, spending rule and guardrails, bridge income, 72(t) SEPP, survivor planning).
- **Personal debt, insurance & one-time events** — each person's debt and life insurance, plus one-time expenses, windfalls and long-term-care events.
- **Housing purchase & rent** — the home you own or plan to buy, and current rent.
- **Auto loans** — both vehicle loans.

A window asks before anything is cleared, and its red button names the group. The message afterwards offers **Undo**, which brings the whole group back. Use this when you want to start over on one area without touching other inputs — for example, resetting **Housing purchase & rent** after deciding not to model a home purchase.

### Reset ALL inputs to defaults
Clears every field across all tabs back to its application default, and clears any "I have no Social Security benefit" switches. Your check-in history is kept unless you tick **Also delete check-in history**. Use this only when starting a completely fresh plan. It asks first (the red button reads **Reset all inputs**), keeps a copy of the plan in the app-data folder, and then offers **Undo**. Undo brings back the plan and those switches, not deleted check-ins; a copy of those is kept in the same folder.

## Undo and redo

⌘Z (Ctrl+Z on Windows) takes back the last change to the plan, from any tab, and ⇧⌘Z (Ctrl+Y, or Ctrl+Shift+Z) makes it again. A message says what changed. The same two buttons are under **Last change** on the Inputs tab, and both are in the search box.

- The last 20 changes are kept until you quit. They are never saved to disk.
- Several edits to one field in a row count as one change. So does anything a single button did: a section reset, a Plan Optimizer suggestion, a strategy you chose.
- Undoing a loaded scenario, a sample, an import or a full reset brings back the whole earlier plan, the scenario you were working from and your "no Social Security benefit" switches.
- A new change clears what could be redone.
- The [results line](../features.md#results-line) on Inputs compares your plan with how it was before the change Undo takes back next.
- While you are typing in a field, or a window such as Scenarios is open, the keys leave the plan alone.
- Saved scenarios and check-ins are not part of it: undo never brings back a deleted scenario or check-in.

## Scenarios and data management

### Saving scenarios

The top bar's **☰ Scenarios** button opens a wide management window. A bar under the title says which scenario you are **Working from** (the one you last loaded or saved), with an **edited since load** tag once your inputs have drifted from it, or "Your inputs aren't saved as a scenario yet" when you are on unsaved inputs. **Update "\<name\>"** writes your current inputs back into that scenario (it becomes the highlighted orange button once you have edited since load), and **+ Save as new…** opens a form at the top of the list: type a name, optionally add a short note, and click **Save** to capture a named snapshot of your current inputs. The window closes once a scenario is saved or loaded, and a message at the foot of the screen confirms it (with **Undo** after a load). Next to **edited since load**, **Compare with "\<name\>"** puts the scenario beside the plan as you have edited it. Scenarios are useful for:

- Comparing "retire at 55" vs. "retire at 62" without losing either set of inputs
- Modeling a career change or income drop to see the long-term impact
- Preserving a baseline before experimenting with advanced settings

**Which scenario is open.** The top bar names the scenario you are working from beside the page title, on every tab: **Scenario: \<name\>**, with **· edited** added once your plan differs from what is saved in it. Click it to open the Scenarios window. With no scenario loaded, nothing shows.

- When you reopen the app, the scenario is still open if your plan matches what is saved in it.
- If you changed the plan and didn't **Update** the scenario, your changes are still there but the plan opens with no scenario named. **+ Save as new…** keeps them; loading the scenario again brings back its saved version.

Saved scenarios are stored in `scenarios.json` in the app-data folder and survive app restarts.

A scenario saved under an earlier release still holds that year's tax figures. When you load or compare it, the legally sourced figures (limits, brackets, thresholds) are brought up to this release's values and an unedited state selection moves to the bundled state table, the same way your active plan was on launch (see [Yearly tax figures](maintenance.md#yearly-tax-figures)). `scenarios.json` itself is not rewritten, and these updates don't add to the Dashboard banner.

A scenario also keeps the year its account balances are from (exports do too), so loading an old one can bring up the [old-balances warning](maintenance.md#updating-balances). That year is not a difference between plans: Compare doesn't list it, and confirming balances doesn't mark a scenario as edited. **Update** saves it.

- The list is one line per scenario: name (with its note underneath, if it has one), the retire age, annual spend and % funded at retirement (before Social Security) it works out to, and the date it was last saved. A search box in the header filters by name or note once you have any saved.
- Every row except the one you are working from has a **Load** button (swap that scenario into your inputs). If your inputs hold changes that no scenario has, a copy of them is kept first, and a toast offers **Undo**. Loading the sample, importing a file or resetting ends "Loaded", so **Update** can't write a different plan into that scenario. The one you are working from is tagged **Loaded**; **Update** lives in the bar above, since only that scenario can be updated from your inputs.
- Hover a row (or tab to it) for **✎** (rename — edit the name and note in place, leaving its saved inputs intact), **⧉** (duplicate under a new name, then rename it) and the bin (delete).
- **Delete** has no confirmation step: the row disappears and a toast offers **Undo** for seven seconds. The file is only rewritten when that time runs out, you delete another scenario, you close the Scenarios window, or you quit the app, so closing either makes a delete final.
- Once you have one saved, the **⇌ Compare** button in the top bar opens a window like this one where you tick two or three plans: your saved scenarios and the **Current plan**. It starts with the scenario you are working from as plan A; **Compare** then opens the **[Compare Scenarios](../features.md#compare-scenarios)** view, which lines them up side by side, and **Change…** there reopens the window.
- The current plan is compared as it stands, edits included, and comparing doesn't save it. A saved scenario stays as it was saved until you update it.

### Export and import

- **Theme** (top bar, **Settings ▾** menu) — switch between **Dark** (default) and **Light**. Applies immediately and persists across launches. The window's title bar follows the theme too.
- **Export JSON** (top bar, **Settings ▾** menu) — downloads all current inputs as a JSON file. Use this to back up your plan or transfer it to another machine.
- **Export JSON with check-ins** (same menu, once you have check-ins) — the same file with your check-in history added. Plain **Export JSON** leaves the history out, so a plan you share doesn't carry your balances over time.
- **Import JSON** (same menu) — restores inputs from a previously exported file. This overwrites the current active inputs. An export from an earlier release picks up this release's tax figures as it is imported; the file itself is not changed. Your check-in history is kept; when the file carries check-ins, a tick box offers to replace your history with them.
- **Export CSV** (Projection tab) — downloads the full year-by-year projection table (every column, every year to life expectancy) as a spreadsheet-ready CSV. The last column, `deceased`, is blank until a partner's life expectancy and then names who has died (`p1` or `p2`), marking the survivor years. A text cell that would otherwise start like a formula (a label beginning with `=`, `+`, `-` or `@`, or a space or tab) gets a leading apostrophe, so a label from a shared plan can't run as a formula when you open the file; the spreadsheet shows the apostrophe literally. Numbers, including negative ones, are untouched. The file starts with a UTF-8 byte-order mark, which is what makes Excel on Windows read accented characters correctly (other spreadsheets ignore it). Cancelling the save dialog does nothing; a failed write shows a notice at the top of the window.
- **Delete backup copies…** (top bar, **Settings ▾ → Reset or delete…**) — after a confirmation, deletes the previous-session backups (`active.bak.json`, `scenarios.bak.json`), the `active.<timestamp>.json` / `scenarios.<timestamp>.json` copies taken before an upgrade or before unusable values were adjusted, the `*.corrupt-*` files that were set aside, the copies made whenever the whole plan was replaced (import, sample, scenario load, reset), the copies of deleted or replaced check-ins, and `legacy-scenarios.db.bak`. Your current plan, scenarios and check-ins are never touched. Use it after deleting something sensitive. Those copies are the only way back once Undo is gone, so the confirmation says so. It refuses, and deletes nothing, if your saved plan or scenarios weren't read cleanly this launch, because those copies are what recovery would use. The next save takes a fresh backup of what is in your plan now.
- **Delete all my data…** (same menu) — after a confirmation, deletes your plan, scenarios, check-ins, every backup copy and the app's own settings from this computer, including the webview's stored copy of your plan. Corollary then opens as if new. This cannot be undone, and the dialog offers an export first.
  - Files you exported and your operating system's own backups are not affected. If a file can't be deleted, a message names it and the app keeps running.
  - The webview's storage folders themselves stay: `~/Library/WebKit/com.corollary.app` and `~/Library/Caches/com.corollary.app` on macOS, `%LOCALAPPDATA%\com.corollary.app\EBWebView` on Windows. To be rid of any trace, quit the app and delete those folders as well.
- **Plan summary (PDF)** (top bar, **Settings ▾** menu) — opens a preview of a US Letter plan summary: headline numbers, a strip of key assumptions and "Needs attention" warnings, the portfolio-vs-target and Monte Carlo charts, the targets and retirement-income breakdown, spending and income by retirement phase, a year-by-year projection (every 5 years until retirement, then every year) and every input you've set, grouped as on the Inputs tab. **Print / Save as PDF** hands it to the system print dialog (choose "Save as PDF" there); the file is proposed under the plan's name (or your names) and the date, so check the file name before you share it. It is built from your current plan each time you open it, so it always matches the app; Advanced sections you haven't touched are left out.

## Data persistence and backup

**Desktop app** — everything lives as plain JSON in `~/Library/Application Support/com.corollary.app/` on macOS, or `%APPDATA%\com.corollary.app\` on Windows:

| File | Contents |
|------|----------|
| `active.json` | The current inputs (auto-saved, debounced, on every field change) |
| `scenarios.json` | All saved scenarios with names, timestamps, an optional note, and the id counter. Files written by earlier versions (a bare array, or records with no note/created-date) are read and upgraded automatically |
| `history.json` | Your check-ins and the baseline they're measured against (Net Worth tab). Kept apart from the plan, so scenarios, imports and plain exports don't carry it; backed up like the others (`history.bak.json`) |

**Safety nets.** Writes go to a temporary file and are renamed into place, so a crash mid-save can't leave a half-written file (this protects against crashes, not sudden power loss — that is what the backups below are for).

- At the first save of each session, the file as it was read at launch is copied to `active.bak.json` / `scenarios.bak.json` — only if it read cleanly, so a damaged file never replaces your last good copy.
- If a file can't be parsed, the app keeps the unreadable bytes as `<file>.corrupt-<timestamp>.json` before anything is written, restores from the matching `.bak.json` (or, for the plan, from the app's own launch copy) when it can, and shows a banner saying what happened.
- If your saved plan holds values the app can't use (a life expectancy of a billion, a negative balance or salary, a list entry that isn't an entry, a damaged state-tax selection), they are reset or pulled into range as the plan loads. Before the adjusted plan can be saved over the file, a copy of the file as it was is written as `active.<timestamp>.json`, and a banner names the fields that changed. If that copy can't be written, the file is left untouched, the plan isn't loaded and the banner says so. A saved scenario with unusable values is adjusted the same way when you load it (one banner per scenario per session) and stays as saved until you update it.
- If a file can't be *read* at all (permissions, a lock), the app does not overwrite it: a banner says changes aren't being saved until you restart.
- A failed save also shows a banner.
- When the window is hidden, minimised or closing, an edit still waiting out its half-second delay is written to the file immediately.
- Edits made in the last half-second before quitting (including Cmd+Q or a crash) are recovered from the app's local copy on the next launch; this narrows that window rather than guaranteeing it, since the webview also flushes its local copy asynchronously.
- Timestamped backups are pruned automatically: the newest 5 `.corrupt-*` files per file and the newest 3 `active.<timestamp>.json` / `scenarios.<timestamp>.json` copies (taken before an upgrade reshapes a file, or before unusable values in `active.json` are adjusted) are kept.
- Pruning only ever touches those timestamped names. The backups with fixed names (`*.bak.json`, `legacy-scenarios.db.bak`) and anything you add yourself are never deleted by it; only **Settings ▾ → Reset or delete… → Delete backup copies…** (above) removes the fixed-name backups, and it also removes only the exact names listed there.
- When a scenario's delete is final, it is also removed from `scenarios.bak.json` in the same step, so a scenario you deleted doesn't live on in the backup. If that backup can't be read or rewritten, a banner says the deleted scenario may still be in it.
- The webview that shows the app keeps its own stored copy of your current plan (and a few cached results) outside the app-data folder, and your operating system's backups (Time Machine, File History) keep their own history. **Delete all my data…** clears the webview's copy; your operating system's backups are not reachable from the app.

**Your data is stored unencrypted**, in that folder, in its backup and timestamped copies, and in the webview's own stored copy of your plan. Anyone who can read your user account's files can read it; use your operating system's disk encryption if that matters to you, and use **Delete all my data…** to remove everything Corollary keeps.

**To back up, copy that folder.** The files are human-readable JSON — you can inspect or hand-edit them with any text editor (with the app closed).

**Export / Import** — under the **Settings ▾** menu in the top bar, save/restore all inputs as a JSON file.

- Use this to back up a plan or move it between machines.
- **Export** says "Exported ✓" only when the file was actually written (cancelling the save dialog says nothing; a failed write shows an error). Messages like this appear briefly at the bottom centre of the window.
- **Import** checks the file first (the confirmation lists the fields it will ignore and the values it will adjust, and says when a newer version of Corollary wrote the file): it must be a JSON object with at least one field Corollary recognizes, exports from older versions are upgraded (balances and spending phases carry over), numeric text like `"85000"` is converted, negative money amounts are held at $0, and unknown or wrong-typed fields are ignored and named in the confirmation toast.
- Files over 5 MB, or nested far deeper than any real plan, are refused. A real plan is a few tens of KB; even one with every list full is under 1 MB.
- Values no real plan holds are pulled in rather than trusted: an age, life expectancy or retirement age above 120 becomes 120, a mortgage term above 50 years becomes 50, a birth year outside 1900 to this year (or more than 120 years back) is ignored and left blank rather than guessed at, text amounts are read only as plain decimal numbers (`85000`, not `0x7f` or `1e3`), a name or label longer than 200 characters is shortened, and each list (spending phases, windfalls, pensions and the rest) keeps its first 200 entries. A list entry that isn't an object is removed, and a number in an entry that isn't a number becomes 0. A state selection that is incomplete or names an unknown state is treated as no state picked.
- On disk, a saved plan over 5 MB or a scenarios file over 20 MB is left untouched and reported as unreadable, and a scenario record that is damaged is set aside (the original file is kept as `scenarios.corrupt-<timestamp>.json`) instead of breaking the scenario list.
- A confirmation asks before the current plan is replaced, and a copy of the plan being replaced is saved first as `active.pre-import-<timestamp>.json` (the newest 10 are kept; if the copy can't be written, the import is cancelled and nothing changes). Loading the sample or a scenario and resetting all inputs work the same way. No copy is made of a blank plan, or of one that matches the scenario it came from.

**Reset** — use **Settings ▾ → Reset or delete…** in the top bar. Deleting the JSON files by hand does not reset the app, because it restores your plan from the webview's own copy.

**Uninstalling on Windows.** The Windows uninstaller (Settings → Apps) shows a **"delete application data"** checkbox — leave it **unchecked** to keep your saved plans; it's unchecked by default. Checking it removes both your data folder (`%APPDATA%\com.corollary.app\`) and the app's install folder. Back up first if you're unsure. (macOS has no equivalent — moving `Corollary.app` to the Trash never touches `~/Library/Application Support/`.)
