import type { CalcInputs } from '../../types/index.js'
import { hasHome, homeParts, homeSaleAge, homeStartAge, mortgageBalance } from '../debt.js'
import { retirementRow } from '../fire.js'
import { calcProjection } from '../projection.js'
import type { TraceNode } from './types.js'

const sum = (v: number[]): number => v.reduce((a, b) => a + b, 0)

const loanKeys = (I: CalcInputs): (keyof CalcInputs)[] => I.homeOwnedNow
  ? ['homeOwnedNow', 'homeBalanceOwed', 'homeMonthlyPI', 'homeYearsLeft', 'homeExtraMonthlyPayment']
  : ['homeOwnedNow', 'homePurchasePrice', 'homeDownPct', 'homeMortgageRate', 'homeMortgageTerm', 'homeExtraMonthlyPayment']

/** What appreciation and property tax run on: today's value for a home owned now, else the purchase price. */
const priceNode = (I: CalcInputs, id: string): TraceNode => ({
  id, label: I.homeOwnedNow ? 'Home value today' : 'Purchase price', value: homeParts(I).price, format: 'dollar',
  source: { kind: 'input', key: I.homeOwnedNow ? 'homeValueToday' : 'homePurchasePrice' },
})

const principalNode = (I: CalcInputs, id: string): TraceNode => ({
  id, label: I.homeOwnedNow ? 'Balance owed today' : 'Amount borrowed', value: homeParts(I).principal, format: 'dollar',
  source: I.homeOwnedNow
    ? { kind: 'input', key: 'homeBalanceOwed' }
    : { kind: 'derived', from: ['homePurchasePrice', 'homeDownPct'], note: 'Purchase price less the down payment' },
})

/** The monthly payment formula, rounded to the whole dollar as the tab shows it. */
function paymentNode(I: CalcInputs): TraceNode {
  const h = homeParts(I)
  const downBlank = !Number.isFinite(I.homeDownPct)
  const termBlank = !(I.homeMortgageTerm > 0)
  const r = (rate: number): number => rate / 12
  if (I.homeOwnedNow) {
    const entered = !h.principal || Math.round(I.homeMonthlyPI || 0) === h.baseMonthly
    return {
      id: 'base', label: 'Monthly principal and interest', value: h.baseMonthly, format: 'dollar', dependsOn: loanKeys(I),
      source: h.principal > 0 && entered
        ? { kind: 'input', key: 'homeMonthlyPI' }
        : { kind: 'derived', from: loanKeys(I), note: h.principal > 0 ? 'The balance owed in equal monthly shares, with no interest' : 'Nothing is owed on the home' },
    }
  }
  return {
    id: 'base', label: 'Monthly principal and interest', value: h.baseMonthly, format: 'dollar',
    formula: h.rate
      ? '{0} × ({1} ÷ 12) × (1 + {1} ÷ 12) ^ ({2} × 12) ÷ ((1 + {1} ÷ 12) ^ ({2} × 12) − 1)'
      : '{0} ÷ ({2} × 12)',
    compute: ([principal, rate, years]) => {
      if (!principal || !years) return 0
      if (!rate) return Math.round(principal / (years * 12))
      const m = Math.pow(1 + r(rate), years * 12)
      const raw = principal * (r(rate) * m) / (m - 1)
      return Math.round(raw)
    },
    tolerance: 0.01,
    note: !h.rate ? 'At 0% interest the amount borrowed is repaid in equal monthly shares' : 'The standard loan payment formula',
    children: [
      {
        id: 'principal', label: 'Amount borrowed', value: h.principal, format: 'dollar',
        formula: '{0} × (1 − {1})', compute: ([price, down]) => price * (1 - down), tolerance: 0.51,
        note: 'The down payment is rounded to the whole dollar',
        children: [
          priceNode(I, 'price'),
          {
            id: 'downPct', label: 'Down payment', value: h.downPct, format: 'pct',
            source: downBlank ? { kind: 'fallback', key: 'homeDownPct', fallback: 'DEFAULT_HOME_DOWN_PCT' } : { kind: 'input', key: 'homeDownPct' },
            note: downBlank ? 'Blank, so the app default is used' : undefined,
          },
        ],
      },
      { id: 'rate', label: 'Mortgage rate', value: h.rate || 0, format: 'pct', source: { kind: 'input', key: 'homeMortgageRate' } },
      {
        id: 'term', label: 'Mortgage term (years)', value: h.termYrs, format: 'years',
        source: termBlank ? { kind: 'fallback', key: 'homeMortgageTerm', fallback: 'DEFAULT_HOME_MORTGAGE_TERM' } : { kind: 'input', key: 'homeMortgageTerm' },
        note: termBlank ? 'Blank, so the app default is used' : undefined,
      },
    ],
  }
}

/** The monthly payment, plus any extra principal. */
export function homeMonthlyPINode(I: CalcInputs): TraceNode {
  const h = homeParts(I)
  const base = paymentNode(I)
  if (h.extra <= 0) return { ...base, id: 'pi', label: 'Monthly P&I', dependsOn: loanKeys(I) }
  return {
    id: 'pi', label: 'Monthly P&I with the extra payment', value: h.totalMonthly, format: 'dollar',
    formula: '{0} + {1}', compute: sum, tolerance: 0.01,
    children: [base, { id: 'extra', label: 'Extra principal each month', value: h.extra, format: 'dollar', source: { kind: 'input', key: 'homeExtraMonthlyPayment' } }],
  }
}

function propertyTaxNode(I: CalcInputs): TraceNode {
  const h = homeParts(I)
  const taxBlank = !Number.isFinite(I.homePropertyTaxPct)
  return {
    id: 'tax', label: 'Property tax', value: h.annualPropTax, format: 'dollar',
    formula: '{0} × {1}', compute: ([price, pct]) => price * pct, tolerance: 0.51,
    children: [
      priceNode(I, 'taxPrice'),
      {
        id: 'taxPct', label: 'Property tax rate', value: h.propTaxPct, format: 'pct',
        source: taxBlank ? { kind: 'fallback', key: 'homePropertyTaxPct', fallback: 'DEFAULT_HOME_PROPERTY_TAX_PCT' } : { kind: 'input', key: 'homePropertyTaxPct' },
        note: taxBlank ? 'Blank, so the app default is used' : undefined,
      },
    ],
  }
}

function pmiNode(I: CalcInputs): TraceNode {
  const h = homeParts(I)
  if (I.homeOwnedNow) {
    return {
      id: 'pmi', label: 'Monthly PMI', value: h.pmiMonthly, format: 'dollar', source: { kind: 'input', key: 'homePmiMonthly' },
      note: `Owed for ${h.pmiPayments} more payments, until the loan is down to 80% of ${I.homePurchasePrice > 0 ? 'the price paid' : 'today’s value'}`,
      dependsOn: [...loanKeys(I), 'homePurchasePrice', 'homeValueToday'],
    }
  }
  return {
    id: 'pmi', label: 'Monthly PMI', value: h.pmiMonthly, format: 'dollar',
    formula: '{0} × {1} ÷ 12', compute: ([principal, pct]) => principal * pct / 12, tolerance: 0.51,
    note: `Owed for ${h.pmiPayments} payments, until the loan is down to 80% of the purchase price`,
    dependsOn: [...loanKeys(I), 'homePurchaseP1Age', 'p1BirthYear'],
    children: [
      principalNode(I, 'pmiPrincipal'),
      { id: 'pmiPct', label: 'PMI rate', value: I.homePmiPct, format: 'pct', source: { kind: 'input', key: 'homePmiPct' } },
    ],
  }
}

function insuranceNode(I: CalcInputs, id: string): TraceNode {
  const h = homeParts(I)
  return {
    id, label: 'Home insurance per year', value: h.annualInsurance, format: 'dollar',
    source: h.annualInsurance === (I.homeInsurance || 0)
      ? { kind: 'input', key: 'homeInsurance' }
      : { kind: 'derived', from: ['homeInsurance', 'homeInsuranceMaint'], note: 'Held between $0 and the insurance and upkeep total' },
  }
}

/** The payment a lender collects: principal, interest and any extra, plus escrowed property tax and insurance, and PMI while it lasts. */
export function homeMonthlyPaymentNode(I: CalcInputs): TraceNode {
  const pmi = homeParts(I).pmiMonthly > 0
  return {
    id: 'payment', label: 'Monthly mortgage payment', value: homeParts(I).monthlyPayment, format: 'dollar',
    formula: pmi ? '{0} + ({1} + {2}) ÷ 12 + {3}' : '{0} + ({1} + {2}) ÷ 12',
    compute: ([pi, tax, ins, p]) => pi + (tax + ins) / 12 + (p || 0), tolerance: 0.01,
    dependsOn: ['homeOwnedNow', I.homeOwnedNow ? 'homePmiMonthly' : 'homePmiPct'],
    children: [homeMonthlyPINode(I), propertyTaxNode(I), insuranceNode(I, 'insurance'), ...(pmi ? [pmiNode(I)] : [])],
  }
}

/** The mortgage payment plus maintenance, which is paid outside the mortgage. */
export function homeMonthlyHoldNode(I: CalcInputs): TraceNode {
  const h = homeParts(I)
  return {
    id: 'hold', label: 'Monthly cost to hold', value: h.monthlyHold, format: 'dollar',
    formula: '{0} + {1} ÷ 12', compute: ([payment, maint]) => payment + maint / 12, tolerance: 0.01,
    children: [
      homeMonthlyPaymentNode(I),
      {
        id: 'maintenance', label: 'Maintenance per year', value: h.annualMaintenance, format: 'dollar',
        formula: '{0} − {1}', compute: ([total, ins]) => total - ins, tolerance: 0.01,
        children: [
          { id: 'insMaint', label: 'Insurance and upkeep', value: h.insMaint, format: 'dollar', source: { kind: 'input', key: 'homeInsuranceMaint' } },
          insuranceNode(I, 'lessInsurance'),
        ],
      },
    ],
  }
}

/** Payments, property tax and insurance and upkeep over a year. */
export function homeAnnualCarryNode(I: CalcInputs): TraceNode {
  const h = homeParts(I)
  return {
    id: 'carry', label: 'Annual carry cost', value: h.annualCarry, format: 'dollar',
    formula: h.pmiMonthly > 0 ? '{0} × 12 + {1} + {2} + {3} × 12' : '{0} × 12 + {1} + {2}',
    compute: ([pi, tax, ins, p]) => pi * 12 + tax + ins + (p || 0) * 12, tolerance: 0.01,
    dependsOn: ['homeOwnedNow', I.homeOwnedNow ? 'homePmiMonthly' : 'homePmiPct'],
    children: [
      homeMonthlyPINode(I),
      propertyTaxNode(I),
      { id: 'ins', label: 'Insurance and upkeep', value: h.insMaint, format: 'dollar', source: { kind: 'input', key: 'homeInsuranceMaint' } },
      ...(h.pmiMonthly > 0 ? [pmiNode(I)] : []),
    ],
  }
}

/** Interest over the loan's life: the payments less the amount borrowed, or a month-by-month run when extra principal shortens it. */
export function homeTotalInterestNode(I: CalcInputs): TraceNode {
  const h = homeParts(I)
  const interest = h.extra > 0 ? h.accelInterest : h.stdInterest
  const label = I.homeOwnedNow ? 'Interest left to pay' : 'Total interest paid'
  if (I.homeOwnedNow && !h.principal) {
    return { id: 'interest', label, value: 0, format: 'dollar', source: { kind: 'derived', from: loanKeys(I), note: 'Nothing is owed on the home' } }
  }
  if (h.extra > 0) {
    return {
      id: 'interest', label, value: interest, format: 'dollar',
      source: { kind: 'derived', from: loanKeys(I), note: 'Each month\'s interest on what is still owed, with the extra payment taken off the balance, until the loan is paid off' },
    }
  }
  return {
    id: 'interest', label, value: interest, format: 'dollar',
    formula: '{0} × {1} × 12 − {2}', compute: ([pmt, years, principal]) => (pmt && years && principal ? pmt * years * 12 - principal : 0), tolerance: 0.51,
    note: I.homeOwnedNow ? 'Every payment still to come, less the balance owed' : 'Every payment over the term, less the amount borrowed',
    dependsOn: loanKeys(I),
    children: [
      { id: 'pmt', label: 'Monthly principal and interest', value: h.rawPayment, format: 'dollar', source: { kind: 'derived', from: loanKeys(I), note: I.homeOwnedNow ? 'The payment as entered, before rounding to the dollar' : 'The monthly payment from the loan formula, before rounding to the dollar' } },
      I.homeOwnedNow
        ? { id: 'years', label: 'Years left', value: h.termYrs, format: 'years', source: { kind: 'derived', from: loanKeys(I), note: 'The years left you entered, or how long the payment takes to clear the balance when the two do not fit' } }
        : { id: 'years', label: 'Mortgage term (years)', value: h.termYrs, format: 'years', source: I.homeMortgageTerm > 0 ? { kind: 'input', key: 'homeMortgageTerm' } : { kind: 'fallback', key: 'homeMortgageTerm', fallback: 'DEFAULT_HOME_MORTGAGE_TERM' } },
      principalNode(I, 'principal'),
    ],
  }
}

/** What the home is worth at the retirement year less what is still owed, with the house kept (a sale is shown by the same figure before it happens). */
export function homeEquityAtRetireNode(I: CalcInputs): TraceNode {
  const kept: CalcInputs = I.homeKeepAtRetire ? I : { ...I, homeKeepAtRetire: 1 }
  const row = retirementRow(calcProjection(kept), I.p1RetireAge)
  const h = homeParts(I)
  const enabled = hasHome(I)
  const purchaseAge = homeStartAge(I)
  const yrs = row.p1age - purchaseAge
  const keys: (keyof CalcInputs)[] = [...loanKeys(I), 'homeEnabled', 'homeAppreciation', ...(I.homeOwnedNow ? ['homeValueToday' as const] : ['homePurchaseP1Age' as const]), 'p1RetireAge', 'p1BirthYear', 'homeKeepAtRetire']
  const notYetPaid = !I.homeOwnedNow && yrs === 0 && row.p1age === (I.p1Age || 0)
  if (!enabled || yrs < 0 || notYetPaid) {
    return {
      id: 'equity', label: 'Home equity at retirement', value: row.homeEquity, format: 'dollar',
      source: { kind: 'derived', from: keys, note: !enabled ? 'No home is entered' : notYetPaid ? 'The home is bought this year, so today it holds no equity yet' : 'The home is bought after the retirement year' },
    }
  }
  const pmtsMade = Math.min(yrs * 12, h.payoffMonths)
  const growth = I.homeAppreciation || 0
  const owed = mortgageBalance(h.principal, h.rate, h.termYrs, pmtsMade, h.extra)
  const value = h.price * Math.pow(1 + growth, yrs)
  return {
    id: 'equity', label: 'Home equity at retirement', value: row.homeEquity, format: 'dollar',
    formula: '{0} − {1}', compute: ([v, o]) => v - o, tolerance: 1,
    note: `The year ${I.p1Name || 'Person 1'} is ${row.p1age}, ${Number.isFinite(homeSaleAge(I)) ? 'before the sale, which releases this amount to your taxable account' : 'with the house kept'}`,
    dependsOn: keys,
    children: [
      {
        id: 'value', label: 'Home value', value, format: 'dollar',
        formula: '{0} × (1 + {1}) ^ {2}', compute: ([price, g, years]) => price * Math.pow(1 + g, years), tolerance: 1,
        children: [
          priceNode(I, 'price'),
          { id: 'growth', label: 'Real appreciation per year', value: growth, format: 'pct', source: { kind: 'input', key: 'homeAppreciation' } },
          { id: 'yrs', label: I.homeOwnedNow ? 'Years from today' : 'Years since purchase', value: yrs, format: 'years', source: I.homeOwnedNow ? { kind: 'derived', from: ['p1RetireAge', 'p1BirthYear'], note: `Age ${row.p1age} less today’s age ${purchaseAge}` } : { kind: 'derived', from: ['homePurchaseP1Age', 'p1RetireAge', 'p1BirthYear'], note: `Age ${row.p1age} less the purchase age ${purchaseAge}` } },
        ],
      },
      {
        id: 'owed', label: 'Mortgage still owed', value: owed, format: 'dollar',
        source: { kind: 'derived', from: loanKeys(I), note: `The balance after ${Math.round(pmtsMade)} monthly payments of the loan schedule, with any extra payment` },
      },
    ],
  }
}
