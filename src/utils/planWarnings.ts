import type { FireInputs, MonteCarloResult, EarliestFireResult, SsDismissed, ScenarioResult } from '../types/index';
import { isTabEnabled } from '../tabsManifest';
import { breakStartOf, isOnBreakAt, isStateTaxSnapshot, seppIsOn, taggedPerson, taxableYieldOn, usesSingleThresholds } from '../calc/tax';
import { conversionAges, rothConverters } from '../calc/roth';
import { SS_EARLIEST_CLAIM_AGE, SS_LATEST_CLAIM_AGE } from '../calc/ss';
import { everyoneRetired, p1HasRetired, p2HasRetired } from '../calc/analysis';
import {
  SWR_CAUTION,
  MEDICARE_ELIGIBLE_AGE,
  EARLY_WITHDRAWAL_AGE,
  EARLY_WITHDRAWAL_PENALTY,
  MC_CAUTION_THRESHOLD,
  MC_OK_THRESHOLD,
  FUNDED_FRACTION_OK,
  SPEND_INCOME_RATIO_HIGH,
  SEPP_AFR_SAFE_HARBOR,
  MORTGAGE_RATE_SUSPECT, DEBT_RATE_SUSPECT, VEHICLE_RATE_SUSPECT, HSA_EARLY_WITHDRAWAL_PENALTY, PMI_CANCEL_LTV,
  HSA_SPEND_VS_HC_COST_MULTIPLE,
  SALARY_GROWTH_SUSPECT,
  RETURN_ASSUMPTION_HIGH,
  INFLATION_SUSPECT_LOW,
  INFLATION_SUSPECT_HIGH,
  FALLBACK_HSA_SELF_LIMIT,
  FALLBACK_HSA_FAMILY_LIMIT,
  FALLBACK_HSA_CATCHUP,
  SAVINGS_RATE_LOW,
  SAVINGS_GAP_MIN,
  SAVINGS_GAP_LATER_MIN,
  ZERO_BALANCES_CHECK_AGE,
  SWR_WIZARD_HIGH,
  MAX_LIST_ENTRIES,
  SECTION_121_EXCLUSION_MFJ,
  SECTION_121_EXCLUSION_SINGLE,
} from '../constants/financial';
import {
  calcProjection,
  nominalReturn,
  inflationRate,
  calcCashFlow,
  retiredCashFlow,
  accountBalance,
  sumAllAccounts,
  retirementRow,
  fraFor,
  lifeInsBenefitOf,
  lifeInsEndAgeOf,
  homeLoanTerms,
  homeSaleAge,
  ownedHomeLoan,
  seppPaymentYears,
} from '../calc/engine';

import { hsaContributionSplit } from '../calc/hsa';
import { fmt$, fmtApprox, fmtK, fmtPct, fmtSuccess, fmtWholePct } from '../format/index';
import { atRate } from './targetText';
import { BEFORE_SS } from './terms';
import { personsWithGaps, firstMissingSection } from './planGaps';
import { acaCoverageEndsAtAge, acaHouseholdSizeOf, acaStateCodeOf } from '../calc/aca';
import { projectionYears } from '../calc/bounds';
import { calendarYear, yearOf } from './calendar';
import { DEFAULTS_VINTAGE } from '../state/defaults';
import { hasBalances } from '../state/balancesYear';
import { CHECK_INS_TARGET, balancesFromPlan } from '../state/checkInHistory';
import { isStateTaxChosen, selectedStateCode } from '../state/stateTaxSnapshot';
import { isMedicaidExpansionState } from '../constants/acaMedicaidExpansion';
import { STATE_INCOME_TAX_TABLE } from '../constants/stateIncomeTax';
import type { GapItem, GapSectionId, PersonGaps } from './planGaps';
import { PERSON_PREFIXES, getSection, inputsPath, keyHome, personKey } from '../tabs/inputs/sections';

/** Something a warning's button does itself instead of opening a screen. */
export type AlertCommand = 'checkForUpdates' | 'confirmBalances';

export interface PlanWarning {
  message: string;
  /** `field` names the one input behind the problem: the link then focuses it, and its label says what it is. */
  action?: { label: string; tab?: string; section?: string; field?: keyof FireInputs };
  command?: { label: string; run: AlertCommand };
}

export interface InputWarning extends PlanWarning {
  section: string;
}

/** The one input a warning is about, and what its button calls it. */
interface Cause {
  field: keyof FireInputs;
  name: string;
}

interface Finding {
  message: string;
  cause?: Cause;
}

function inputWarning(section: string, message: string | null, cause?: Cause): InputWarning[] {
  if (!message) return [];
  const label = cause ? `Change ${cause.name} →` : section === 'aca' ? 'Open ACA tab →' : 'Open Inputs →';
  const action = { label, ...(section === 'aca' ? { tab: 'aca' } : { tab: 'inputs', section }), ...(cause && { field: cause.field }) };
  return [{ section, message, action }];
}

type Person = 'p1' | 'p2';

function isP2Real(inputs: FireInputs): boolean {
  return inputs.p2Enabled !== 0;
}

function personsOf(inputs: FireInputs): Person[] {
  return isP2Real(inputs) ? ['p1', 'p2'] : ['p1'];
}

/** Entries tagged to a partner who is switched off are out of the plan and off the Inputs tab, so nothing is said about them. */
function entriesInPlan<T extends { person?: Person }>(inputs: FireInputs, entries: readonly T[] | undefined): T[] {
  return (entries ?? []).filter((e) => e.person !== 'p2' || isP2Real(inputs));
}

function personLabel(inputs: FireInputs, person: Person): string {
  return person === 'p1' ? 'you' : inputs.p2Name || 'your partner';
}

/** Returns a 0–1 fraction, matching Dashboard.tsx/FIREHero.tsx's convention. */
export function computeSavingsRate(inputs: FireInputs): number {
  return calcCashFlow(inputs).savingsRate;
}

/** Early-withdrawal penalties the plan itself pays, in today's dollars, over its whole length. */
function projectedPenalties(inputs: FireInputs): number {
  return calcProjection(inputs).reduce((s, r) => s + r.earlyWithdrawalPenalty, 0);
}

/** True when the household holds pre-tax money and nothing in Roth or taxable accounts —
 *  both partners counted (P2 gated), so a Roth or brokerage balance on either side clears it. */
function isAllPreTax(inputs: FireInputs): boolean {
  const p2on = isP2Real(inputs);
  const sum = (kinds: readonly Parameters<typeof accountBalance>[1][]): number =>
    kinds.reduce((s, k) => s + accountBalance(inputs, k, 'p1') + (p2on ? accountBalance(inputs, k, 'p2') : 0), 0);
  const preTax = sum(['trad401k', 'tradIra', '457b', 'solo401k', 'sepIra', 'simpleIra']);
  const other = sum(['rothIra', 'roth401k', 'taxable']);
  return preTax > 0 && other === 0;
}

/** An age window the engine applies as `start <= age < end` has no year left to act on when
 *  `end` doesn't reach past both its start and today's age. Both ends default to 0, so a
 *  freshly-entered amount with no ages is inert and the plan silently leaves it out. */
function windowHasNoYearLeft(start: number, end: number, age: number): boolean {
  return !(end > Math.max(start, age));
}

function rothWindowInert(inputs: FireInputs, converter: { person: 'p1' | 'p2'; startAge: number; endAge: number; amount: number }, p1Age: number, p2Age: number): boolean {
  const sized = inputs.rothMode === 'fill' ? (inputs.rothConvertFillTarget || 0) > 0 : converter.amount > 0;
  return sized && windowHasNoYearLeft(converter.startAge, converter.endAge, converter.person === 'p2' ? p2Age : p1Age);
}

/** Active Roth converters whose pre-tax 401(k) holds nothing going into any year of their window, so
 *  the engine has nothing to convert. Only a converter with an empty 401(k) today can qualify, which
 *  keeps the projection run to the plans that might warn; contributions before the window count. */
export function rothNothingToConvertWarnings(inputs: FireInputs, p1Age: number, p2Age: number): string[] {
  const candidates = rothConverters(inputs).filter(
    (c) => !rothWindowInert(inputs, c, p1Age, p2Age) && (inputs.rothMode === 'fill' ? (inputs.rothConvertFillTarget || 0) > 0 : c.amount > 0)
      && (Number(inputs[`${c.person}Trad401kBalance`]) || 0) === 0,
  );
  if (candidates.length === 0) return [];
  const rows = calcProjection(inputs);
  const out: string[] = [];
  for (const c of candidates) {
    const field = c.person === 'p2' ? 'p2k401' : 'p1k401';
    const fundedYear = rows.some((r, i) => {
      const age = c.person === 'p2' ? r.p2age : r.p1age;
      const opening = i === 0 ? Number(inputs[`${c.person}Trad401kBalance`]) || 0 : rows[i - 1][field];
      return age >= c.startAge && age < c.endAge && opening > 0;
    });
    if (fundedYear) continue;
    const who = isP2Real(inputs) ? ` for ${c.person === 'p2' ? inputs.p2Name || 'your partner' : inputs.p1Name || 'you'}` : '';
    out.push(`Roth conversions are set up${who}, but the pre-tax 401(k) they convert from is empty in every year of ${conversionAges(c)}, so none run and the plan leaves them out. These conversions only draw on the pre-tax 401(k); Traditional IRA money converts through its own yearly amount in ${inputsPath('iras')}.`);
  }
  return out;
}

/** The yearly IRA → Roth amount is set for someone whose Traditional IRA is empty today and never fills, so it converts nothing. */
export function iraNothingToConvertWarnings(inputs: FireInputs): string[] {
  const candidates = personsOf(inputs).filter(
    (p) => (Number(inputs[`${p}TradIraConvertAmt`]) || 0) > 0 && (Number(inputs[`${p}TradIraBalance`]) || 0) === 0,
  );
  if (candidates.length === 0) return [];
  const rows = calcProjection(inputs);
  return candidates.filter((p) => rows.every((r) => r[`${p}TradIraConversions`].length === 0)).map((p) => {
    const who = isP2Real(inputs) ? ` for ${p === 'p2' ? inputs.p2Name || 'your partner' : inputs.p1Name || 'you'}` : '';
    return `A yearly IRA to Roth conversion is set${who}, but the Traditional IRA it converts from is empty in every year, so none run and the plan leaves them out. 401(k) money converts through ${inputsPath('roth-strategy')} instead.`;
  });
}

/** The plan draws more from the 72(t) series' account than the series pays, inside its window: that modifies the series,
 *  and IRC §72(t)(4) makes the 10% on every earlier payment due that year. The projection charges it; this says so. */
export function seppBreakWarning(inputs: FireInputs): string | null {
  if (!seppIsOn(inputs) || !(inputs.sepp72tAnnualAmount > 0)) return null;
  const row = calcProjection(inputs).find((r) => (r.seppRecapture ?? 0) > 0);
  if (!row) return null;
  const owner = inputs.sepp72tPerson === 'p2' && isP2Real(inputs) ? 'p2' : 'p1';
  const age = owner === 'p2' ? row.p2age : row.p1age;
  const whose = isP2Real(inputs) ? (owner === 'p2' ? `${inputs.p2Name || 'your partner'}'s ` : inputs.p1Name ? `${inputs.p1Name}'s ` : 'your ') : '';
  return `At age ${age} the plan takes ${fmt$(row.seppExcess ?? 0)} more from ${whose}72(t) account than the series pays (spending beyond the series, its taxes, or a Roth conversion from that account). That breaks the series: the 10% penalty it had spared on every payment so far, ${fmt$(row.seppRecapture ?? 0)}, is due that year, and it shields nothing after. Pay the extra from other accounts, or set a larger payment in ${inputsPath('sepp')}.`;
}

/** Inputs that are filled in but can't act because their age window is empty: the engine
 *  skips them without any sign, so the projection quietly leaves out the Roth conversions,
 *  bridge income or career break the user thinks they entered. */
export function inertWindowWarnings(inputs: FireInputs, p1Age: number, p2Age: number = inputs.p2Age || 0): (Finding & { section: string })[] {
  const out: (Finding & { section: string })[] = [];
  const converters = rothConverters(inputs);
  for (const c of converters) {
    if (!rothWindowInert(inputs, c, p1Age, p2Age)) continue;
    const who = isP2Real(inputs) ? ` for ${c.person === 'p2' ? inputs.p2Name || 'your partner' : inputs.p1Name || 'you'}` : '';
    out.push({
      section: 'roth-strategy',
      message: `Roth conversions are set up${who}, but the ages ${c.startAge}–${c.endAge} don't include any year from now on — conversions only run from the start age up to (not including) the end age, so none run and the plan leaves them out. Fix the ages in ${inputsPath('roth-strategy')}.`,
    });
  }
  if (converters.length > 0 && inputs.rothMode !== 'fill' && converters.every(c => c.amount === 0)) {
    out.push({ section: 'roth-strategy', message: `Roth conversions are on, but no amount is set, so none run. Add an amount in ${inputsPath('roth-strategy')}.`, ...(converters.length === 1 && { cause: { field: `${converters[0].person}RothConvertAmt` as const, name: 'conversion amount' } }) });
  }
  if (converters.length > 0 && inputs.rothMode === 'fill' && (inputs.rothConvertFillTarget || 0) === 0) {
    out.push({ section: 'roth-strategy', message: `Roth conversions are set to fill to a target, but no target is set, so none run. Add the target income in ${inputsPath('roth-strategy')}.`, cause: { field: 'rothConvertFillTarget', name: 'target income' } });
  }
  for (const p of personsOf(inputs)) {
    const amount = Number(inputs[`${p}BridgeEnabled`]) === 1 ? inputs[`${p}BridgeIncome`] || 0 : 0;
    const start = inputs[`${p}BridgeStartAge`] || 0;
    const end = inputs[`${p}BridgeEndAge`] || 0;
    if (amount > 0 && windowHasNoYearLeft(start, end, p === 'p2' ? p2Age : p1Age)) {
      const who = p === 'p2' ? `${inputs.p2Name || 'Your partner'}'s` : 'Your';
      out.push({
        section: 'bridge',
        message: `${who} bridge income of ${fmtK(amount)}/yr is set, but ages ${start}–${end} don't include any year from now on, so it never applies. The plan then leaves that income out, so it draws more from the portfolio than it needs to. Fix the ages in ${inputsPath('bridge')}.`,
      });
    }
    const retire = Number(inputs[`${p}RetireAge`]) || 0;
    if (amount > 0 && end > 0 && retire > 0 && end <= retire && !windowHasNoYearLeft(start, end, p === 'p2' ? p2Age : p1Age)) {
      const name = p === 'p2' ? inputs.p2Name || 'your partner' : inputs.p1Name || 'you';
      out.push({
        section: 'bridge',
        message: `${p === 'p2' ? `${inputs.p2Name || 'Your partner'}'s` : 'Your'} bridge income runs from ages ${start}–${end}, which end before ${name} ${p === 'p2' ? 'retires' : 'retire'} at ${retire}, so it never applies. Bridge income only offsets spending in retirement years. Fix the ages in ${inputsPath('bridge')}.`,
      });
    }
  }
  for (const p of personsOf(inputs)) {
    if (Number(inputs[`${p}BridgeEnabled`]) === 1 && !(inputs[`${p}BridgeIncome`] > 0)) {
      const who = p === 'p2' ? `${inputs.p2Name || 'Your partner'}'s` : 'Your';
      out.push({ section: 'bridge', message: `${who} bridge income is switched on but has no amount, so none is counted. Add the amount in ${inputsPath('bridge')}.`, cause: { field: `${p}BridgeIncome`, name: 'bridge income' } });
    }
  }
  for (const p of personsOf(inputs)) {
    if (Number(inputs[`${p}BreakEnabled`]) !== 1) continue;
    const start = inputs[`${p}BreakStartAge`] || 0;
    const end = inputs[`${p}BreakEndAge`] || 0;
    const income = inputs[`${p}BreakIncome`] || 0;
    const who = p === 'p2' ? `${inputs.p2Name || 'Your partner'}'s` : 'Your';
    if (start > 0 && end <= start) {
      out.push({
        section: 'career-break',
        message: `${who} career break starts at ${start} but has no end age after that, so it never applies — the plan keeps paying the full salary through those years and overstates income. Add the end age in ${inputsPath('career-break')}.`,
        cause: { field: `${p}BreakEndAge`, name: 'break end age' },
      });
    } else if (start === 0 && income > 0) {
      out.push({
        section: 'career-break',
        message: `${who} career-break income is set but the break has no start age, so the break (and that income) is left out of the plan. Add the start age in ${inputsPath('career-break')}.`,
        cause: { field: `${p}BreakStartAge`, name: 'break start age' },
      });
    }
  }
  if (Number(inputs.ssCutEnabled) === 1 && !(inputs.ssCutYear > 0)) {
    out.push({ section: 'social-security', message: `The Social Security benefit cut is switched on but has no start year, so no cut is applied. Add the year in ${inputsPath('social-security')}.`, cause: { field: 'ssCutYear', name: 'benefit cut year' } });
  }
  return out;
}

/** Sanity-checks p1HSAQualifiedMedicalSpend/p2HSAQualifiedMedicalSpend — an honor-system
 *  input with no other cross-check anywhere in the engine (see calc/hsa.ts's
 *  hsaWithdrawalSplit) — against this person's own modeled healthcare cost. Age-conditional:
 *  p1HCCost pre-Medicare, p1MedicareCost from Medicare-eligible age on, matching
 *  projection.ts's own healthcare-cost convention. A loose magnitude check, not a legal
 *  one. Gated on the proxy being actually set (>0): the healthcare-cost fields live in a
 *  different Inputs section than the HSA ones, so comparing against an unset $0 default
 *  would misfire on every legitimate entry made before that section is visited. */
export function hsaQualifiedMedicalSpendWarning(inputs: FireInputs, person: Person, age: number): string | null {
  const spend = person === 'p1' ? (inputs.p1HSAQualifiedMedicalSpend || 0) : (inputs.p2HSAQualifiedMedicalSpend || 0);
  if (spend <= 0) return null;
  const hcCost = person === 'p1'
    ? (age >= MEDICARE_ELIGIBLE_AGE ? inputs.p1MedicareCost : inputs.p1HCCost)
    : (age >= MEDICARE_ELIGIBLE_AGE ? inputs.p2MedicareCost : inputs.p2HCCost);
  if (!hcCost || hcCost <= 0) return null;
  if (spend <= hcCost * HSA_SPEND_VS_HC_COST_MULTIPLE) return null;
  const whose = person === 'p2' ? `${inputs.p2Name || 'Your partner'}'s` : 'Your';
  const possessive = person === 'p2' ? 'their' : 'your';
  return `${whose} expected qualified medical HSA spend (${fmt$(spend)}) is well above ${possessive} modeled healthcare cost (${fmt$(hcCost)}) — the projection treats all of it as tax/penalty-free, so an inflated number here quietly understates tax on what's really an ordinary-income HSA draw. Double-check the figure, or lower it if it was a guess.`;
}

/** Runs the real hsa.ts clamp against requested employee+employer HSA contributions and
 *  flags the wasted room if the household is over the IRS limit for its coverage type —
 *  reuses hsaContributionSplit rather than re-deriving the self/family/catch-up math. */
export function hsaOverContributionWarning(inputs: FireInputs): string | null {
  const p2Enabled = isP2Real(inputs);
  const p1Requested = (inputs.p1HSAEmployee || 0) + (inputs.p1HSAEmployer || 0);
  const p2Requested = p2Enabled ? (inputs.p2HSAEmployee || 0) + (inputs.p2HSAEmployer || 0) : 0;
  if (p1Requested === 0 && p2Requested === 0) return null;

  const split = hsaContributionSplit({
    coverageType: inputs.hsaCoverageType || 'self',
    p1Age: inputs.p1Age || 0,
    p2Age: inputs.p2Age || 0,
    p2Enabled,
    p1Requested,
    p2Requested,
    selfLimit: inputs.irsHsaSelfLimit || FALLBACK_HSA_SELF_LIMIT,
    familyLimit: inputs.irsHsaFamilyLimit || FALLBACK_HSA_FAMILY_LIMIT,
    catchupLimit: inputs.irsHsaCatchupLimit || FALLBACK_HSA_CATCHUP,
  });
  const wasted = p1Requested + p2Requested - (split.p1Contributed + split.p2Contributed);
  if (wasted <= 1) return null;

  const coverageLabel = inputs.hsaCoverageType === 'family' ? 'family' : 'self-only';
  return `Requested HSA contributions exceed the IRS ${coverageLabel} limit by ${fmt$(wasted)} — the projection clamps to the real ceiling, so that amount never actually goes in pre-tax. Lower the contribution or switch coverage type in ${inputsPath('hsa')} if this household really has family HDHP coverage.`;
}

export function salaryGrowthWarning(inputs: FireInputs, person: Person): string | null {
  const growth = inputs[`${person}SalaryGrowth`] || 0;
  if (growth <= SALARY_GROWTH_SUSPECT) return null;
  const whose = person === 'p2' ? `${inputs.p2Name || 'Your partner'}'s` : 'Your';
  return `${whose} ${Math.round(growth * 100)}% real salary growth every year is very aggressive — that's growth above inflation, and most careers average 1–3% real. It compounds into much larger late-career pay and contributions, so the plan looks better funded than it is. Check ${inputsPath('wages')}.`;
}

/** Zero contribution rate, or a rate below the employer match, for one person — the wizard's
 *  savings-step check and the Inputs tab's share one wording. */
export function contributionWarning(inputs: FireInputs, person: Person): string | null {
  const salary = inputs[`${person}Salary`] || 0;
  const rate = inputs[`${person}ContribRate`] || 0;
  const match = inputs[`${person}Match`] || 0;
  if (salary <= 0) return null;
  const name = person === 'p1' ? inputs.p1Name || 'Person 1' : inputs.p2Name || 'Person 2';
  const pct = (v: number) => `${+(v * 100).toFixed(1)}%`;
  if (rate === 0) {
    return `${name} has a salary but a 0% contribution rate. The projection adds no 401(k) contributions${match > 0 ? ' and no employer match, which is credited only on what is contributed' : ''}.`;
  }
  if (match > 0 && rate < match) {
    return `${name} contributes ${pct(rate)} of salary and the employer matches up to ${pct(match)}. The projection adds a ${pct(rate)} match and leaves the other ${pct(match - rate)} unclaimed.`;
  }
  return null;
}

function assumptionsFinding(inputs: FireInputs): Finding | null {
  const where = inputsPath('assumptions');
  if (nominalReturn(inputs, 'accum') > RETURN_ASSUMPTION_HIGH) {
    return { message: `A ${Math.round(nominalReturn(inputs, 'accum') * 100)}% nominal return assumption is above what most long-run planning uses (6–10%). Optimistic returns hide funding gaps until it's too late to fix them cheaply. Check ${where}.`, cause: { field: 'returnAccum', name: 'return before retirement' } };
  }
  const inflation = inflationRate(inputs);
  if (inflation > INFLATION_SUSPECT_HIGH || inflation < INFLATION_SUSPECT_LOW) {
    return { message: `Your inflation assumption is ${(inflation * 100).toFixed(1)}% — outside the 1–6% band that covers most long-run planning. The plan turns your nominal returns into real ones with this figure, so too high understates real growth and too low overstates it. Double-check it in ${where}.`, cause: { field: 'inflation', name: 'inflation rate' } };
  }
  if (nominalReturn(inputs, 'accum') < inflation) {
    return { message: `Your accumulation return (${(nominalReturn(inputs, 'accum') * 100).toFixed(1)}%) is below your inflation assumption (${(inflation * 100).toFixed(1)}%), so the plan's portfolio loses purchasing power every year before you withdraw anything. That's far from typical for a long-run plan — check both numbers in ${where}.` };
  }
  if (nominalReturn(inputs, 'retire') > nominalReturn(inputs, 'accum')) {
    return { message: `Your retirement-phase return is higher than your accumulation return — most people de-risk into retirement, not the reverse. A higher drawdown return makes the portfolio look like it lasts longer than a typical retirement allocation would. Confirm that's intentional in ${where}.` };
  }
  return null;
}

export const assumptionsWarning = (inputs: FireInputs): string | null => assumptionsFinding(inputs)?.message ?? null;

export function spendPhasesWarning(inputs: FireInputs): string | null {
  const where = inputsPath('spending');
  const phases = (inputs.spendPhases ?? []).slice(0, MAX_LIST_ENTRIES).map((p) => ({
    amount: p.amount || 0,
    start: p.startAge || 0,
    end: p.endAge || 0,
  }));
  for (let i = 0; i < phases.length; i++) {
    const p = phases[i];
    if (p.amount > 0 && p.start === 0 && p.end === 0) {
      return `Spending phase ${i + 1} has an amount but no age range — it won't apply anywhere in the projection. Add start and end ages in ${where}.`;
    }
    if (p.amount > 0 && p.end > 0 && p.end <= p.start) {
      return `Spending phase ${i + 1} ends at age ${p.end}, which isn't after its start age ${p.start} — the phase will be ignored. Fix the ages in ${where}.`;
    }
  }
  const valid = phases.filter((p) => p.amount > 0 && p.start > 0 && p.end > p.start);
  for (let i = 0; i < valid.length; i++) {
    for (let j = i + 1; j < valid.length; j++) {
      if (valid[i].start < valid[j].end && valid[j].start < valid[i].end) {
        return `Two spending phases overlap — only the first matching phase applies in any year, so the overlap silently ignores the other. Adjust the age ranges in ${where} so they don't intersect.`;
      }
    }
  }
  return null;
}

/** A home owned now: figures the plan can't use as entered, or a sale it would tax on a guess. */
function ownedHomeFinding(inputs: FireInputs, where: string): Finding | null {
  const value = inputs.homeValueToday || 0;
  if (!(value > 0)) {
    return { message: `You own your home now, but its value today is not entered, so the plan leaves out the home, its mortgage and its costs. Enter the value in ${where}.`, cause: { field: 'homeValueToday', name: 'home value' } };
  }
  const { principal, rate, termYrs, yearsLeft } = ownedHomeLoan(inputs);
  if (principal > 0) {
    if (!(inputs.homeMonthlyPI > 0)) {
      return { message: `You owe ${fmt$(principal)} on your home but no payment is entered. The plan repays it in equal monthly shares with no interest, which understates your housing cost. Enter the principal and interest payment in ${where}.`, cause: { field: 'homeMonthlyPI', name: 'mortgage payment' } };
    }
    if (!(inputs.homeYearsLeft > 0)) {
      return { message: `The years left on your mortgage are not entered, so the plan uses ${yearsLeft}. Enter them in ${where}.`, cause: { field: 'homeYearsLeft', name: 'years left' } };
    }
    if (termYrs > yearsLeft + 1) {
      return { message: `${fmt$(inputs.homeMonthlyPI)} a month for ${yearsLeft} years is less than the ${fmt$(principal)} you owe, so it can't pay the mortgage off in that time. The plan keeps charging it for about ${Math.ceil(termYrs)} years, with no interest. Check the balance, payment and years left in ${where}.`, cause: { field: 'homeMonthlyPI', name: 'mortgage payment' } };
    }
    if (termYrs < yearsLeft - 1) {
      return { message: `${fmt$(inputs.homeMonthlyPI)} a month for ${yearsLeft} years would mean a mortgage rate above ${Math.round(rate * 100)}%. The plan uses ${Math.round(rate * 100)}% instead, so the loan ends in about ${Math.ceil(termYrs)} years. The payment may include property tax or insurance, which the plan adds separately. Check it in ${where}.`, cause: { field: 'homeMonthlyPI', name: 'mortgage payment' } };
    }
    if (principal > value) {
      return { message: `You owe more on your home than it is worth, so it lowers your net worth. If it sells, the plan adds nothing to your accounts and does not charge you the shortfall. Check the value and balance in ${where}.`, cause: { field: 'homeValueToday', name: 'home value' } };
    }
    if (inputs.homePmiMonthly > 0 && homeLoanTerms(inputs).pmiPayments === 0) {
      return { message: `You entered PMI, but it is not charged because you owe 80% or less of ${inputs.homePurchasePrice > 0 ? 'the price you paid' : 'what your home is worth'}. Clear it in ${where}.`, cause: { field: 'homePmiMonthly', name: 'PMI' } };
    }
  }
  const yearsToSale = homeSaleAge(inputs) - (inputs.p1Age || 0);
  if (!(inputs.homePurchasePrice > 0) && Number.isFinite(yearsToSale)) {
    // The exclusion is not indexed, so it shrinks in real dollars. A home worth less than it owes no tax whatever was paid.
    const exclusion = usesSingleThresholds(inputs.filingStatus) ? SECTION_121_EXCLUSION_SINGLE : SECTION_121_EXCLUSION_MFJ;
    if (value * Math.pow(1 + (inputs.homeAppreciation || 0), yearsToSale) > exclusion * Math.pow(1 + inflationRate(inputs), -yearsToSale)) {
      return { message: `Your home sells at retirement, but what you paid for it is not entered. The plan taxes the sale as if you had paid today's value, so it leaves out any gain so far and may understate the tax. Enter the purchase price in ${where}.`, cause: { field: 'homePurchasePrice', name: 'purchase price' } };
    }
  }
  return null;
}

function homeInputsFinding(inputs: FireInputs): Finding | null {
  if (inputs.homeEnabled === 0) return null;
  const where = inputsPath('home');
  if (inputs.homeOwnedNow) return ownedHomeFinding(inputs, where) ?? homeInsuranceFinding(inputs, where);
  if ((inputs.homeMortgageRate || 0) > MORTGAGE_RATE_SUSPECT) {
    return { message: `Your mortgage rate reads as ${(inputs.homeMortgageRate * 100).toFixed(0)}% — that looks like a whole number typed into a percentage field. At that rate the modeled mortgage payments are far too high, so the plan understates what you can save and spend. Re-enter it in ${where}.`, cause: { field: 'homeMortgageRate', name: 'mortgage rate' } };
  }
  if ((inputs.homePurchasePrice || 0) > 0 && inputs.homeMortgageRate === 0 && (inputs.homeDownPct ?? 0) < 1) {
    return { message: `Your mortgage rate is 0%, so the loan is modeled as interest-free: the amount borrowed is repaid in equal monthly shares over the term. If your loan carries interest, the plan understates your housing cost. Enter the rate in ${where}.`, cause: { field: 'homeMortgageRate', name: 'mortgage rate' } };
  }
  if ((inputs.homePmiPct || 0) > 0 && (inputs.homePurchasePrice || 0) > 0 && (inputs.homeDownPct ?? 0) >= 1 - PMI_CANCEL_LTV) {
    return { message: `You entered PMI, but it is not charged because your down payment is at least 20%. Clear it, or lower the down payment, in ${where}.`, cause: { field: 'homePmiPct', name: 'PMI' } };
  }
  return homeInsuranceFinding(inputs, where);
}

function homeInsuranceFinding(inputs: FireInputs, where: string): Finding | null {
  if ((inputs.homeInsurance || 0) <= (inputs.homeInsuranceMaint || 0)) return null;
  return { message: `Your home insurance is more than the insurance and upkeep amount it is part of, so the extra is ignored and the plan understates your housing cost. Raise insurance and upkeep to cover both in ${where}.`, cause: { field: 'homeInsuranceMaint', name: 'insurance and upkeep' } };
}

export const homeInputsWarning = (inputs: FireInputs): string | null => homeInputsFinding(inputs)?.message ?? null;

/** A loan rate far above any real one, which is usually a whole number typed into a percentage field. */
function loanRateWarning(what: string, rate: number, suspect: number, sectionId: string): string | null {
  if (rate <= suspect) return null;
  return `${what} has an interest rate of ${(rate * 100).toFixed(0)}% — that looks like a whole number typed into a percentage field. At that rate the balance grows out of control, so the plan understates what you can save and spend. Re-enter it in ${inputsPath(sectionId)}.`;
}

export function debtRateWarning(inputs: FireInputs, person: Person): string | null {
  if ((inputs[`${person}DebtBalance`] || 0) <= 0) return null;
  return loanRateWarning(person === 'p2' ? `${inputs.p2Name || 'Your partner'}'s debt` : 'Your debt', inputs[`${person}DebtRate`] || 0, DEBT_RATE_SUSPECT, 'debts');
}

function vehicleRateFinding(inputs: FireInputs): Finding | null {
  for (const v of ['v1', 'v2'] as const) {
    if ((inputs[`${v}LoanBalance`] || 0) <= 0) continue;
    const message = loanRateWarning(`"${inputs[`${v}Label`] || 'A vehicle'}"`, inputs[`${v}LoanRate`] || 0, VEHICLE_RATE_SUSPECT, 'vehicles');
    if (message) return { message, cause: { field: `${v}LoanRate`, name: 'loan rate' } };
  }
  return null;
}

export const vehicleRateWarning = (inputs: FireInputs): string | null => vehicleRateFinding(inputs)?.message ?? null;

export function debtWithoutPaymentWarning(inputs: FireInputs, person: Person): string | null {
  if ((inputs[`${person}DebtBalance`] || 0) <= 0 || (inputs[`${person}DebtMonthlyPayment`] || 0) > 0) return null;
  const who = person === 'p2' ? `${inputs.p2Name || 'Your partner'} has` : "There's";
  return `${who} a debt balance with a $0 monthly payment — it will never amortize in the projection and quietly drags every retirement year. Enter the actual payment in ${inputsPath('debts')}.`;
}

const unpaidVehicle = (inputs: FireInputs): 'v1' | 'v2' | undefined =>
  (['v1', 'v2'] as const).find((v) => (inputs[`${v}LoanBalance`] || 0) > 0 && (inputs[`${v}MonthlyPayment`] || 0) <= 0);

export function vehicleLoanWithoutPaymentWarning(inputs: FireInputs): string | null {
  const veh = unpaidVehicle(inputs);
  if (!veh) return null;
  const label = inputs[`${veh}Label`] || 'A vehicle';
  return `"${label}" has a loan balance with a $0 monthly payment — it will never amortize in the projection and quietly drags every retirement year. Enter the actual payment in ${inputsPath('vehicles')}.`;
}

export function longTermCareWithoutTimingWarning(inputs: FireInputs): string | null {
  const half = entriesInPlan(inputs, inputs.longTermCareEvents).find(
    (e) => e.monthlyCost > 0 && (e.durationYears === 0 || e.onsetAge === 0),
  );
  if (!half) return null;
  return `"${half.label || 'A long-term care episode'}" has a monthly cost but no onset age or duration — it won't apply anywhere in the projection, so the plan leaves that care cost out. Fill in both in ${inputsPath('long-term-care')}, or remove it.`;
}

export function windfallWithoutAgeWarning(inputs: FireInputs): string | null {
  const half = entriesInPlan(inputs, inputs.windfalls).find((w) => w.amount > 0 && w.age === 0);
  if (!half) return null;
  return `"${half.label || 'A windfall'}" has an amount but no age — it won't apply anywhere in the projection, so the plan never counts that money. Add the age it occurs in ${inputsPath('windfalls')}.`;
}

/** Zero salary and zero self-employment earnings for someone still working: their 401(k)
 *  contribution and match are $0, so household savings read lower than they are. Skipped once
 *  the person is past their retire age, and until a birth year exists (a blank plan). */
function noEarnedIncomeWarning(inputs: FireInputs, person: Person): string | null {
  const age = person === 'p1' ? inputs.p1Age || 0 : inputs.p2Age || 0;
  const retireAge = inputs[`${person}RetireAge`] || 0;
  if (age <= 0 || (retireAge > 0 && age >= retireAge)) return null;
  if ((inputs[`${person}Salary`] || 0) > 0 || (inputs[`${person}NetSEEarnings`] || 0) > 0) return null;
  const who = personLabel(inputs, person);
  return `No salary is entered for ${who}, so ${person === 'p1' ? 'your' : 'their'} 401(k) contributions and employer match are $0 in the plan and household savings read lower than they are. Add it in ${inputsPath('wages')}, or leave it blank if ${person === 'p1' ? "you don't" : "they don't"} earn wages.`;
}

function selfEmployedPlanWithoutEarningsWarning(inputs: FireInputs, person: Person): string | null {
  if ((inputs[`${person}NetSEEarnings`] || 0) > 0) return null;
  if ((inputs[`${person}Solo401kContribRate`] || 0) <= 0 && (inputs[`${person}SimpleContrib`] || 0) <= 0) return null;
  const who = personLabel(inputs, person);
  return `${who.charAt(0).toUpperCase() + who.slice(1)} set a Solo 401(k) or SIMPLE IRA contribution but no self-employment earnings, so those plans contribute $0 — they are sized from net earnings. Enter them, net of business expenses, in ${inputsPath('self-employment')}.`;
}

/** Life insurance whose cover is already over: no death the plan can model pays it. */
function lifeInsuranceEndedWarning(inputs: FireInputs, person: Person, age: number): string | null {
  const benefit = lifeInsBenefitOf(inputs, person);
  const end = lifeInsEndAgeOf(inputs, person);
  if (benefit <= 0 || end <= 0 || age <= end) return null;
  const whose = person === 'p2' ? `${inputs.p2Name || 'Your partner'}'s` : 'Your';
  return `${whose} life insurance cover ended at ${end}${(inputs[`${person}LifeInsEndAge`] || 0) > 0 ? '' : ', the retirement age'}, so the plan never pays the ${fmtK(benefit)} benefit. If the policy is still in force, enter the last age it covers in ${inputsPath('life-insurance')}.`;
}

function lifeExpenseWarnings(inputs: FireInputs, p1Age: number, p2Age: number): string[] {
  const out: string[] = [];
  entriesInPlan(inputs, inputs.lifeExpenses).forEach((e, i) => {
    const label = e.label || `Expense ${i + 1}`;
    const amount = e.amount || 0;
    const age = e.age || 0;
    const owner = e.person === 'p2' ? p2Age : p1Age;
    if (amount > 0 && age === 0) {
      out.push(`"${label}" has an amount (${fmtK(amount)}) but no age — it will never be applied in the projection. Add the age it occurs in ${inputsPath('life-expenses')}.`);
    } else if (amount > 0 && owner > 0 && age < owner) {
      out.push(`"${label}" is set at ${e.person === 'p2' ? `${inputs.p2Name || 'your partner'}'s ` : ''}age ${age}, which is in the past (${e.person === 'p2' ? "they're" : "you're"} ${owner}). The projection only applies expenses from today forward — update or remove it.`);
    }
  });
  return out;
}

/** The first SEPP setup problem, if any — one at a time, since each one makes the next moot. */
function seppFinding(inputs: FireInputs): Finding | null {
  if (!seppIsOn(inputs)) return null;
  const seppAnnual = inputs.sepp72tAnnualAmount || 0;
  const seppAFR = inputs.sepp72tAFR || 0;
  if (seppAFR > SEPP_AFR_SAFE_HARBOR) {
    return { message: `Your SEPP calculator interest rate (${(seppAFR * 100).toFixed(1)}%) is above the 5% figure Notice 2022-6 always allows. A higher rate can still be valid — the real cap is the greater of 5% or 120% of the federal mid-term rate for either of the two months before your distributions begin, and that rate changes monthly — but verify it against the published AFR table before relying on this number; using too high a rate risks the whole SEPP series being retroactively disqualified.`, cause: { field: 'sepp72tAFR', name: 'SEPP interest rate' } };
  }
  if (seppAnnual === 0) {
    return { message: 'SEPP is enabled but no annual payment amount is set. Use the method calculator on the Early Withdrawal tab to derive the correct amount — Fixed Amortization gives the highest allowable payment, RMD the lowest.', cause: { field: 'sepp72tAnnualAmount', name: 'SEPP amount' } };
  }
  const startAge = inputs.sepp72tStartAge || 0;
  const owner = taggedPerson(isP2Real(inputs), inputs.sepp72tPerson);
  const retireAge = (owner === 'p2' ? inputs.p2RetireAge : inputs.p1RetireAge) || 0;
  const ownerAge = owner === 'p2' ? inputs.p2Age : inputs.p1Age;
  if (startAge === 0) {
    return { message: `SEPP is on with a ${fmt$(seppAnnual)}/yr payment but no start age, so the plan starts the payments today${ownerAge ? ` (age ${ownerAge})` : ''} — likely years before retirement, drawing pre-tax money the plan may not need yet. Set the age the payments begin in ${inputsPath('sepp')}.`, cause: { field: 'sepp72tStartAge', name: 'SEPP start age' } };
  }
  if (startAge >= EARLY_WITHDRAWAL_AGE) {
    return { message: `SEPP starts at ${startAge}, which is at or after 59½ — there is no early-withdrawal penalty left to avoid by then, and a SEPP locks the payment for at least 5 years. Set a start age before 59½ in ${inputsPath('sepp')}, or turn SEPP off.`, cause: { field: 'sepp72tStartAge', name: 'SEPP start age' } };
  }
  const who = isP2Real(inputs) ? (owner === 'p2' ? inputs.p2Name || 'Your partner' : inputs.p1Name || 'Person 1') : '';
  if (startAge < retireAge && retireAge > (ownerAge || 0)) {
    const years = Math.min(retireAge - startAge, seppPaymentYears(startAge));
    const fix = retireAge < EARLY_WITHDRAWAL_AGE ? `Start it at ${retireAge}` : 'By then there is no early-withdrawal penalty to avoid, so turn SEPP off';
    return { message: `${who ? `${who} retires` : 'You retire'} at ${retireAge} but SEPP starts at ${startAge}, so the plan draws ${fmt$(seppAnnual)}/yr of pre-tax money, taxed on top of any pay, for ${years} year${years !== 1 ? 's' : ''} before retirement. ${fix}. Check ${inputsPath('sepp')}.`, cause: { field: 'sepp72tStartAge', name: 'SEPP start age' } };
  }
  if (retireAge > 0 && retireAge < EARLY_WITHDRAWAL_AGE && startAge > retireAge) {
    return { message: `${who ? `${who} retires` : 'You retire'} at ${retireAge} but SEPP doesn't start until ${startAge}. Pre-tax withdrawals in those ${startAge - retireAge} year${startAge - retireAge !== 1 ? 's' : ''} carry the ${Math.round(EARLY_WITHDRAWAL_PENALTY * 100)}% penalty, which the SEPP doesn't cover. Start it at ${retireAge}, or fund those years from taxable or Roth contributions. Check ${inputsPath('sepp')}.`, cause: { field: 'sepp72tStartAge', name: 'SEPP start age' } };
  }
  return null;
}

function headOfHouseholdWithoutDependentWarning(inputs: FireInputs): string | null {
  if (inputs.filingStatus !== 'hoh' || isP2Real(inputs)) return null;
  if (acaHouseholdSizeOf(inputs) > 1) return null;
  return `Head of household needs a qualifying dependent, but your household size is 1, so the plan has no dependent. Add dependents to the household size on the ACA tab, or switch the filing status to Single in ${inputsPath('filing')}.`;
}

/** A move picked with an age that can't take effect: not after today, or after the plan ends. */
function stateMoveInertWarning(inputs: FireInputs): string | null {
  const sel = inputs.stateMoveSelection;
  if (!isStateTaxSnapshot(sel)) return null;
  const age = inputs.stateMoveAge || 0;
  const p1Age = inputs.p1Age || 0;
  const name = STATE_INCOME_TAX_TABLE[sel.state]?.name ?? sel.state;
  if (age <= p1Age) return `The move to ${name} is set for age ${age}, which isn't after today, so the plan makes no move. Set a later age in ${inputsPath('filing')}.`;
  const end = p1Age + projectionYears(inputs);
  if (age > end) return `The move to ${name} is set for age ${age}, after the plan ends at ${end}, so the plan makes no move. Set an earlier age in ${inputsPath('filing')}.`;
  return null;
}

function stateTaxUnchosenWarning(inputs: FireInputs): string | null {
  if (isStateTaxChosen(inputs.stateTaxSelection)) return null;
  return `You haven't picked a state, so your plan taxes wages, retirement income, Social Security, Roth conversions and gains at a flat ${fmtPct(inputs.stateTaxRate || 0)} state rate. Real states use brackets, and most do not tax Social Security, so a flat rate can misstate your state tax. Pick your state in ${inputsPath('filing')}.`;
}

/** ACA entries that are internally contradictory or can't act, each worded for the `aca` section. */
function acaInputWarnings(inputs: FireInputs): Finding[] {
  const out: Finding[] = [];
  const persons = personsOf(inputs);
  const enrollAge = (p: Person) => Math.max(p === 'p1' ? inputs.p1Age || 0 : inputs.p2Age || 0, p === 'p1' ? inputs.p1RetireAge || 0 : inputs.p2RetireAge || 0, acaCoverageEndsAtAge(inputs, p));
  const onAca = persons.filter((p) => enrollAge(p) < MEDICARE_ELIGIBLE_AGE);
  const where = 'the ACA inputs on the ACA tab';

  if (onAca.length > 0) {
    const size = inputs.acaHouseholdSize || 0;
    if (isP2Real(inputs) && size === 1) {
      out.push({ message: `Your ACA household size is 1, but your partner is in the plan. A joint return counts both of you, so the poverty line (FPL) is too low and the subsidy is understated. Set it in ${where}.`, cause: { field: 'acaHouseholdSize', name: 'household size' } });
    }
  }

  if (onAca.length > 0 && !(inputs.benchmarkPremium > 0) && !persons.some((p) => (p === 'p1' ? inputs.acaQuoteP1 : inputs.acaQuoteP2) > 0)) {
    out.push({ message: `No marketplace benchmark quote is entered, so the plan prices health insurance before ${MEDICARE_ELIGIBLE_AGE} at the flat healthcare cost and does not model the ACA subsidy. Add the quote in ${where}.`, cause: { field: 'acaQuoteP1', name: 'benchmark quote' } });
  }

  const state = acaStateCodeOf(inputs);
  const moved = state !== selectedStateCode(inputs.stateTaxSelection);
  if (state && onAca.length > 0 && !!inputs.acaStateExpanded !== isMedicaidExpansionState(state)) {
    out.push({ message: `${STATE_INCOME_TAX_TABLE[state].name}${moved ? ', your state by the first ACA year,' : ''} ${isMedicaidExpansionState(state) ? 'expanded' : 'did not expand'} Medicaid, but the expanded-Medicaid setting says ${inputs.acaStateExpanded ? 'yes' : 'no'}. That changes what happens below 138% of FPL. Check it in ${where}.`, cause: { field: 'acaStateExpanded', name: 'expanded-Medicaid setting' } });
  }

  for (const p of persons) {
    const quote = p === 'p1' ? inputs.acaQuoteP1 : inputs.acaQuoteP2;
    if ((quote || 0) > 0 && enrollAge(p) >= MEDICARE_ELIGIBLE_AGE && acaCoverageEndsAtAge(inputs, p) === 0) {
      out.push({ message: `${p === 'p1' ? 'Your' : `${inputs.p2Name || 'Your partner'}'s`} benchmark quote isn't used: ${p === 'p1' ? 'you' : 'they'} are on Medicare (${MEDICARE_ELIGIBLE_AGE}) before ${p === 'p1' ? 'you' : 'they'} would need a marketplace plan, so there is none to price.`, cause: { field: p === 'p1' ? 'acaQuoteP1' : 'acaQuoteP2', name: 'benchmark quote' } });
    }
  }
  return out;
}

/** "Covered by partner's plan" switches that can never act, worded for the `healthcare` section. */
function partnerCoverageWarnings(inputs: FireInputs): Finding[] {
  // With no partner the switch is off the screen and the plan ignores it.
  if (!isP2Real(inputs)) return [];
  const out: Finding[] = [];
  const where = inputsPath('healthcare');
  for (const p of personsOf(inputs)) {
    const flagged = (p === 'p1' ? inputs.p1CoveredByPartnerPlan : inputs.p2CoveredByPartnerPlan) === 1;
    if (!flagged) continue;
    const who = p === 'p1' ? 'You are' : `${inputs.p2Name || 'Your partner'} is`;
    const partner = p === 'p1' ? inputs.p2Name || 'your partner' : inputs.p1Name;
    const retire = p === 'p1' ? inputs.p1RetireAge || 0 : inputs.p2RetireAge || 0;
    const age = p === 'p1' ? inputs.p1Age || 0 : inputs.p2Age || 0;
    if (acaCoverageEndsAtAge(inputs, p) <= Math.max(retire, age)) {
      out.push({ message: `${who} marked as covered by ${partner ? `${partner}'s` : 'your'} employer plan, but ${partner ? `${partner} stops` : 'you stop'} working no later than that, so there is never a year it applies. Check it in ${where}.`, cause: { field: `${p}CoveredByPartnerPlan`, name: 'partner-plan setting' } });
    }
  }
  return out;
}

/** Inputs that are abnormal, half-entered or can never act, each tagged with the Inputs
 *  section that owns the field so it can show beside it. */
function acaCapitalGainsInertWarning(inputs: FireInputs): string | null {
  if (!taxableYieldOn(inputs) || (inputs.acaCapitalGains || 0) <= 0) return null;
  return `The dividend estimate isn't used: the plan counts the dividend and interest yields set in ${inputsPath('balances')} instead.`;
}

export function getInputWarnings(inputs: FireInputs): InputWarning[] {
  const cy = calendarYear();
  const p1Age = inputs.p1BirthYear > 0 ? cy - inputs.p1BirthYear : inputs.p1Age;
  const p2Age = inputs.p2BirthYear > 0 ? cy - inputs.p2BirthYear : inputs.p2Age;
  const persons = personsOf(inputs);
  const out: InputWarning[] = [];

  for (const w of inertWindowWarnings(inputs, p1Age, p2Age)) out.push(...inputWarning(w.section, w.message, w.cause));
  for (const m of rothNothingToConvertWarnings(inputs, p1Age, p2Age)) out.push(...inputWarning('roth-strategy', m));
  for (const m of iraNothingToConvertWarnings(inputs)) out.push(...inputWarning('iras', m));
  out.push(...inputWarning('sepp', seppBreakWarning(inputs)));

  const halfPension = entriesInPlan(inputs, inputs.pensions).find((p) => p.monthlyAmount > 0 && p.startAge === 0);
  if (halfPension) {
    out.push(...inputWarning('pensions', `"${halfPension.label || 'A pension'}" has a monthly amount but no start age — it won't apply anywhere in the projection, so the plan leaves that income out. Add the age it begins in ${inputsPath('pensions')}.`));
  }
  const halfNqdc = persons.flatMap((p) => inputs[`${p}NqdcDeferrals`] || []).find(
    (d) => d.amount > 0 && d.payoutYear === 0,
  );
  if (halfNqdc) {
    out.push(...inputWarning('inherited', `"${halfNqdc.label || 'An NQDC deferral'}" has a deferred amount but no payout year — it won't apply anywhere in the projection. Add the year it's scheduled to pay out.`));
  }
  const halfInheritedIra = persons.flatMap((p) => inputs[`${p}InheritedIraEntries`] || []).find(
    (e) => e.balance > 0 && e.decedentDeathYear === 0,
  );
  if (halfInheritedIra) {
    out.push(...inputWarning('inherited', `"${halfInheritedIra.label || 'An inherited IRA'}" has a balance but no decedent's death year — it won't apply anywhere in the projection. Add the year the original owner died.`));
  }

  out.push(...inputWarning('aca', acaCapitalGainsInertWarning(inputs), { field: 'acaCapitalGains', name: 'dividend estimate' }));
  if ((inputs.vanguardRaiseCap || 0) < 0 || (inputs.vanguardCutCap || 0) < 0) {
    out.push(...inputWarning('spend-rule', 'A negative Vanguard cap is ignored and the default is used. Enter the size of the largest raise or cut as a positive percent: a 2.5% cut is 2.5, not −2.5.', (inputs.vanguardRaiseCap || 0) < 0 ? { field: 'vanguardRaiseCap', name: 'raise cap' } : { field: 'vanguardCutCap', name: 'cut cap' }));
  }
  out.push(...inputWarning('hsa', hsaOverContributionWarning(inputs)));
  out.push(...inputWarning('hsa', hsaQualifiedMedicalSpendWarning(inputs, 'p1', p1Age), { field: 'p1HSAQualifiedMedicalSpend', name: 'HSA medical spend' }));
  if (isP2Real(inputs)) out.push(...inputWarning('hsa', hsaQualifiedMedicalSpendWarning(inputs, 'p2', inputs.p2Age || 0), { field: 'p2HSAQualifiedMedicalSpend', name: 'HSA medical spend' }));
  for (const p of persons) out.push(...inputWarning('debts', debtWithoutPaymentWarning(inputs, p), { field: `${p}DebtMonthlyPayment`, name: 'debt payment' }));
  out.push(...inputWarning('vehicles', vehicleLoanWithoutPaymentWarning(inputs), { field: `${unpaidVehicle(inputs) ?? 'v1'}MonthlyPayment`, name: 'loan payment' }));
  for (const p of persons) out.push(...inputWarning('debts', debtRateWarning(inputs, p), { field: `${p}DebtRate`, name: 'debt rate' }));
  const vehicleRate = vehicleRateFinding(inputs);
  if (vehicleRate) out.push(...inputWarning('vehicles', vehicleRate.message, vehicleRate.cause));
  out.push(...inputWarning('spending', spendPhasesWarning(inputs), { field: 'spendPhases', name: 'spending phases' }));
  const home = homeInputsFinding(inputs);
  if (home) out.push(...inputWarning('home', home.message, home.cause));
  out.push(...inputWarning('long-term-care', longTermCareWithoutTimingWarning(inputs)));
  out.push(...inputWarning('windfalls', windfallWithoutAgeWarning(inputs)));
  for (const msg of lifeExpenseWarnings(inputs, p1Age, p2Age)) out.push(...inputWarning('life-expenses', msg));
  if (isP2Real(inputs)) for (const p of persons) out.push(...inputWarning('life-insurance', lifeInsuranceEndedWarning(inputs, p, p === 'p1' ? p1Age : p2Age), { field: `${p}LifeInsEndAge`, name: 'cover end age' }));
  for (const p of persons) out.push(...inputWarning('self-employed-plans', selfEmployedPlanWithoutEarningsWarning(inputs, p), { field: `${p}NetSEEarnings`, name: 'self-employment earnings' }));
  for (const p of persons) out.push(...inputWarning('workplace', contributionWarning(inputs, p), { field: `${p}ContribRate`, name: 'contribution rate' }));
  for (const p of persons) out.push(...inputWarning('wages', salaryGrowthWarning(inputs, p), { field: `${p}SalaryGrowth`, name: 'salary growth' }));
  for (const p of persons) out.push(...inputWarning('wages', noEarnedIncomeWarning(inputs, p), { field: `${p}Salary`, name: 'salary' }));
  const assumptions = assumptionsFinding(inputs);
  if (assumptions) out.push(...inputWarning('assumptions', assumptions.message, assumptions.cause));
  out.push(...inputWarning('filing', stateTaxUnchosenWarning(inputs), { field: 'stateTaxSelection', name: 'state' }));
  out.push(...inputWarning('filing', stateMoveInertWarning(inputs), { field: 'stateMoveAge', name: 'move age' }));
  out.push(...inputWarning('filing', headOfHouseholdWithoutDependentWarning(inputs), { field: 'filingStatus', name: 'filing status' }));
  const sepp = seppFinding(inputs);
  if (sepp) out.push(...inputWarning('sepp', sepp.message, sepp.cause));
  for (const p of persons) out.push(...inputWarning('social-security', claimAgeWarning(inputs, p), { field: `${p}SSAge`, name: 'claiming age' }));
  for (const msg of earningsTestWarnings(inputs)) out.push(...inputWarning('social-security', msg));
  for (const f of acaInputWarnings(inputs)) out.push(...inputWarning('aca', f.message, f.cause));
  for (const f of partnerCoverageWarnings(inputs)) out.push(...inputWarning('healthcare', f.message, f.cause));
  return out;
}

/** A claiming age Social Security doesn't allow, which the plan still pays from: too early below 62, benefits left out
 *  past 70. A blank age is planGaps' business, and one already behind the person changes nothing they can act on. */
function claimAgeWarning(inputs: FireInputs, p: Person): string | null {
  const claim = Number(inputs[`${p}SSAge`]) || 0;
  if (!(inputs[`${p}SS`] > 0) || claim <= 0) return null;
  const birthYear = inputs[`${p}BirthYear`];
  const age = birthYear > 0 ? calendarYear() - birthYear : inputs[`${p}Age`] || 0;
  const whose = `${inputs[`${p}Name`] || (p === 'p1' ? 'Person 1' : 'Person 2')}'s claiming age is ${claim}.`;
  if (claim < SS_EARLIEST_CLAIM_AGE && age < SS_EARLIEST_CLAIM_AGE) {
    return `${whose} Social Security retirement benefits can't start before ${SS_EARLIEST_CLAIM_AGE}, so the plan counts them too early.`;
  }
  if (claim > SS_LATEST_CLAIM_AGE && age < claim) {
    const years = claim - Math.max(SS_LATEST_CLAIM_AGE, age);
    return `${whose} Benefits stop growing at ${SS_LATEST_CLAIM_AGE}, so the plan leaves out ${years} ${years === 1 ? 'year' : 'years'} of them.`;
  }
  return null;
}

/** An early Social Security claim made while still earning above the retirement earnings-test limit: the projection
 *  withholds part of the benefit, so say how much and when. Silent unless the projection actually withheld something. */
export function earningsTestWarnings(inputs: FireInputs): string[] {
  const claimsEarly = personsOf(inputs).filter((p) => {
    const claim = Number(inputs[`${p}SSAge`]) || 0;
    const benefit = Number(inputs[`${p}SS`]) || 0;
    return benefit > 0 && claim >= 62 && claim < fraFor(inputs, p);
  });
  if (claimsEarly.length === 0) return [];
  const rows = calcProjection(inputs);
  const out: string[] = [];
  for (const p of claimsEarly) {
    const withheldRows = rows.filter((r) => (p === 'p1' ? r.p1ssWithheld : r.p2ssWithheld) > 0);
    if (withheldRows.length === 0) continue;
    const ageOf = (r: (typeof rows)[number]) => (p === 'p1' ? r.p1age : r.p2age);
    const total = withheldRows.reduce((s, r) => s + (p === 'p1' ? r.p1ssWithheld : r.p2ssWithheld), 0);
    const earned = Math.max(...withheldRows.map((r) => (p === 'p1' ? r.p1TestEarnings : r.p2TestEarnings)));
    const lastAge = Math.max(...withheldRows.map(ageOf));
    const prefix = isP2Real(inputs) ? `${inputs[`${p}Name`] || (p === 'p1' ? 'You' : 'Your partner')}: ` : '';
    const fra = fraFor(inputs, p);
    const fraMonths = Math.round((fra - Math.floor(fra)) * 12);
    const fraText = fraMonths > 0 ? `${Math.floor(fra)} and ${fraMonths} months` : `${Math.floor(fra)}`;
    out.push(
      `${prefix}Claiming Social Security at ${inputs[`${p}SSAge`]}, before full retirement age (${fraText}), while still earning about ${fmtK(earned)} a year through age ${lastAge} means ${fmtK(total)} of benefits are withheld: $1 for every $2 earned above ${fmtK(inputs.ssEarningsTestLower)}. The withheld months are credited back as a higher benefit at full retirement age.`,
    );
  }
  return out;
}

const GAP_IMPLICATION = {
  ss: 'No Social Security understates retirement income, so the portfolio is asked to fund years a benefit would cover.',
  claimAge: 'A benefit with no claiming age is paid from the first projection year, overstating income before it would really start.',
  healthcare: 'No healthcare cost understates retirement spending, so the plan looks safer than it is.',
};

export function gapItemText(item: GapItem): string {
  if (item.sectionId === 'social-security') return item.claimingAgeOnly ? 'a Social Security claiming age' : 'Social Security';
  const halves = [item.acaMissing && `ACA premium before ${MEDICARE_ELIGIBLE_AGE}`, item.medicareMissing && 'Medicare'].filter(Boolean);
  return `healthcare costs (${halves.join(', ')})`;
}

export function gapItemImplication(item: GapItem): string {
  if (item.sectionId === 'healthcare') return GAP_IMPLICATION.healthcare;
  return item.claimingAgeOnly ? GAP_IMPLICATION.claimAge : GAP_IMPLICATION.ss;
}

function gapMessage(gaps: PersonGaps[]): string {
  const items = gaps.flatMap((g) => g.items);
  const implications = [
    items.some((i) => i.sectionId === 'social-security' && !i.claimingAgeOnly) && GAP_IMPLICATION.ss,
    items.some((i) => i.sectionId === 'social-security' && i.claimingAgeOnly) && GAP_IMPLICATION.claimAge,
    items.some((i) => i.sectionId === 'healthcare') && GAP_IMPLICATION.healthcare,
  ].filter(Boolean);
  const people = gaps.map((g) => `${g.name}: ${g.items.map(gapItemText).join(' and ')}`).join('; ');
  return `Still blank — ${people}. ${implications.join(' ')}`;
}

function gapWarning(inputs: FireInputs, dismissed: SsDismissed): PlanWarning | null {
  const gaps = personsWithGaps(inputs, dismissed);
  const first = firstMissingSection(gaps);
  if (!first) return null;
  return {
    message: gapMessage(gaps),
    action: {
      label: first === 'social-security' ? 'Add Social Security →' : 'Add healthcare costs →',
      tab: 'inputs',
      section: first,
    },
  };
}

const pctOf = (x: number): number => Math.round(x * 100);

/** Plan-level problems read off the whole plan rather than a single field: missing or
 *  outcome-level findings the Dashboard surfaces, plus every input warning so a bad entry in
 *  a collapsed section still shows up. Quiet (empty) when nothing is wrong. */
export function getPlanAlerts(
  inputs: FireInputs,
  extra: { mc?: MonteCarloResult | null; mcPending?: boolean; ssDismissed?: SsDismissed; earliestFire?: EarliestFireResult | null; hasCheckIns?: boolean } = {},
): PlanWarning[] {
  const out: PlanWarning[] = [];
  const cy = calendarYear();
  if (DEFAULTS_VINTAGE < cy) {
    out.push({
      message: `It's ${cy}, but this version of Corollary carries ${DEFAULTS_VINTAGE} tax figures — the plan still uses ${DEFAULTS_VINTAGE} IRS limits, brackets and thresholds.`,
      command: { label: 'Check for updates', run: 'checkForUpdates' },
    });
  }
  const stale = staleBalancesWarning(inputs, extra.hasCheckIns);
  if (stale) out.push(stale);
  const gap = gapWarning(inputs, extra.ssDismissed ?? { p1: false, p2: false });
  if (gap) out.push(gap);

  if (!inputs.annualSpend || !inputs.swr) {
    out.push({
      message: 'Set your retirement spend and withdrawal rate. Your FIRE target, and everything after it, depends on those two values.',
      action: { label: inputs.annualSpend ? 'Change withdrawal rate →' : 'Change retirement spend →', tab: 'inputs', section: 'spending', field: inputs.annualSpend ? 'swr' : 'annualSpend' },
    });
  } else if (inputs.p1RetireAge > 0) {
    const { mc, earliestFire } = extra;
    const earliestFIRE = earliestFire?.age ?? null;
    const showEarliest = !!earliestFire && earliestFIRE !== null && earliestFIRE > inputs.p1RetireAge && !(earliestFire.plannedRate !== null && earliestFire.plannedRate >= earliestFire.threshold);
    // Once P1 has retired nothing searches for a later age (working again is never modelled): the plan is short or it is not.
    if (earliestFire?.retired) {
      if (earliestFire.plannedRate !== null && earliestFire.plannedRate < earliestFire.threshold) {
        out.push({
          message: `You have retired, and ${fmtSuccess(earliestFire.plannedRate)} of simulated markets leave you ${(inputs.bequestTarget || 0) > 0 ? `at or above ${fmt$(inputs.bequestTarget)} (your bequest target)` : 'with money left'} at the end of the plan — below the ${pctOf(earliestFire.threshold)}% bar.`,
          action: { label: 'Open Inputs →', tab: 'inputs', section: 'spending' },
        });
      }
    } else if (mc && mc.successRate < MC_CAUTION_THRESHOLD && !showEarliest) {
      out.push({
        message: `Your plan success rate is ${fmtSuccess(mc.successRate)}. In ${fmtWholePct(1 - mc.successRate)} of simulated markets the money runs out before life expectancy.`,
        action: { label: 'Check Sequence Risk →', tab: 'sequence' },
      });
    }
    if (earliestFire && earliestFIRE !== null && showEarliest) {
      const diff = earliestFIRE - inputs.p1RetireAge;
      const bar = pctOf(earliestFire.threshold);
      const planned = earliestFire.plannedRate !== null
        ? `At your planned retirement of ${inputs.p1RetireAge}, ${fmtSuccess(earliestFire.plannedRate)} of simulated markets leave you ${(inputs.bequestTarget || 0) > 0 ? `at or above ${fmt$(inputs.bequestTarget)} (your bequest target)` : 'with money left'} at the end — below the ${bar}% bar.`
        : `Your plan at ${inputs.p1RetireAge} falls short of the ${bar}% success bar.`;
      out.push({
        message: `${planned} You can retire at ${earliestFIRE}, where ${fmtSuccess(earliestFire.successRate ?? 0)} do, ${diff} year${diff !== 1 ? 's' : ''} after your plan.`,
        action: { label: 'See What-If Scenarios →', tab: 'scenarios' },
      });
    }
    const proj = calcProjection(inputs);
    const retRow = retirementRow(proj, inputs.p1RetireAge);
    const fn = retRow.fireTarget;
    const retFundedPct = retRow.pctFunded;
    // The success rate is the verdict, so a plan that clears its bar shows no funding warning. Held while that rate is
    // still running; when there is none to wait for (the run failed, or there is nothing to simulate) the warning stands.
    const successRate = mc?.successRate ?? earliestFire?.plannedRate ?? null;
    const belowBar = successRate !== null ? successRate < MC_OK_THRESHOLD : !extra.mcPending;
    if (fn > 0 && retFundedPct < FUNDED_FRACTION_OK && belowBar) {
      const target = `That is ${fmtWholePct(retFundedPct)} of the ${fmtApprox(fn)} FIRE target ${BEFORE_SS}, ${atRate(inputs)}.`;
      out.push({
        message: p1HasRetired(inputs)
          ? `Your portfolio today is ${fmtK(retRow.combined)}. ${target}`
          : `Your projected portfolio at retirement (age ${inputs.p1RetireAge}) is ${fmtApprox(retRow.combined)}. ${target}`,
        action: { label: 'See FIRE Summary →', tab: 'fire' },
      });
    }
  }

  if (inputs.swr > SWR_CAUTION) {
    out.push({
      message: `Your withdrawal rate is ${((inputs.swr || 0) * 100).toFixed(1)}% — above the ${(SWR_CAUTION * 100).toFixed(1)}% caution level. At this level plans fail in a larger share of historical sequences.`,
      action: { label: 'Change withdrawal rate →', tab: 'inputs', section: 'spending', field: 'swr' },
    });
  }

  const penalties = inputs.p1RetireAge > 0 && !seppIsOn(inputs) ? projectedPenalties(inputs) : 0;
  if (penalties >= 1) {
    out.push({
      message: `Your plan takes money out of retirement accounts early and pays about ${fmtK(penalties)} in early-withdrawal penalties over the years (${pctOf(EARLY_WITHDRAWAL_PENALTY)}% on pre-tax money before 59½, ${pctOf(HSA_EARLY_WITHDRAWAL_PENALTY)}% on non-medical HSA money before 65), on top of income tax. A 72(t) SEPP election, an IRA exception, or the Rule of 55 toggle for the 401(k) of an employer you leave in or after the year you turn 55 can avoid some of it.`,
      action: { label: 'See Early Withdrawal Penalties →', tab: 'earlywithdrawal' },
    });
  }

  const shortfall = payShortfallWarning(inputs);
  if (shortfall) out.push(shortfall);

  // Beside a working partner's pay, a retired person's Social Security and other income pay for the year too.
  const pay = calcCashFlow(inputs).householdGross
  const grossIncome = pay > 0 && (p1HasRetired(inputs) || p2HasRetired(inputs)) ? retiredCashFlow(inputs, calcProjection(inputs)[0]).totalIncome : pay
  if (grossIncome > 0 && (inputs.currentAnnualSpend || 0) / grossIncome > SPEND_INCOME_RATIO_HIGH) {
    out.push({
      message: `Your spending is consuming over ${pctOf(SPEND_INCOME_RATIO_HIGH)}% of gross income. That leaves limited room for savings.`,
      action: { label: 'Open Cash Flow →', tab: 'cashflow' },
    });
  }

  if (isAllPreTax(inputs)) {
    out.push({
      message: 'All your savings are in pre-tax accounts, so every dollar withdrawn in retirement is taxable ordinary income with no Roth bucket to draw from.',
      action: { label: 'Explore Roth Ladder →', tab: 'roth' },
    });
  }

  out.push(...getInputWarnings(inputs));

  return out.map((w) => (w.action?.tab && !isTabEnabled(w.action.tab) ? { ...w, action: undefined } : w));
}

/** Balances last entered or confirmed in an earlier year than the plan starts in. They are updated in the check-in form, which
 *  also starts tracking the first time; inherited IRAs, which check-ins leave out, are updated on Inputs. */
export function staleBalancesWarning(inputs: FireInputs, hasCheckIns = false): PlanWarning | null {
  const from = inputs.balancesYear;
  const start = yearOf(inputs);
  if (!from || from >= start || !hasBalances(inputs)) return null;
  const held = balancesFromPlan(inputs);
  const onScreen = getSection('balances')!.person.flatMap((e) => PERSON_PREFIXES.map((p) => personKey(p, e.key)));
  const field = onScreen.find((k) => k in held) ?? ((inputs.p1InheritedIraEntries ?? []).length > 0 ? 'p1InheritedIraEntries' : 'p2InheritedIraEntries');
  const flows = everyoneRetired(inputs) ? 'withdrawals and growth'
    : p1HasRetired(inputs) || p2HasRetired(inputs) ? 'saving, withdrawals and growth' : 'saving and growth';
  return {
    message: `Your account balances are from ${from}, but the plan starts in ${start} and treats them as today's. Any ${flows} since then is missing from every result.`,
    action: Object.keys(held).length > 0 && isTabEnabled('networth')
      ? { label: hasCheckIns ? 'Open check-ins →' : 'Update balances →', tab: 'networth', section: CHECK_INS_TARGET }
      : { label: 'Update balances →', tab: 'inputs', section: keyHome(field)?.sectionId ?? 'balances', field },
    command: { label: 'Balances are still correct', run: 'confirmBalances' },
  };
}

/** Years in which everyone is still working and nobody is on a break: the projection takes a shortfall out of savings in
 *  every other year, but in these it assumes the costs and the planned contributions are met. */
export function payShortfallWarning(inputs: FireInputs): PlanWarning | null {
  const thisYear = calcCashFlow(inputs).savingsGap;
  const short = calcProjection(inputs).slice(1).filter((r) =>
    !r.p1ret && (inputs.p2Enabled === 0 || !r.p2ret) && r.savingsGap >= SAVINGS_GAP_MIN && !personsOf(inputs).some((p) =>
      isOnBreakAt(p === 'p1' ? r.p1age : r.p2age, breakStartOf(inputs, p), inputs[`${p}BreakEndAge`])));
  const now = thisYear >= SAVINGS_GAP_MIN;
  const later = short.reduce((sum, r) => sum + r.savingsGap, 0) >= SAVINGS_GAP_LATER_MIN ? short : [];
  if (!now && later.length === 0) return null;
  const worst = later.reduce((a, r) => (r.savingsGap > a.savingsGap ? r : a), later[0]);
  const costs = 'taxes, housing, spending, debts and planned contributions';
  const years = `${later.length} ${now ? 'later ' : ''}working year${later.length === 1 ? '' : 's'}`;
  const most = later.length ? `${later.length === 1 ? 'by' : 'by up to'} ${fmtK(worst.savingsGap)} (${worst.year})` : '';
  const what = now
    ? `This year's pay falls ${fmtK(thisYear)} short of ${costs}.${later.length ? ` It also falls short in ${years}, ${most}.` : ''}`
    : `Pay falls short of ${costs} in ${years}, ${most}.`;
  return {
    message: `${what} The projection does not take the shortfall out of your savings, so the plan looks better than it is.`,
    action: { label: 'Open Cash Flow →', tab: 'cashflow' },
  };
}

export interface CompareSide {
  name: string;
  outcome: ScenarioResult;
}

/** One scenario running out of money by 90 (or by the plan's last year, when it ends sooner) while the other still holds some. */
export function getCompareWarning(a: CompareSide, b: CompareSide): PlanWarning | null {
  const at90A = a.outcome.portfolioAt90;
  const at90B = b.outcome.portfolioAt90;
  if (at90A <= 0 === at90B <= 0) return null;
  const depletes = at90A <= 0 ? a : b;
  const survives = at90A <= 0 ? b : a;
  return {
    message: `${depletes.name} has run out of money by age ${depletes.outcome.at90Age}, while ${survives.name} still holds ${fmtK(survives.outcome.portfolioAt90)} at ${survives.outcome.at90Age}.`,
  };
}

/** What the wizard already knows is blank on purpose: "no Social Security benefit" and the groups skipped on its last step. */
export interface SetupSkips {
  ssDismissed: SsDismissed;
  skipped: ReadonlySet<GapSectionId>;
}

/** What a Setup Wizard step still needs before the plan means anything, or null. Asked once, when the user presses Next:
 *  a step may be left blank on purpose, so it never blocks. */
export function getSetupMissing(stepId: string, inputs: FireInputs, skips?: SetupSkips): string | null {
  switch (stepId) {
    case 'about-you': {
      const blanks = personsOf(inputs).flatMap((p) => {
        const missing = [
          ...(inputs[`${p}BirthYear`] > 0 ? [] : ['birth year']),
          ...(inputs[`${p}RetireAge`] > 0 ? [] : ['retirement age']),
        ];
        const name = inputs[`${p}Name`] || (p === 'p1' ? 'Person 1' : 'Person 2');
        return missing.length ? [`${name}'s ${missing.join(' and ')}`] : [];
      });
      if (!blanks.length) {
        const early = personsOf(inputs).find((p) => inputs[`${p}RetireAge`] <= inputs[`${p}Age`] && inputs[`${p}Age`] < EARLY_WITHDRAWAL_AGE);
        if (!early) return null;
        return `${personLabel(inputs, early)} is ${inputs[`${early}Age`]} and the retirement age is ${inputs[`${early}RetireAge`]}, so the plan treats them as already retired, with no more pay or contributions.`;
      }
      const partnerOnly = blanks.length === 1 && inputs.p1BirthYear > 0 && inputs.p1RetireAge > 0;
      return `Still blank: ${blanks.join(', and ')}. The projection counts the years from one to the other.${partnerOnly ? ' Planning on your own? Turn the partner off above.' : ''}`;
    }
    case 'your-income':
      if (everyoneRetired(inputs) || personsOf(inputs).some((p) => inputs[`${p}Salary`] > 0 || (inputs[`${p}NetSEEarnings`] || 0) > 0)) return null;
      return 'No salary entered. Without one the plan has nothing to save from until retirement.';
    case 'your-savings':
      if (personsOf(inputs).some((p) => sumAllAccounts(inputs, p) > 0)) return null;
      return 'Every balance is blank, so the plan starts from $0. Rough numbers are fine if you have any savings.';
    case 'retirement-target':
      if (isStateTaxChosen(inputs.stateTaxSelection)) return null;
      return `No state chosen, so the plan uses a flat ${fmtPct(inputs.stateTaxRate || 0)} state tax rate. You can pick your state later in ${inputsPath('filing')}.`;
    case 'benefits': {
      const gaps = personsWithGaps(inputs, skips?.ssDismissed ?? { p1: false, p2: false })
        .map((g) => ({ ...g, items: g.items.filter((i) => !skips?.skipped.has(i.sectionId)) }))
        .filter((g) => g.items.length > 0);
      return gaps.length > 0 ? gapMessage(gaps) : null;
    }
    default:
      return null;
  }
}

/** Setup-wizard per-step validation, keyed by the step's warningKey. */
export function getSetupWarning(warningKey: string, inputs: FireInputs): string | null {
  switch (warningKey) {
    case 'about-you': {
      if (inputs.p1Age > 100) {
        return `Your birth year puts you at age ${inputs.p1Age} — double-check the year you entered.`;
      }
      if (
        inputs.p1LifeExp > 0 &&
        inputs.p1RetireAge > 0 &&
        inputs.p1LifeExp <= inputs.p1RetireAge
      ) {
        return `Life expectancy (${inputs.p1LifeExp}) should be beyond your retirement age (${inputs.p1RetireAge}) — otherwise there are no retirement years to fund.`;
      }
      return null;
    }

    case 'savings': {
      if (sumAllAccounts(inputs, 'p1') === 0 && inputs.p1Salary > 0 && inputs.p1Age >= ZERO_BALANCES_CHECK_AGE) {
        return 'All balances are at $0. If you have retirement or brokerage accounts, even ballpark numbers beat blanks — the projection compounds from whatever you enter here.';
      }
      for (const p of personsOf(inputs)) {
        const contribution = contributionWarning(inputs, p);
        if (contribution) return contribution;
      }
      const savingsRate = computeSavingsRate(inputs);
      if (inputs.p1Salary > 0 && savingsRate < SAVINGS_RATE_LOW && !everyoneRetired(inputs)) {
        return `Your savings rate is around ${Math.round(savingsRate * 100)}% — below ${Math.round(SAVINGS_RATE_LOW * 100)}% tends to push FIRE timelines out significantly. Even a few extra percentage points now compresses the timeline more than most people expect.`;
      }
      return null;
    }

    case 'fire-target': {
      if ((inputs.swr || 0) > SWR_WIZARD_HIGH) {
        return `A ${(inputs.swr * 100).toFixed(1)}% withdrawal rate is well above the 4% rule — at that level, plans fail in a large share of historical sequences. Consider 4% or lower for the baseline.`;
      }
      return null;
    }

    case 'benefits': {
      for (const p of personsOf(inputs)) {
        const claimAge = claimAgeWarning(inputs, p);
        if (claimAge) return claimAge;
      }
      return null;
    }

    default:
      return null;
  }
}
