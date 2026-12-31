# Corollary

A self-hosted financial planning app for single or dual-income households. Models retirement projections, tax-aware withdrawals, ACA subsidies, Social Security optimization, and sequence-of-returns risk — all in constant real dollars, with no cloud dependency. Runs as a double-clickable desktop app (Tauri) for macOS or Windows.

Not financial advice; projections are estimates. See [LICENSE](LICENSE) (MIT).

---

## Download & Install

**Grab the latest release** from the [Releases page](../../releases/latest) and download the installer for your platform — `.dmg` for Apple Silicon Macs, `.exe` for 64-bit Windows.

**Check the download first.** GitHub shows a SHA-256 digest next to each installer on the release page. Compare it with your file's before you open it:

- **macOS:** `shasum -a 256 ~/Downloads/Corollary_x.y.z_aarch64.dmg`
- **Windows (PowerShell):** `Get-FileHash $env:USERPROFILE\Downloads\Corollary_x.y.z_x64-setup.exe`

The installers aren't signed by a registered developer, so the first launch warns about an unidentified developer (macOS) or an unrecognized publisher (Windows). The digest is published on the same release page as the file, so a match shows your download wasn't corrupted or swapped in transit; it can't prove who built the file. Only click through that warning for a file you downloaded from this repository's Releases page whose SHA-256 matches.

### macOS

Requires an Apple Silicon Mac (M1 or later) with macOS 12 or later.

1. Double-click the downloaded **`Corollary_x.y.z_aarch64.dmg`** to mount it.
2. Drag **Corollary.app** onto the **Applications** shortcut in the window that opens.
3. Launch it from Applications (Finder, Spotlight `⌘Space` → "Corollary", or the Dock).
4. **First launch only** — macOS blocks apps from unidentified developers. Go to **System Settings → Privacy & Security**, scroll to the message about Corollary, and click **Open Anyway**, then confirm. Every launch after that is a normal double-click.

### Windows

1. Double-click the downloaded **`Corollary_x.y.z_x64-setup.exe`** to launch the installer.
2. **First launch of the installer only** — it's unsigned, so Windows SmartScreen will warn that it's from an unrecognized publisher. Click **More info**, then **Run anyway**.
3. Follow the installer — it installs for your user account only, no admin rights needed.
4. Launch Corollary from the Start Menu.

Requires Windows 10 (1803 or later) or Windows 11, 64-bit. Most machines already have the Microsoft Edge WebView2 runtime Corollary needs; if yours doesn't, the installer downloads it automatically on first run, which needs an internet connection.

All data stays on your machine — `~/Library/Application Support/com.corollary.app/` on macOS, `%APPDATA%\com.corollary.app\` on Windows — as plain JSON. Your plan is never sent anywhere; the app goes online only when you click **Check for updates**, which asks GitHub for the latest release. **Settings → Delete all my data…** removes everything it keeps. Prefer to build from source instead? See [Running the desktop app](docs/development.md#running-the-desktop-app).

---

## Screenshots

![Corollary Dashboard](docs/images/dashboard.png)

<p align="center"><em>Dashboard — overall progress, FIRE funding, and key milestones at a glance</em></p>

|  |  |
|--|--|
| ![Why this number](docs/images/dashboard-trace.png) | ![Withdrawal Sequencing](docs/images/tax-withdrawal.png) |
| <em>Why this number — click any figure to see its formula, inputs and legal sources</em> | <em>Withdrawal Sequencing — account draw order and the tax on each year's draw</em> |
| ![Sequence Risk](docs/images/sequence-risk.png) | ![Cash Flow](docs/images/cash-flow.png) |
| <em>Sequence Risk — how bad early returns affect the plan</em> | <em>Cash Flow — where this year's income goes: taxes, housing, spending and savings</em> |

---

## Your first ten minutes

1. **Launch the app.** On a true first launch the **Guided Setup** wizard opens by itself. Choose **Walk me through it** (5 short steps), **Just the inputs, please**, or **Load sample & go to dashboard** to see a funded example first.
2. **Fill in the basics** — who's in the plan, income, savings, your spending target and state, then Social Security and healthcare. You can skip those last two, but they count as $0 until you add them.
3. **Read the Dashboard.** Anything the app thinks is wrong or missing appears in its **Needs attention** box, with a button to fix it.
4. **Refine** from the wizard's **Your Plan** hub, or open the **Inputs** tab: add Social Security and healthcare costs first if you skipped them in setup, then anything else that applies.
5. **Save a scenario** (☰ Scenarios) before you start experimenting.

## Where to go next

| I want to… | Read |
|---|---|
| Set up my plan, or understand the Inputs tab | [Getting started](docs/guide/getting-started.md) |
| Understand a warning | [Warnings](docs/guide/warnings.md) |
| Keep my plan current (yearly tax figures, balances, life changes) | [Maintaining your inputs](docs/guide/maintenance.md) |
| Save scenarios, export/import, reset, or back up my data | [Settings, scenarios and data](docs/guide/settings-and-data.md) |
| See what every tab does, and the sources behind each figure | [Features](docs/features.md) |
| Know how the math works | [Calculation engine](docs/calculations.md) |
| Build from source or contribute | [Development](docs/development.md) |
| See the open-source software and data Corollary includes | [Third-party notices](THIRD_PARTY_NOTICES.md) |

Corollary is open source under the [MIT License](LICENSE). The software, fonts and data it builds on are credited in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md), which also ships inside the installers.
