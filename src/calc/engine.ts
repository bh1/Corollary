// Re-export barrel — all tab imports continue to work unchanged.
export { RMD_TABLE, rmdDivisor, rmdStartAge, SEPP_SINGLE_LIFE_TABLE, singleLifeExpectancy }             from './rmd.js'
export { withAgedDeductions, isRetiredAt, stateMoveIndex, withStateAt, agedStdDeductionAddl, seniorDeductionAmount, calcFederalIncomeTax, calcLTCGTax, calcFICA, taxableYieldRates, taxableYieldOn, gainHarvestOn, calcSETax, seCompensation, additionalMedicareOnSE, qbiDeduction, calcFederalIncomeTaxWithQbi, calcEffectiveTaxRate, calcEffectiveTaxRateParts, calcRetirementTaxRate, calcRetirementTaxRateParts, calcStateIncomeTax, withDerivedTaxRates, calcTaxableSocialSecurity, calcNIIT,
         getP1RSUGrants, getP2RSUGrants, currentRSUIncome, activeRSU, grossIncome, breakStartOf, lifeInsBenefitOf, lifeInsEndAgeOf, lifeInsPayoutAt }           from './tax.js'
export type { EarningsContext, TaxRateParts }                                                             from './tax.js'
export { calcIRMAASurcharge }                                                               from './irmaa.js'
export { calcSEPPAmortization, calcSEPPRMD, seppPaymentYears }                              from './sepp.js'
export { fireNum, grossFireNum, TIER_SPEND, conservativeSwr, fireTargetToday, realRet, inflationRate, nominalReturn, coastFIRE,
         calcBridgeAdjustedFireTarget, fireTargetForYear, fireTargetParts, fireNumParts, healthcareGrowthAt,
         retirementIndex, retirementRow, openingRow,
         coastTargetAt, planCoastFIRE, coastCrossing, retirementDrawPreSS, annualNeedPreSS, emergencyFund, rowAtAge, needAfterSS, survivorSpendOf }                                      from './fire.js'
export type { FireTargetParts, FireNumParts } from './fire.js'
export { annualDebtPayment, debtPayoffYears, totalInterestCost, monthlyMortgagePayment,
         mortgagePayoffMonths, mortgageBalance, totalMortgageInterest, homeParts, homeSaleAge, homeStartAge, hasHome, ownedHomeLoan, homeLoanTerms, retirementHousing, pmiPaymentCount }                   from './debt.js'
export { calcACASubsidy, acaContribCapPct, acaSubsidyEligible, medicaidEligibleAt, medicaidMagiLimit, form8962FplPct, acaNetPremiumForMagi, acaBenchmarkShare, acaScaleAt, calcFPL,
         acaAgeFactor, acaBenchmarkAtAge, acaHouseholdSizeFor, acaHouseholdSizeOf, acaCoverageEndsAtAge, acaFirstYearIndex, acaStateCodeOf, partnerPlanCanCover, acaSuggest, acaHeadline, acaMagiIsManual } from './aca.js'
export type { AcaSuggestion } from './aca.js'
export { calcCashFlow, buildCashFlowSankey, retiredCashFlow, buildRetiredSankey, contributionParts }                                                from './cashflow.js'
export type { RetirementHousingStage }                                                       from './debt.js'
export type { CashFlowSankeyModel, CashFlowSankeyNode, CashFlowSankeyLink }                 from './cashflow.js'
export { calcNetWorth }                                                                     from './networth.js'
export { getSpendPhases, withScaledSpend, effectiveSpendForAge, getLifeExpenses, calcProjection,
         steadyStateNetDraw, steadyStateRow, legacySpendPhases, legacyLifeExpenses, getLongTermCareEvents, longTermCareCostIn,
         getPensions, pensionAnnualAmount, getWindfalls,
         getP1NqdcDeferrals, getP2NqdcDeferrals, nqdcPaymentForYear }                        from './projection.js'
export { eff401kLimit }                                                                     from './contributions.js'
export { getP1InheritedIraEntries, getP2InheritedIraEntries, inheritedIraInitialDivisor,
         inheritedIraDistributionForYear }                                                  from './inheritedIra.js'
export type { InheritedIraYearResult }                                                      from './inheritedIra.js'
export { potAt, potTotal, walkPot, type Pot }                                                                                                  from './pot.js'
export { calcMonteCarlo, calcMonteCarloRate, spendRulePath, type RulePathRow }                                                                 from './montecarlo.js'
export { guardrailBands, guardrailStep, splitDraw, flexedDraw, clampSpendMultiplier, SPEND_RULES, SPEND_RULE_NAMES, selectedSpendRuleId, withSpendRule, vanguardCap, type SpendRuleId } from './spending.js'
export type { GuardrailBands, GuardrailSignal, DrawSplit }                                  from './spending.js'
export { alignedRetirement, openRetireAges, everyoneRetired, p1HasRetired, p2HasRetired, bisectEarliestAge, calcEarliestFIRE, calcEarliestFIREMC, calcSpectrumEarliestFIRE, calcSpectrumTier, calcScenarios, earliestSearchHorizon }     from './analysis.js'
export { calcSensitivity, calcSensitivityDriver, sensitivityBaseline, assembleSensitivity, SENSITIVITY_DRIVER_IDS, SENSITIVITY_DRIVER_LABELS } from './sensitivity.js'
export { survivorScenario, survivorTrajectory, survivorDeathAges, survivorPortfolioAt, survivorYear, pretaxShare }           from './survivor.js'
export { calcFRA, calcSurvivorFRA, survivorBenefitFactor, survivorSSBenefit, survivorSSParts, survivorSSSchedule, survivorSSAt,
         ownBenefitFactor, rescaleSSBenefit, estimatePIA, spousalBenefitFactor, spousalSSBenefit,
         householdSSBenefits, claimedSSBenefit, fraFor, earliestOpenClaim, ssClaimSweep, ssPIAParts, optimalClaimRow,
         ssCutFactor, ssSteadyCutFactor, earningsTestWithheld, earningsTestYear }                                         from './ss.js'
export { diffInputs, blendInputs, attribute, attributionMetrics, depletionAge, ATTRIBUTION_IGNORED_KEYS }                 from './attribution.js'
export type { AttributionGroup, GroupOf, Contribution, Attribution, AttributeOptions, AttributionMetric, AttributionMetricId } from './attribution.js'
export { baselineData, compareCheckIn, headlineResults, resultsInYear, plannedSpend, nominalTotal, inflationSince, toBaselineDollars, yearsSinceBaseline } from './checkIns.js'
export type { CheckInComparison }                                                         from './checkIns.js'
export { ssClaimSweepForPlan }                                                                                            from './ssSweep.js'
export type { SSPartner, SSClaimRow, SurvivorSSSchedule }                                   from './ss.js'
export { solveRothConversionFill, rothLadder, rothFillTarget, rothConverters, rothWindowText, conversionAges, allocateRothConversion }                                                          from './roth.js'
export { bracketCeiling, drawOrderLabel, rothStrategyVariants, drawOrderVariants, strategyGuard, strategyOutcome, pretaxBalanceOf, afterTaxWealth, wealthLeader, strategyVerdict, columnLeader, dollarMargin, SUCCESS_MARGIN } from './strategies.js'
export type { StrategyId, StrategyVariant, StrategyOutcome, ScoredStrategy, FilledBracket, StrategyGuard } from './strategies.js'
export { CANDIDATE_KEYS, applyCandidate, ssClaimAges, ssClaimSet, retireAgeRange, retireSet, ssOptions, drawOptions, rothWindowOptions, rothOptions, needsEarlyAccess, seppSet, seppOptions } from './optimizer/space.js'
export type { Candidate, CandidateKey, CandidateSet } from './optimizer/space.js'
export { evaluateCandidate, DEFAULT_HEIR_RATE } from './optimizer/evaluate.js'
export type { Evaluation, EvaluateOptions, SeppBreach } from './optimizer/evaluate.js'
export { stressReplay, sequenceStress, retireShift, shiftedSet, claimsDiffer, lifeExpectancyShift, STRESS_GROWTH, LIFE_SHIFTS } from './optimizer/robustness.js'
export type { LifeShiftResult } from './optimizer/robustness.js'
export { earliestRetirement, maxSpending, spendSet, createSearch, gridAt, bestAt, eligible, rankScored, normalizeSet, optimize, optimizeSteps, pickWinner, SEARCH_EVAL_CAP, EXPAND_TOP, STAGE1_PATHS, CONFIRM_TOP, SPEND_RESOLUTION } from './optimizer/search.js'
export type { BestAtAge, EarliestResult, SpendResult, Problem, Scored, Search, SearchOptions, Objective, OptimizeOptions, OptimizeResult, Confirmed, LossReason, ReproRecord } from './optimizer/search.js'
export { explainResult, explainSteps, SETTING_GROUPS } from './optimizer/explain.js'
export { createMeter, runSteps, runStepsAsync, runTask } from './optimizer/tasks.js'
export type { Meter, OptimizeProgress, OptimizerStage, Steps, Task, TaskResult } from './optimizer/tasks.js'
export type { Explanation, Robustness, SettingGroupId, ExplainOptions } from './optimizer/explain.js'
export { traditionalIraRoom, tradIraContributionSplit, applyTradIraConversion,
         tradIraDeductionRoom, iraEarlyWithdrawalExemptAmount }                              from './ira.js'
export type { TradIraContributionSplit, TradIraConversionResult, IraDeductionBand }          from './ira.js'
export { ACCOUNT_KINDS, ALL_ACCOUNT_KINDS, drawContextMembers, drawByContext, accountBalance,
         accountBalancesFor, sumAllAccounts, sumInvestableAccounts, balanceFieldKey, rmdApplicableKinds, groupByRmdFamily,
         isAggregatingRmdFamily, computeRmdAmount, requiredRmdByKind, isEarlyWithdrawalPenaltyExempt,
         earlyWithdrawalPenaltyRate, routeIncome }                                           from './accounts.js'
export type { AccountKind, DrawContext, RmdFamily, AccountBalances, AccountKindMeta, DrawMember,
         KindAmount, IncomeRouting }                                                         from './accounts.js'
