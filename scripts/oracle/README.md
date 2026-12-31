# Tax and benefits oracle

A dev-time check of Corollary's tax and benefit functions against an independent model,
[PolicyEngine-US](https://github.com/PolicyEngine/policyengine-us). Nothing here is imported from `src/` or shipped in the app.

**Licence.** PolicyEngine-US is AGPL-3.0. These scripts call it from a local virtual environment; it is never vendored, copied or
bundled. Only the expected values it generates are committed (as test fixtures).

## Setup

Needs Python 3.11–3.14 (3.13 tested). The version is pinned in `requirements.txt`.

```bash
python3.13 -m venv scripts/oracle/.venv
scripts/oracle/.venv/bin/pip install -r scripts/oracle/requirements.txt
```

The venv is gitignored. Loading the package takes about 10 seconds.

## Cases and expected values

```bash
npm run oracle:cases   # seeded households → scripts/oracle/out/cases.json (gitignored)
npm run oracle:run     # PolicyEngine-US → src/calc/statute/__fixtures__/oracle-policyengine-<year>.json
```

`generate_cases.ts` (options: `--years 2026,2027 --seed <n> --random <n> --out <file>`) writes households on and around every
federal edge for each oracle year and filing status: the ordinary brackets, the zero-taxable floor, the LTCG breakpoints, NIIT,
the SS provisional-income thresholds and the senior-deduction phase-out start and end, each at edge − $1, edge and edge + $1,
for under-65, 65+ and (joint) mixed-age households, plus random households. State cases (CA, NY, PA, IL, NC; MFJ and single)
are generated only for the state table's year (`STATE_TAX_TABLE_YEAR`): bracket edges on wages, NY's $20,000 exclusion cap at
ages 59 and 60, and random retired households. GA and CO are left out (not fully modelled).

Edges are placed with Corollary's own composition, `src/calc/statute/__fixtures__/oracleHousehold.ts` (`corollaryTaxes`), which
mirrors the year-end settlement (`step7bSettleYear`) in `projection.ts` for year 0 of a plan (every unindexed factor 1, the year's shipped figures).
The test uses the same function, so a case sits exactly on an edge as Corollary sees it.

`run_oracle.py` puts every case of a year into one `Simulation` (about 20 seconds for 2,100 cases) with Corollary's
simplifications: standard deduction forced, no dependents, taxes before credits (`income_tax_before_credits`,
`state_income_tax_before_refundable_credits`; `state_income_tax`, `alternative_minimum_tax` and `ny_supplemental_tax`
are kept for reference). A pension goes in as `taxable_private_pension_income`: the oracle sums public and private into
`taxable_pension_income`, and New York's exclusion reads only the private part. Retirement income is split evenly
between spouses so a per-person state exclusion sees what Corollary's household cap does. It stops if the oracle files a
case under a different status than the case asks for.

## Test and report

```bash
npx vitest run src/calc/statute/tax.oracle.test.ts
npm run oracle:report             # clusters mismatches; --show <n> examples per cluster (3)
```

The test compares `corollaryTaxes` with each fixture case on AGI, taxable SS, taxable income, the senior deduction, regular
federal income tax, NIIT and state tax, with a tolerance of $1 federal and $2 state. Every mismatch must match an entry in
`KNOWN_DIFFERENCES` (`src/calc/statute/__fixtures__/oracleCompare.ts`): a predicate, a reason and a link. An entry's kind is
`modelling` (a documented simplification), `oracle` (the oracle is wrong or models something Corollary deliberately does not),
`bug` (confirmed, not yet fixed) or `untriaged` (found by a run, not yet read against the statute; the test fails while one
remains, so it only parks a cluster on a branch). An entry that no longer explains any mismatch fails the test, so a fix
must remove its entry.

Triage: a Corollary bug gets fixed with a statute test pinned to the primary source; an oracle bug or modelling difference
becomes a `KNOWN_DIFFERENCES` entry; a missing feature is noted as future work. Never fix toward the oracle without reading the
statute.

## Benefits oracle

```bash
npm run oracle:benefit-cases   # seeded households → scripts/oracle/out/benefit-cases.json (gitignored)
npm run oracle:benefit-run     # PolicyEngine-US → src/calc/statute/__fixtures__/benefits-policyengine-<year>.json
npx vitest run src/calc/statute/benefits.oracle.test.ts
npm run oracle:report          # covers the benefit fixtures too
```

Two retiree drivers, about 585 cases per oracle year:

- **Taxable Social Security** (IRC §86, `kind: 'ss'`; MFJ, single, HoH). For five benefit levels per status, other income
  is placed so provisional income (other income + gains + half the benefit) sits at edge − $1, edge and edge + $1 of the
  base and second thresholds, the point where 85% of the benefit becomes the limit, and (for small benefits) the point
  where 50% does; plus the middle of each tier and random households. On a joint return part of the benefit can sit
  with spouse 2 (`ssP2Share`). Compared: `tax_unit_taxable_social_security` and AGI against
  `calcTaxableSocialSecurity`, composed as projection.ts composes it.
- **ACA premium tax credit** (IRC §36B, `kind: 'aca'`; household of 1 single or 2 joint, ages 30–64, half of them 62–64
  and mostly claiming SS). Incomes at every 5% of the prior-year guideline from 95% to 460%, the band edges and the 400%
  cliff at ± $1, the Medicaid line in an expansion state (PA; everything else in TX, which did not expand), and random
  incomes. Edges use the year's shipped guideline (`calcFPL`).

**Why the benchmark is supplied.** PolicyEngine prices the second-lowest-cost silver plan from its own rating-area
tables; Corollary takes the benchmark from the user. Comparing final credits on PolicyEngine's premiums would test the
premium tables, not the credit. `run_benefit_oracle.py` instead sets `slcsp` per month to the case's benchmark (which
`aca_ptc_slcsp` reads through when every enrollee is in the tax family), so what is compared stays independent:
household income (`aca_magi`: AGI plus the nontaxable benefit), the prior-year guideline (`aca_fpg`), the applicable
percentage (`aca_required_contribution_percentage`), eligibility including Medicaid (`is_medicaid_eligible`), and the
credit (`aca_ptc`). `takes_up_aca_if_eligible` is set so a non-filer below the filing threshold still claims.

The test (`src/calc/statute/benefits.oracle.test.ts`) compares `corollaryBenefits`
(`src/calc/statute/__fixtures__/benefitHousehold.ts`) with tolerances of $1 on dollar figures, 0.005 points on the
applicable percentage (compared only where both models allow a credit) and none on Medicaid. Every mismatch must match
`BENEFIT_KNOWN_DIFFERENCES` (`src/calc/statute/__fixtures__/benefitCompare.ts`), which adds the kind `suspect`: read
against the statute or IRS instructions, Corollary looks wrong, and the entry waits for a decision (fix with a statute
test, or document as a simplification).

### Result (policyengine-us 2.238.19, 2026-12-23)

| Area | Cases | Mismatches | Explained by |
|---|---|---|---|
| Taxable SS + AGI (every case) | 1,170 (582 SS-focused) | 0 | none needed |
| ACA, 2026 | 294 | 102 field gaps on 52 cases (credit within $1 on 244) | `aca-fpl-truncation`, `medicaid-current-year-guideline` |
| ACA, 2027 | 294 | 83 field gaps on 44 cases (credit within $1 on 255) | same |

- `aca-fpl-truncation` (suspect): Form 8962 line 5 drops the decimals of income as a percentage of the guideline before
  the applicable percentage is read. Corollary interpolates on the exact ratio, so its percentage runs up to 0.06 points
  high and the credit up to about $22 a year low between whole points (largest just under 150%, 200%, 250% and 300%).
- `medicaid-current-year-guideline` (suspect): the Medicaid expansion line (138%) is measured against the coverage
  year's own guideline; Corollary measures it against the prior-year guideline the credit uses. A single filer in 2026
  between $21,597 and about $22,032 is on Medicaid ($0 premium) by the rule but gets a credit and pays about $745 a year in
  Corollary. The oracle's 2027 guideline is its own projection until HHS publishes in January.

The 400% cliff (eligible at exactly 400%, not $1 above), the 100% floor, the full benefit in ACA income and the
applicable-percentage table and interpolation all agree.

## Parameter parity

```bash
npm run oracle:parity            # 2026 2027 2028
npm run oracle:parity -- 2027    # one year
```

`parity.py` dumps the package's federal figures per year under Corollary's names; `parity.ts` diffs them against
`DEFAULTS_BY_YEAR` and the unindexed constants in `financial.ts`. Each figure's source is:

- **entry**: the year has its own value in the package's parameter file. An entry can still be a forecast: the SS wage base has
  entries a decade out.
- **projected**: the package uprates an earlier year when it loads. A difference here is not a finding.
- **carried**: not indexed; the last entry still applies.

Oracle cases are generated only for years where every rate-schedule figure (ordinary and LTCG brackets, standard deductions,
rates, senior deduction, NIIT) matches from a published entry. A year the package projected would mismatch every edge case by
tens of dollars. The script exits 1 on any mismatch against an entry, which makes it an independent check on the annual roll.

### Result (policyengine-us 2.238.19, checked 2026-12-19)

Parity holds for **2026 and 2027**, so those are the oracle years. 2028 is projected by the package. All 2026 figures match.
2027:

| Figure | Oracle | Source | Corollary | Result |
|---|---|---|---|---|
| taxBracketsMFJ | 25600, 104050, 218250, 416650, 529100, 793650 | entry | 25600, 104050, 218250, 416650, 529100, 793650 | match |
| ltcgBracketsMFJ | 102100, 633600 | entry | 102100, 633600 | match |
| stdDeductionMFJ | 33200 | entry | 33200 | match |
| taxBracketsSingle | 12800, 52025, 109125, 208325, 264550, 661375 | entry | 12800, 52025, 109125, 208325, 264550, 661375 | match |
| ltcgBracketsSingle | 51050, 563200 | entry | 51050, 563200 | match |
| stdDeductionSingle | 16600 | entry | 16600 | match |
| taxBracketsHoH | 18250, 69650, 109100, 208300, 264550, 661350 | entry | 18250, 69650, 109100, 208300, 264550, 661350 | match |
| ltcgBracketsHoH | 68350, 598400 | entry | 68350, 598400 | match |
| stdDeductionHoH | 24925 | entry | 24925 | match |
| taxBracketRates | 0.1, 0.12, 0.22, 0.24, 0.32, 0.35, 0.37 | carried | 0.1, 0.12, 0.22, 0.24, 0.32, 0.35, 0.37 | match |
| stdDeductionAgedAddlMFJ | 1700 | entry | 1700 | match |
| stdDeductionAgedAddlSingle | 2100 | entry | 2100 | match |
| ssWageBase | 192300 | entry | 192300 | match |
| irs401kLimit | 25000 | projected | 25500 | differs (oracle projected) |
| irs401kCatchupLimit | 8000 | projected | 8500 | differs (oracle projected) |
| irs401kSuperCatchupLimit | 11500 | projected | 11750 | differs (oracle projected) |
| irsIraLimit | 7500 | projected | 7500 | match |
| irsIraCatchupLimit | 1100 | projected | 1100 | match |
| irs415cLimit | 74000 | projected | 75000 | differs (oracle projected) |
| SENIOR_DEDUCTION | 6000 | carried | 6000 | match |
| NIIT_RATE | 0.038 | carried | 0.038 | match |
| NIIT_THRESHOLD_MFJ | 250000 | carried | 250000 | match |
| NIIT_THRESHOLD_SINGLE | 200000 | carried | 200000 | match |

Rate-schedule parity: **holds**

The package has no 2027 entry yet for the 401(k), catch-up or §415(c) limits; Corollary's 2027 values come from the annual roll.
