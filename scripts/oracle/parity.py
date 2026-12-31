"""Dump PolicyEngine-US's federal figures per year, keyed by Corollary's names, as JSON on stdout.

Each figure carries its source for that year: "entry" (the year has its own value in the package's
parameter file), "projected" (the package uprates an earlier year at load time), or "carried" (not
indexed: the last entry still applies). An entry can itself be a forecast (the SS wage base has
entries a decade out), so parity is judged only for years whose figures are published. Run through `npm run oracle:parity`, which diffs it against the shipped
defaults.
"""
import json
import os
import sys
from importlib.metadata import version

import policyengine_us
from policyengine_core.parameters import ParameterNode
from policyengine_us import CountryTaxBenefitSystem

STATUS = {"MFJ": "JOINT", "Single": "SINGLE", "HoH": "HEAD_OF_HOUSEHOLD"}

IRS = "gov.irs"
FIGURES = {}
for suffix, st in STATUS.items():
    FIGURES[f"taxBrackets{suffix}"] = [f"{IRS}.income.bracket.thresholds.{i}.{st}" for i in range(1, 7)]
    FIGURES[f"ltcgBrackets{suffix}"] = [f"{IRS}.capital_gains.thresholds.{i}.{st}" for i in (1, 2)]
    FIGURES[f"stdDeduction{suffix}"] = f"{IRS}.deductions.standard.amount.{st}"
FIGURES.update({
    "taxBracketRates": [f"{IRS}.income.bracket.rates.{i}" for i in range(1, 8)],
    "stdDeductionAgedAddlMFJ": f"{IRS}.deductions.standard.aged_or_blind.amount.JOINT",
    "stdDeductionAgedAddlSingle": f"{IRS}.deductions.standard.aged_or_blind.amount.SINGLE",
    "ssWageBase": f"{IRS}.payroll.social_security.cap",
    "irs401kLimit": f"{IRS}.gross_income.retirement_contributions.limit.401k",
    "irs401kCatchupLimit": f"{IRS}.gross_income.retirement_contributions.catch_up.limit.k401.1.amount",
    "irs401kSuperCatchupLimit": f"{IRS}.gross_income.retirement_contributions.catch_up.limit.k401.2.amount",
    "irsIraLimit": f"{IRS}.gross_income.retirement_contributions.limit.ira",
    "irsIraCatchupLimit": f"{IRS}.gross_income.retirement_contributions.catch_up.limit.ira",
    "irs415cLimit": f"{IRS}.gross_income.retirement_contributions.limit.annual_additions",
    "SENIOR_DEDUCTION": f"{IRS}.deductions.senior_deduction.amount",
    "NIIT_RATE": f"{IRS}.investment.net_investment_income_tax.rate",
    "NIIT_THRESHOLD_MFJ": f"{IRS}.investment.net_investment_income_tax.threshold.JOINT",
    "NIIT_THRESHOLD_SINGLE": f"{IRS}.investment.net_investment_income_tax.threshold.SINGLE",
})

RANK = {"entry": 0, "carried": 1, "projected": 2}


def node(root, path):
    n = root
    for part in path.split("."):
        if hasattr(n, "brackets"):
            n = n.brackets[int(part)]
        elif part in ("amount", "threshold") and hasattr(n, part):
            n = getattr(n, part)
        else:
            n = n.children[part]
    return n


def leaf(root, raw, path, year):
    p = node(root, path)
    entries = [v.instant_str for v in node(raw, path).values_list]
    if any(e.startswith(f"{year}-") for e in entries):
        src = "entry"
    elif (p.metadata or {}).get("uprating"):
        src = "projected"
    else:
        src = "carried"
    return (round(float(p(f"{year}-01-01")), 6), src)


def main(years):
    root = CountryTaxBenefitSystem().parameters
    raw = ParameterNode("", directory_path=os.path.join(os.path.dirname(policyengine_us.__file__), "parameters"))
    out = {"package": f"policyengine-us {version('policyengine-us')}", "years": {}}
    for y in years:
        row = {}
        for key, path in FIGURES.items():
            if isinstance(path, list):
                vals = [leaf(root, raw, p, y) for p in path]
                row[key] = {"value": [v for v, _ in vals], "source": max((s for _, s in vals), key=RANK.get)}
            else:
                v, s = leaf(root, raw, path, y)
                row[key] = {"value": v, "source": s}
        out["years"][str(y)] = row
    json.dump(out, sys.stdout, indent=1)


if __name__ == "__main__":
    main([int(a) for a in sys.argv[1:]] or [2026, 2027, 2028])
