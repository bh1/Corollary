import type { StateCode, StateTaxFigures } from '../types/index'

export const STATE_TAX_TABLE_YEAR = 2026

export interface StateTaxRow {
  name: string
  taxYear: number
  sourceUrl: string
  ratesSourceUrl: string
  /** The page backing a credit that `ratesSourceUrl` does not */
  creditSourceUrl?: string
  unverified: boolean
  figures: StateTaxFigures
}

/**
 * Built from Tax Foundation's 2026 state income tax table, then cross-checked row by row against
 * the state's own revenue department, statute or session law, which wins where they differ (and
 * sets `taxYear` when the state has only published an earlier year). `ratesSourceUrl` is the
 * state document that backs the brackets and deduction (NM: a mirror of the state's rate history,
 * its own copy is not fetchable). `sourceUrl` is
 * the state page that backs the Social Security flag (WA: its capital-gains-only page, since it
 * has no wage tax). Deductions combine the standard deduction and personal exemption; a credit-form
 * exemption is a `credit` on the schedule (AR, CA, DE, NE, OR, UT), taken off the bracket tax and floored at 0, with
 * UT's income phase-out and OR's income cap and federal-tax subtraction. `deductionPhaseOut` (CT, SC, WI)
 * shrinks the deduction as income rises; WI's `floor` is its exemptions, which do not shrink. AR's 13.7% band is
 * not a rate in its law: it reproduces the bracket adjustment that takes back the lower brackets, $10 of tax for
 * each $100, between $94,700 and $97,573. `retirementExclusion` (AR, DE, GA, IA, IL, MI, MS, NY, PA, WI) is the pension, IRA and 401(k)
 * distributions the state leaves out of income, from the age that opens it, up to `perPerson` each when set.
 * Rows for states that start from the federal standard deduction set `usesFederalStdDeduction`,
 * and the engine then ignores `deduction` (and any credit-form exemption, e.g. IA's).
 * Recapture elsewhere, low-income tables and the flat $332 Ohio adds once income passes
 * its zero band are ignored. `unverified` marks a row with a figure that could not be confirmed
 * against a fetched source.
 */
export const STATE_INCOME_TAX_TABLE: Record<StateCode, StateTaxRow> = {
  AK: {
    name: 'Alaska', taxYear: 2026, sourceUrl: 'https://tax.alaska.gov/', ratesSourceUrl: 'https://tax.alaska.gov/', unverified: false,
    figures: {
      mfj: { brackets: [], deduction: 0 },
      single: { brackets: [], deduction: 0 },
      usesFederalStdDeduction: false, taxesSocialSecurity: false,
    },
  },
  AL: {
    name: 'Alabama', taxYear: 2026, sourceUrl: 'https://www.revenue.alabama.gov/individual-corporate/income-exempt-from-alabama-income-taxation/', ratesSourceUrl: 'https://www.revenue.alabama.gov/faqs/what-is-alabamas-individual-income-tax-rate/', unverified: false,
    figures: {
      mfj: { brackets: [{ over: 0, rate: 0.02 }, { over: 1_000, rate: 0.04 }, { over: 6_000, rate: 0.05 }], deduction: 11_500 },
      single: { brackets: [{ over: 0, rate: 0.02 }, { over: 500, rate: 0.04 }, { over: 3_000, rate: 0.05 }], deduction: 4_500 },
      usesFederalStdDeduction: false, taxesSocialSecurity: false,
    },
  },
  AR: {
    name: 'Arkansas', taxYear: 2026, sourceUrl: 'https://www.dfa.arkansas.gov/wp-content/uploads/2025_AR1000F_and_AR1000NR_Instructions.pdf', ratesSourceUrl: 'https://www.dfa.arkansas.gov/wp-content/uploads/Withholding-Tax-Formula.pdf', unverified: false,
    figures: {
      mfj: { brackets: [{ over: 0, rate: 0 }, { over: 5_599, rate: 0.02 }, { over: 11_199, rate: 0.03 }, { over: 15_999, rate: 0.034 }, { over: 26_399, rate: 0.037 }, { over: 94_700, rate: 0.137 }, { over: 97_573, rate: 0.037 }], deduction: 4_940, credit: 58 },
      single: { brackets: [{ over: 0, rate: 0 }, { over: 5_599, rate: 0.02 }, { over: 11_199, rate: 0.03 }, { over: 15_999, rate: 0.034 }, { over: 26_399, rate: 0.037 }, { over: 94_700, rate: 0.137 }, { over: 97_573, rate: 0.037 }], deduction: 2_470, credit: 29 },
      usesFederalStdDeduction: false, taxesSocialSecurity: false,
      retirementExclusion: { minAge: 59.5, perPerson: 6_000 },
    },
  },
  AZ: {
    name: 'Arizona', taxYear: 2025, sourceUrl: 'https://azdor.gov/sites/default/files/document/FORMS_INDIVIDUAL_2025_140i.pdf', ratesSourceUrl: 'https://azdor.gov/sites/default/files/document/FORMS_INDIVIDUAL_2025_140i.pdf', unverified: false,
    figures: {
      mfj: { brackets: [{ over: 0, rate: 0.025 }], deduction: 31_500 },
      single: { brackets: [{ over: 0, rate: 0.025 }], deduction: 15_750 },
      usesFederalStdDeduction: false, taxesSocialSecurity: false,
    },
  },
  CA: {
    name: 'California', taxYear: 2026, sourceUrl: 'https://www.ftb.ca.gov/file/personal/income-types/social-security.html', ratesSourceUrl: 'https://www.ftb.ca.gov/forms/2026/2026-540-tax-rate-schedules.pdf', creditSourceUrl: 'https://www.ftb.ca.gov/about-ftb/newsroom/tax-news/2026/10.html', unverified: false,
    figures: {
      mfj: { brackets: [{ over: 0, rate: 0.01 }, { over: 22_912, rate: 0.02 }, { over: 54_314, rate: 0.04 }, { over: 85_722, rate: 0.06 }, { over: 118_996, rate: 0.08 }, { over: 150_394, rate: 0.093 }, { over: 768_218, rate: 0.103 }, { over: 921_854, rate: 0.113 }, { over: 1_000_000, rate: 0.123 }, { over: 1_536_426, rate: 0.133 }], deduction: 11_800, credit: 316 },
      single: { brackets: [{ over: 0, rate: 0.01 }, { over: 11_456, rate: 0.02 }, { over: 27_157, rate: 0.04 }, { over: 42_861, rate: 0.06 }, { over: 59_498, rate: 0.08 }, { over: 75_197, rate: 0.093 }, { over: 384_109, rate: 0.103 }, { over: 460_927, rate: 0.113 }, { over: 768_213, rate: 0.123 }, { over: 1_000_000, rate: 0.133 }], deduction: 5_900, credit: 158 },
      usesFederalStdDeduction: false, taxesSocialSecurity: false,
    },
  },
  CO: {
    name: 'Colorado', taxYear: 2026, sourceUrl: 'https://tax.colorado.gov/income-tax-topics-social-security-pensions-and-annuities', ratesSourceUrl: 'https://tax.colorado.gov/individual-income-tax-guide', unverified: false,
    figures: {
      mfj: { brackets: [{ over: 0, rate: 0.044 }], deduction: 32_200 },
      single: { brackets: [{ over: 0, rate: 0.044 }], deduction: 16_100 },
      usesFederalStdDeduction: true, taxesSocialSecurity: false,
    },
  },
  CT: {
    name: 'Connecticut', taxYear: 2026, sourceUrl: 'https://portal.ct.gov/drs/individuals/connecticut-tax-tips-for-senior-citizens', ratesSourceUrl: 'https://portal.ct.gov/-/media/drs/forms/2025/income/ct-1040-tcs_1225.pdf', unverified: false,
    figures: {
      mfj: { brackets: [{ over: 0, rate: 0.02 }, { over: 20_000, rate: 0.045 }, { over: 100_000, rate: 0.055 }, { over: 200_000, rate: 0.06 }, { over: 400_000, rate: 0.065 }, { over: 500_000, rate: 0.069 }, { over: 1_000_000, rate: 0.0699 }], deduction: 24_000, deductionPhaseOut: { over: 48_000, rate: 1 } },
      single: { brackets: [{ over: 0, rate: 0.02 }, { over: 10_000, rate: 0.045 }, { over: 50_000, rate: 0.055 }, { over: 100_000, rate: 0.06 }, { over: 200_000, rate: 0.065 }, { over: 250_000, rate: 0.069 }, { over: 500_000, rate: 0.0699 }], deduction: 15_000, deductionPhaseOut: { over: 30_000, rate: 1 } },
      usesFederalStdDeduction: false, taxesSocialSecurity: true,
    },
  },
  DC: {
    name: 'Washington DC', taxYear: 2025, sourceUrl: 'https://otr.cfo.dc.gov/sites/default/files/dc/sites/otr/publication/attachments/2025_D40_Book_082026_v1.pdf', ratesSourceUrl: 'https://otr.cfo.dc.gov/sites/default/files/dc/sites/otr/publication/attachments/2025_D40_Book_082026_v1.pdf', unverified: false,
    figures: {
      mfj: { brackets: [{ over: 0, rate: 0.04 }, { over: 10_000, rate: 0.06 }, { over: 40_000, rate: 0.065 }, { over: 60_000, rate: 0.085 }, { over: 250_000, rate: 0.0925 }, { over: 500_000, rate: 0.0975 }, { over: 1_000_000, rate: 0.1075 }], deduction: 30_000 },
      single: { brackets: [{ over: 0, rate: 0.04 }, { over: 10_000, rate: 0.06 }, { over: 40_000, rate: 0.065 }, { over: 60_000, rate: 0.085 }, { over: 250_000, rate: 0.0925 }, { over: 500_000, rate: 0.0975 }, { over: 1_000_000, rate: 0.1075 }], deduction: 15_000 },
      usesFederalStdDeduction: false, taxesSocialSecurity: false,
    },
  },
  DE: {
    name: 'Delaware', taxYear: 2026, sourceUrl: 'https://revenue.delaware.gov/frequently-asked-questions/personal-income-tax-faqs/', ratesSourceUrl: 'https://delcode.delaware.gov/title30/c011/sc01/index.html', creditSourceUrl: 'https://revenuefiles.delaware.gov/2024/PIT_2024_Forms/PIT_Instructions/PIT-EST_2025-01_Instructions.pdf', unverified: false,
    figures: {
      mfj: { brackets: [{ over: 2_000, rate: 0.022 }, { over: 5_000, rate: 0.039 }, { over: 10_000, rate: 0.048 }, { over: 20_000, rate: 0.052 }, { over: 25_000, rate: 0.0555 }, { over: 60_000, rate: 0.066 }], deduction: 6_500, credit: 220 },
      single: { brackets: [{ over: 2_000, rate: 0.022 }, { over: 5_000, rate: 0.039 }, { over: 10_000, rate: 0.048 }, { over: 20_000, rate: 0.052 }, { over: 25_000, rate: 0.0555 }, { over: 60_000, rate: 0.066 }], deduction: 3_250, credit: 110 },
      usesFederalStdDeduction: false, taxesSocialSecurity: false,
      retirementExclusion: { minAge: 60, perPerson: 12_500 },
    },
  },
  FL: {
    name: 'Florida', taxYear: 2026, sourceUrl: 'https://floridarevenue.com/taxes/taxesfees/Pages/default.aspx', ratesSourceUrl: 'https://floridarevenue.com/taxes/taxesfees/Pages/default.aspx', unverified: false,
    figures: {
      mfj: { brackets: [], deduction: 0 },
      single: { brackets: [], deduction: 0 },
      usesFederalStdDeduction: false, taxesSocialSecurity: false,
    },
  },
  GA: {
    name: 'Georgia', taxYear: 2026, sourceUrl: 'https://dor.georgia.gov/retirees-faq', ratesSourceUrl: 'https://www.legis.ga.gov/api/legislation/document/20252026/249080', unverified: false,
    figures: {
      mfj: { brackets: [{ over: 0, rate: 0.0499 }], deduction: 30_000 },
      single: { brackets: [{ over: 0, rate: 0.0499 }], deduction: 15_000 },
      usesFederalStdDeduction: false, taxesSocialSecurity: false,
      retirementExclusion: { minAge: 65, perPerson: 65_000 },
    },
  },
  HI: {
    name: 'Hawaii', taxYear: 2026, sourceUrl: 'https://files.hawaii.gov/tax/forms/current/n11_f.pdf', ratesSourceUrl: 'https://data.capitol.hawaii.gov/hrscurrent/Vol04_Ch0201-0257/HRS0235/HRS_0235-0002_0004.htm', unverified: false,
    figures: {
      mfj: { brackets: [{ over: 0, rate: 0.014 }, { over: 19_200, rate: 0.032 }, { over: 28_800, rate: 0.055 }, { over: 38_400, rate: 0.064 }, { over: 48_000, rate: 0.068 }, { over: 72_000, rate: 0.072 }, { over: 96_000, rate: 0.076 }, { over: 250_000, rate: 0.079 }, { over: 350_000, rate: 0.0825 }, { over: 450_000, rate: 0.09 }, { over: 550_000, rate: 0.1 }, { over: 650_000, rate: 0.11 }], deduction: 18_288 },
      single: { brackets: [{ over: 0, rate: 0.014 }, { over: 9_600, rate: 0.032 }, { over: 14_400, rate: 0.055 }, { over: 19_200, rate: 0.064 }, { over: 24_000, rate: 0.068 }, { over: 36_000, rate: 0.072 }, { over: 48_000, rate: 0.076 }, { over: 125_000, rate: 0.079 }, { over: 175_000, rate: 0.0825 }, { over: 225_000, rate: 0.09 }, { over: 275_000, rate: 0.1 }, { over: 325_000, rate: 0.11 }], deduction: 9_144 },
      usesFederalStdDeduction: false, taxesSocialSecurity: false,
    },
  },
  IA: {
    name: 'Iowa', taxYear: 2026, sourceUrl: 'https://revenue.iowa.gov/taxes/frequently-asked-questions/individual-income', ratesSourceUrl: 'https://revenue.iowa.gov/press-release/2025-10-21/idr-announces-2026-individual-income-tax-and-interest-rates', unverified: false,
    figures: {
      mfj: { brackets: [{ over: 0, rate: 0.038 }], deduction: 32_200 },
      single: { brackets: [{ over: 0, rate: 0.038 }], deduction: 16_100 },
      usesFederalStdDeduction: true, taxesSocialSecurity: false,
      retirementExclusion: { minAge: 55 },
    },
  },
  ID: {
    name: 'Idaho', taxYear: 2025, sourceUrl: 'https://tax.idaho.gov/taxes/income-tax/individual-income/specific-guidance-for-individual-income-tax/specific-guidance-for-individuals-seniors-and-retirees/', ratesSourceUrl: 'https://tax.idaho.gov/taxes/income-tax/individual-income/individual-income-tax-rate-schedule/', unverified: false,
    figures: {
      mfj: { brackets: [{ over: 9_622, rate: 0.053 }], deduction: 32_200 },
      single: { brackets: [{ over: 4_811, rate: 0.053 }], deduction: 16_100 },
      usesFederalStdDeduction: true, taxesSocialSecurity: false,
    },
  },
  IL: {
    name: 'Illinois', taxYear: 2026, sourceUrl: 'https://tax.illinois.gov/research/taxrates/income.html', ratesSourceUrl: 'https://tax.illinois.gov/content/dam/soi/en/web/tax/forms/withholding/documents/currentyear/il-700-t.pdf', unverified: false,
    figures: {
      mfj: { brackets: [{ over: 0, rate: 0.0495 }], deduction: 5_850 },
      single: { brackets: [{ over: 0, rate: 0.0495 }], deduction: 2_925 },
      usesFederalStdDeduction: false, taxesSocialSecurity: false,
      retirementExclusion: { minAge: 0 },
    },
  },
  IN: {
    name: 'Indiana', taxYear: 2026, sourceUrl: 'https://www.in.gov/dor/individual-income-taxes/filing-my-taxes/tax-information-for-seniors-and-low-income-taxpayers/', ratesSourceUrl: 'https://www.in.gov/dor/files/dn01.pdf', unverified: false,
    figures: {
      mfj: { brackets: [{ over: 0, rate: 0.0295 }], deduction: 2_000 },
      single: { brackets: [{ over: 0, rate: 0.0295 }], deduction: 1_000 },
      usesFederalStdDeduction: false, taxesSocialSecurity: false,
    },
  },
  KS: {
    name: 'Kansas', taxYear: 2026, sourceUrl: 'https://www.ksrevenue.gov/faqs-taxii.html', ratesSourceUrl: 'https://www.ksrevenue.gov/pdf/ip25.pdf', unverified: false,
    figures: {
      mfj: { brackets: [{ over: 0, rate: 0.052 }, { over: 46_000, rate: 0.0558 }], deduction: 26_560 },
      single: { brackets: [{ over: 0, rate: 0.052 }, { over: 23_000, rate: 0.0558 }], deduction: 12_765 },
      usesFederalStdDeduction: false, taxesSocialSecurity: false,
    },
  },
  KY: {
    name: 'Kentucky', taxYear: 2026, sourceUrl: 'https://revenue.ky.gov/Individual/Individual-Income-Tax/Pages/Do-I-Need-to-File-a-Return.aspx', ratesSourceUrl: 'https://revenue.ky.gov/Forms/2026%20Withholding%20Formula.pdf', unverified: false,
    figures: {
      mfj: { brackets: [{ over: 0, rate: 0.035 }], deduction: 3_360 },
      single: { brackets: [{ over: 0, rate: 0.035 }], deduction: 3_360 },
      usesFederalStdDeduction: false, taxesSocialSecurity: false,
    },
  },
  LA: {
    name: 'Louisiana', taxYear: 2026, sourceUrl: 'https://revenue.louisiana.gov/tax-education-and-faqs/faqs/individual-income-tax/is-there-a-list-of-retirement-system-benefits-that-may-be-excluded-from-louisiana-income-tax/', ratesSourceUrl: 'https://dam.ldr.la.gov/lawspolicies/1501-OSR.pdf', unverified: false,
    figures: {
      mfj: { brackets: [{ over: 0, rate: 0.03 }], deduction: 25_750 },
      single: { brackets: [{ over: 0, rate: 0.03 }], deduction: 12_875 },
      usesFederalStdDeduction: false, taxesSocialSecurity: false,
    },
  },
  MA: {
    name: 'Massachusetts', taxYear: 2026, sourceUrl: 'https://www.mass.gov/info-details/massachusetts-tax-information-for-seniors-and-retirees', ratesSourceUrl: 'https://www.mass.gov/info-details/massachusetts-4-surtax-on-taxable-income', unverified: false,
    figures: {
      mfj: { brackets: [{ over: 0, rate: 0.05 }, { over: 1_107_750, rate: 0.09 }], deduction: 8_800 },
      single: { brackets: [{ over: 0, rate: 0.05 }, { over: 1_107_750, rate: 0.09 }], deduction: 4_400 },
      usesFederalStdDeduction: false, taxesSocialSecurity: false,
    },
  },
  MD: {
    name: 'Maryland', taxYear: 2026, sourceUrl: 'https://www.marylandtaxes.gov/forms/Personal_Tax_Tips/tip51.pdf', ratesSourceUrl: 'https://www.marylandcomptroller.gov/content/dam/mdcomp/tax/instructions/2025/resident-booklet.pdf', unverified: false,
    figures: {
      mfj: { brackets: [{ over: 0, rate: 0.02 }, { over: 1_000, rate: 0.03 }, { over: 2_000, rate: 0.04 }, { over: 3_000, rate: 0.0475 }, { over: 150_000, rate: 0.05 }, { over: 175_000, rate: 0.0525 }, { over: 225_000, rate: 0.055 }, { over: 300_000, rate: 0.0575 }, { over: 600_000, rate: 0.0625 }, { over: 1_200_000, rate: 0.065 }], deduction: 13_100 },
      single: { brackets: [{ over: 0, rate: 0.02 }, { over: 1_000, rate: 0.03 }, { over: 2_000, rate: 0.04 }, { over: 3_000, rate: 0.0475 }, { over: 100_000, rate: 0.05 }, { over: 125_000, rate: 0.0525 }, { over: 150_000, rate: 0.055 }, { over: 250_000, rate: 0.0575 }, { over: 500_000, rate: 0.0625 }, { over: 1_000_000, rate: 0.065 }], deduction: 6_600 },
      usesFederalStdDeduction: false, taxesSocialSecurity: false,
    },
  },
  ME: {
    name: 'Maine', taxYear: 2026, sourceUrl: 'https://www.maine.gov/revenue/sites/maine.gov.revenue/files/inline-files/25_1040me_gen_instr_w_cover_pg.pdf', ratesSourceUrl: 'https://www.maine.gov/revenue/sites/maine.gov.revenue/files/2026-05/ind_tax_rate_sched_2026_rev.pdf', unverified: false,
    figures: {
      mfj: { brackets: [{ over: 0, rate: 0.058 }, { over: 54_850, rate: 0.0675 }, { over: 129_750, rate: 0.0715 }, { over: 1_500_000, rate: 0.0915 }], deduction: 42_000 },
      single: { brackets: [{ over: 0, rate: 0.058 }, { over: 27_400, rate: 0.0675 }, { over: 64_850, rate: 0.0715 }, { over: 1_000_000, rate: 0.0915 }], deduction: 21_000 },
      usesFederalStdDeduction: false, taxesSocialSecurity: false,
    },
  },
  MI: {
    name: 'Michigan', taxYear: 2026, sourceUrl: 'https://www.michigan.gov/taxes/iit/tax-guidance/tax-situations/retirement-and-pension-benefits', ratesSourceUrl: 'https://www.michigan.gov/taxes/-/media/Project/Websites/taxes/Tax-Interest-Calculator/2026WithholdingtaxinfoJson.json', unverified: false,
    figures: {
      mfj: { brackets: [{ over: 0, rate: 0.0425 }], deduction: 11_800 },
      single: { brackets: [{ over: 0, rate: 0.0425 }], deduction: 5_900 },
      usesFederalStdDeduction: false, taxesSocialSecurity: false,
      retirementExclusion: { minAge: 59.5, perPerson: 67_610 },
    },
  },
  MN: {
    name: 'Minnesota', taxYear: 2026, sourceUrl: 'https://www.revenue.state.mn.us/social-security-benefit-subtraction', ratesSourceUrl: 'https://www.revenue.state.mn.us/minnesota-income-tax-rates-and-brackets', unverified: false,
    figures: {
      mfj: { brackets: [{ over: 0, rate: 0.0535 }, { over: 48_700, rate: 0.068 }, { over: 193_480, rate: 0.0785 }, { over: 337_930, rate: 0.0985 }], deduction: 30_600 },
      single: { brackets: [{ over: 0, rate: 0.0535 }, { over: 33_310, rate: 0.068 }, { over: 109_430, rate: 0.0785 }, { over: 203_150, rate: 0.0985 }], deduction: 15_300 },
      usesFederalStdDeduction: false, taxesSocialSecurity: true,
    },
  },
  MO: {
    name: 'Missouri', taxYear: 2026, sourceUrl: 'https://dor.mo.gov/faq/taxation/individual/pension.html', ratesSourceUrl: 'https://dor.mo.gov/forms/Withholding%20Formula_2026.pdf', unverified: false,
    figures: {
      mfj: { brackets: [{ over: 1_348, rate: 0.02 }, { over: 2_696, rate: 0.025 }, { over: 4_044, rate: 0.03 }, { over: 5_392, rate: 0.035 }, { over: 6_740, rate: 0.04 }, { over: 8_088, rate: 0.045 }, { over: 9_436, rate: 0.047 }], deduction: 32_200 },
      single: { brackets: [{ over: 1_348, rate: 0.02 }, { over: 2_696, rate: 0.025 }, { over: 4_044, rate: 0.03 }, { over: 5_392, rate: 0.035 }, { over: 6_740, rate: 0.04 }, { over: 8_088, rate: 0.045 }, { over: 9_436, rate: 0.047 }], deduction: 16_100 },
      usesFederalStdDeduction: false, taxesSocialSecurity: false,
    },
  },
  MS: {
    name: 'Mississippi', taxYear: 2026, sourceUrl: 'https://www.dor.ms.gov/individual/individual-income-tax-frequently-asked-questions', ratesSourceUrl: 'https://dor.ms.gov/general-information', unverified: false,
    figures: {
      mfj: { brackets: [{ over: 10_000, rate: 0.04 }], deduction: 16_600 },
      single: { brackets: [{ over: 10_000, rate: 0.04 }], deduction: 8_300 },
      usesFederalStdDeduction: false, taxesSocialSecurity: false,
      retirementExclusion: { minAge: 59.5 },
    },
  },
  MT: {
    name: 'Montana', taxYear: 2026, sourceUrl: 'https://revenue.mt.gov/files/forms/Montana-Individual-Income-Tax-Return-Form-2-Instructions/2025_Montana_Individual_Income_Tax_Return_Form_2_Instructions.pdf', ratesSourceUrl: 'https://revenue.mt.gov/news/recent-news/HB-337', unverified: false,
    figures: {
      mfj: { brackets: [{ over: 0, rate: 0.047 }, { over: 95_000, rate: 0.0565 }], deduction: 32_200 },
      single: { brackets: [{ over: 0, rate: 0.047 }, { over: 47_500, rate: 0.0565 }], deduction: 16_100 },
      usesFederalStdDeduction: true, taxesSocialSecurity: true,
    },
  },
  NC: {
    name: 'North Carolina', taxYear: 2026, sourceUrl: 'https://www.ncdor.gov/taxes-forms/individual-income-tax/filing-topics/social-security-and-railroad-retirement-benefits', ratesSourceUrl: 'https://www.ncdor.gov/taxes-forms/individual-income-tax/tax-rate-schedules', unverified: false,
    figures: {
      mfj: { brackets: [{ over: 0, rate: 0.0399 }], deduction: 25_500 },
      single: { brackets: [{ over: 0, rate: 0.0399 }], deduction: 12_750 },
      usesFederalStdDeduction: false, taxesSocialSecurity: false,
    },
  },
  ND: {
    name: 'North Dakota', taxYear: 2025, sourceUrl: 'https://www.tax.nd.gov/news/tax-legislative-changes/significant-changes-law/individual-income-tax-history', ratesSourceUrl: 'https://www.tax.nd.gov/sites/www/files/documents/forms/individual/2025-iit/2025-individual-income-tax-booklet.pdf', unverified: false,
    figures: {
      mfj: { brackets: [{ over: 80_975, rate: 0.0195 }, { over: 298_075, rate: 0.025 }], deduction: 32_200 },
      single: { brackets: [{ over: 48_475, rate: 0.0195 }, { over: 244_825, rate: 0.025 }], deduction: 16_100 },
      usesFederalStdDeduction: true, taxesSocialSecurity: false,
    },
  },
  NE: {
    name: 'Nebraska', taxYear: 2026, sourceUrl: 'https://revenue.nebraska.gov/about/2023-nebraska-legislative-changes', ratesSourceUrl: 'https://revenue.nebraska.gov/sites/default/files/doc/tax-forms/drafts/2026_tax_calculation_schedule.pdf', creditSourceUrl: 'https://revenue.nebraska.gov/sites/default/files/doc/tax-forms/drafts/f_1040n.pdf', unverified: false,
    figures: {
      mfj: { brackets: [{ over: 0, rate: 0.0246 }, { over: 8_250, rate: 0.0351 }, { over: 49_530, rate: 0.0455 }], deduction: 17_700, credit: 352 },
      single: { brackets: [{ over: 0, rate: 0.0246 }, { over: 4_130, rate: 0.0351 }, { over: 24_760, rate: 0.0455 }], deduction: 8_850, credit: 176 },
      usesFederalStdDeduction: false, taxesSocialSecurity: false,
    },
  },
  NH: {
    name: 'New Hampshire', taxYear: 2026, sourceUrl: 'https://gc.nh.gov/rsa/html/V/77/77-mrg.htm', ratesSourceUrl: 'https://gc.nh.gov/rsa/html/V/77/77-mrg.htm', unverified: false,
    figures: {
      mfj: { brackets: [], deduction: 0 },
      single: { brackets: [], deduction: 0 },
      usesFederalStdDeduction: false, taxesSocialSecurity: false,
    },
  },
  NJ: {
    name: 'New Jersey', taxYear: 2026, sourceUrl: 'https://www.nj.gov/treasury/taxation/njit6.shtml', ratesSourceUrl: 'https://www.nj.gov/treasury/taxation/pdf/current/1040i.pdf', unverified: false,
    figures: {
      mfj: { brackets: [{ over: 0, rate: 0.014 }, { over: 20_000, rate: 0.0175 }, { over: 50_000, rate: 0.0245 }, { over: 70_000, rate: 0.035 }, { over: 80_000, rate: 0.05525 }, { over: 150_000, rate: 0.0637 }, { over: 500_000, rate: 0.0897 }, { over: 1_000_000, rate: 0.1075 }], deduction: 2_000 },
      single: { brackets: [{ over: 0, rate: 0.014 }, { over: 20_000, rate: 0.0175 }, { over: 35_000, rate: 0.035 }, { over: 40_000, rate: 0.05525 }, { over: 75_000, rate: 0.0637 }, { over: 500_000, rate: 0.0897 }, { over: 1_000_000, rate: 0.1075 }], deduction: 1_000 },
      usesFederalStdDeduction: false, taxesSocialSecurity: false,
    },
  },
  NM: {
    name: 'New Mexico', taxYear: 2026, sourceUrl: 'https://www.tax.newmexico.gov/social-security-income-tax-exemption/', ratesSourceUrl: 'https://taxsim.nber.org/historical_state_tax_forms/NM/2025/PIT%20rates_2005_2025.pdf', unverified: false,
    figures: {
      mfj: { brackets: [{ over: 0, rate: 0.015 }, { over: 8_000, rate: 0.032 }, { over: 25_000, rate: 0.043 }, { over: 50_000, rate: 0.047 }, { over: 100_000, rate: 0.049 }, { over: 315_000, rate: 0.059 }], deduction: 32_200 },
      single: { brackets: [{ over: 0, rate: 0.015 }, { over: 5_500, rate: 0.032 }, { over: 16_500, rate: 0.043 }, { over: 33_500, rate: 0.047 }, { over: 66_500, rate: 0.049 }, { over: 210_000, rate: 0.059 }], deduction: 16_100 },
      usesFederalStdDeduction: true, taxesSocialSecurity: true,
    },
  },
  NV: {
    name: 'Nevada', taxYear: 2026, sourceUrl: 'https://tax.nv.gov/', ratesSourceUrl: 'https://tax.nv.gov/', unverified: false,
    figures: {
      mfj: { brackets: [], deduction: 0 },
      single: { brackets: [], deduction: 0 },
      usesFederalStdDeduction: false, taxesSocialSecurity: false,
    },
  },
  NY: {
    name: 'New York', taxYear: 2026, sourceUrl: 'https://www.tax.ny.gov/pit/file/information_for_seniors.htm', ratesSourceUrl: 'https://www.tax.ny.gov/pdf/current_forms/it/it2105i.pdf', unverified: false,
    figures: {
      mfj: { brackets: [{ over: 0, rate: 0.039 }, { over: 17_150, rate: 0.044 }, { over: 23_600, rate: 0.0515 }, { over: 27_900, rate: 0.054 }, { over: 161_550, rate: 0.059 }, { over: 323_200, rate: 0.0685 }, { over: 2_155_350, rate: 0.0965 }, { over: 5_000_000, rate: 0.103 }, { over: 25_000_000, rate: 0.109 }], deduction: 16_050 },
      single: { brackets: [{ over: 0, rate: 0.039 }, { over: 8_500, rate: 0.044 }, { over: 11_700, rate: 0.0515 }, { over: 13_900, rate: 0.054 }, { over: 80_650, rate: 0.059 }, { over: 215_400, rate: 0.0685 }, { over: 1_077_550, rate: 0.0965 }, { over: 5_000_000, rate: 0.103 }, { over: 25_000_000, rate: 0.109 }], deduction: 8_000 },
      usesFederalStdDeduction: false, taxesSocialSecurity: false,
      retirementExclusion: { minAge: 59.5, perPerson: 20_000 },
    },
  },
  OH: {
    name: 'Ohio', taxYear: 2026, sourceUrl: 'https://tax.ohio.gov/individual/resources/annual-tax-rates', ratesSourceUrl: 'https://codes.ohio.gov/ohio-revised-code/section-5747.02', unverified: false,
    figures: {
      mfj: { brackets: [{ over: 26_050, rate: 0.0275 }], deduction: 4_800 },
      single: { brackets: [{ over: 26_050, rate: 0.0275 }], deduction: 2_400 },
      usesFederalStdDeduction: false, taxesSocialSecurity: false,
    },
  },
  OK: {
    name: 'Oklahoma', taxYear: 2026, sourceUrl: 'https://oklahoma.gov/tax/helpcenter/income-tax.html', ratesSourceUrl: 'https://www.oklegislature.gov/cf_pdf/2025-26%20ENR/hB/HB2764%20ENR.PDF', unverified: false,
    figures: {
      mfj: { brackets: [{ over: 7_500, rate: 0.025 }, { over: 9_800, rate: 0.035 }, { over: 14_400, rate: 0.045 }], deduction: 14_700 },
      single: { brackets: [{ over: 3_750, rate: 0.025 }, { over: 4_900, rate: 0.035 }, { over: 7_200, rate: 0.045 }], deduction: 7_350 },
      usesFederalStdDeduction: false, taxesSocialSecurity: false,
    },
  },
  OR: {
    name: 'Oregon', taxYear: 2026, sourceUrl: 'https://www.oregon.gov/dor/forms/FormsPubs/publication-or-17_101-431_2025.pdf', ratesSourceUrl: 'https://www.oregon.gov/dor/forms/FormsPubs/withholding-tax-formulas_206-436_2026.pdf', unverified: false,
    figures: {
      mfj: { brackets: [{ over: 0, rate: 0.0475 }, { over: 9_100, rate: 0.0675 }, { over: 22_800, rate: 0.0875 }, { over: 250_000, rate: 0.099 }], deduction: 5_820, credit: 526, creditAgiCap: 200_000, federalTaxSubtraction: { cap: 8_750, phaseOutOver: 250_000, stepWidth: 10_000 } },
      single: { brackets: [{ over: 0, rate: 0.0475 }, { over: 4_550, rate: 0.0675 }, { over: 11_400, rate: 0.0875 }, { over: 125_000, rate: 0.099 }], deduction: 2_910, credit: 263, creditAgiCap: 100_000, federalTaxSubtraction: { cap: 8_750, phaseOutOver: 125_000, stepWidth: 5_000 } },
      usesFederalStdDeduction: false, taxesSocialSecurity: false,
    },
  },
  PA: {
    name: 'Pennsylvania', taxYear: 2026, sourceUrl: 'https://www.pa.gov/agencies/revenue/forms-and-publications/pa-personal-income-tax-guide/gross-compensation', ratesSourceUrl: 'https://www.pa.gov/agencies/revenue/resources/tax-rates', unverified: false,
    figures: {
      mfj: { brackets: [{ over: 0, rate: 0.0307 }], deduction: 0 },
      single: { brackets: [{ over: 0, rate: 0.0307 }], deduction: 0 },
      usesFederalStdDeduction: false, taxesSocialSecurity: false,
      retirementExclusion: { minAge: 59.5 },
    },
  },
  RI: {
    name: 'Rhode Island', taxYear: 2026, sourceUrl: 'https://tax.ri.gov/sites/g/files/xkgbur541/files/2026-02/PUB_2026-01_Retirement_Income_Guide.pdf', ratesSourceUrl: 'https://tax.ri.gov/sites/g/files/xkgbur541/files/2025-11/ADV_2025_22_Inflation_Adjustments.pdf', unverified: false,
    figures: {
      mfj: { brackets: [{ over: 0, rate: 0.0375 }, { over: 82_050, rate: 0.0475 }, { over: 186_450, rate: 0.0599 }], deduction: 32_900 },
      single: { brackets: [{ over: 0, rate: 0.0375 }, { over: 82_050, rate: 0.0475 }, { over: 186_450, rate: 0.0599 }], deduction: 16_450 },
      usesFederalStdDeduction: false, taxesSocialSecurity: true,
    },
  },
  SC: {
    name: 'South Carolina', taxYear: 2026, sourceUrl: 'https://dor.sc.gov/sites/dor/files/forms/IITPacket_2025.pdf', ratesSourceUrl: 'https://dor.sc.gov/news/information-about-h-4216', unverified: false,
    figures: {
      mfj: { brackets: [{ over: 0, rate: 0.0199 }, { over: 30_000, rate: 0.0521 }], deduction: 30_000, deductionPhaseOut: { over: 80_000, rate: 30 / 110 } },
      single: { brackets: [{ over: 0, rate: 0.0199 }, { over: 30_000, rate: 0.0521 }], deduction: 15_000, deductionPhaseOut: { over: 40_000, rate: 15 / 55 } },
      usesFederalStdDeduction: false, taxesSocialSecurity: false,
    },
  },
  SD: {
    name: 'South Dakota', taxYear: 2026, sourceUrl: 'https://dor.sd.gov/', ratesSourceUrl: 'https://dor.sd.gov/', unverified: false,
    figures: {
      mfj: { brackets: [], deduction: 0 },
      single: { brackets: [], deduction: 0 },
      usesFederalStdDeduction: false, taxesSocialSecurity: false,
    },
  },
  TN: {
    name: 'Tennessee', taxYear: 2026, sourceUrl: 'https://www.tn.gov/revenue.html', ratesSourceUrl: 'https://www.tn.gov/revenue.html', unverified: false,
    figures: {
      mfj: { brackets: [], deduction: 0 },
      single: { brackets: [], deduction: 0 },
      usesFederalStdDeduction: false, taxesSocialSecurity: false,
    },
  },
  TX: {
    name: 'Texas', taxYear: 2026, sourceUrl: 'https://comptroller.texas.gov/taxes/', ratesSourceUrl: 'https://comptroller.texas.gov/taxes/', unverified: false,
    figures: {
      mfj: { brackets: [], deduction: 0 },
      single: { brackets: [], deduction: 0 },
      usesFederalStdDeduction: false, taxesSocialSecurity: false,
    },
  },
  UT: {
    name: 'Utah', taxYear: 2026, sourceUrl: 'https://incometax.utah.gov/credits/ss-benefits', ratesSourceUrl: 'https://le.utah.gov/Session/2026/bills/enrolled/SB0060.pdf', creditSourceUrl: 'https://incometax.utah.gov/credits/taxpayer-tax-credit', unverified: false,
    figures: {
      mfj: { brackets: [{ over: 0, rate: 0.0445 }], deduction: 0, credit: 1_932, creditPhaseOut: { over: 36_426, rate: 0.013 }, socialSecurityCredit: { phaseOutOver: 90_000, phaseOutRate: 0.025 } },
      single: { brackets: [{ over: 0, rate: 0.0445 }], deduction: 0, credit: 966, creditPhaseOut: { over: 18_213, rate: 0.013 }, socialSecurityCredit: { phaseOutOver: 54_000, phaseOutRate: 0.025 } },
      usesFederalStdDeduction: false, taxesSocialSecurity: true,
    },
  },
  VA: {
    name: 'Virginia', taxYear: 2026, sourceUrl: 'https://www.tax.virginia.gov/news/virginia-taxes-and-your-retirement', ratesSourceUrl: 'https://www.tax.virginia.gov/sites/default/files/vatax-pdf/2025-760-instructions.pdf', unverified: false,
    figures: {
      mfj: { brackets: [{ over: 0, rate: 0.02 }, { over: 3_000, rate: 0.03 }, { over: 5_000, rate: 0.05 }, { over: 17_000, rate: 0.0575 }], deduction: 19_360 },
      single: { brackets: [{ over: 0, rate: 0.02 }, { over: 3_000, rate: 0.03 }, { over: 5_000, rate: 0.05 }, { over: 17_000, rate: 0.0575 }], deduction: 9_680 },
      usesFederalStdDeduction: false, taxesSocialSecurity: false,
    },
  },
  VT: {
    name: 'Vermont', taxYear: 2025, sourceUrl: 'https://tax.vermont.gov/individuals/income-tax-returns/social-security-exemption', ratesSourceUrl: 'https://tax.vermont.gov/sites/tax/files/documents/TaxRateSched-2025.pdf', unverified: false,
    figures: {
      mfj: { brackets: [{ over: 0, rate: 0.0335 }, { over: 82_500, rate: 0.066 }, { over: 199_450, rate: 0.076 }, { over: 304_000, rate: 0.0875 }], deduction: 25_900 },
      single: { brackets: [{ over: 0, rate: 0.0335 }, { over: 49_400, rate: 0.066 }, { over: 119_700, rate: 0.076 }, { over: 249_700, rate: 0.0875 }], deduction: 12_950 },
      usesFederalStdDeduction: false, taxesSocialSecurity: true,
    },
  },
  WA: {
    name: 'Washington', taxYear: 2025, sourceUrl: 'https://dor.wa.gov/taxes-rates/other-taxes/capital-gains-tax', ratesSourceUrl: 'https://dor.wa.gov/taxes-rates/other-taxes/capital-gains-tax', unverified: false,
    figures: {
      mfj: { brackets: [], deduction: 0 },
      single: { brackets: [], deduction: 0 },
      usesFederalStdDeduction: false, taxesSocialSecurity: false,
    },
  },
  WI: {
    name: 'Wisconsin', taxYear: 2026, sourceUrl: 'https://www.revenue.wi.gov/Pages/FAQS/pcs-retired.aspx', ratesSourceUrl: 'https://www.revenue.wi.gov/TaxForms2026/2026-Form1-ES-Inst.pdf', unverified: false,
    figures: {
      mfj: { brackets: [{ over: 0, rate: 0.035 }, { over: 20_150, rate: 0.044 }, { over: 69_260, rate: 0.053 }, { over: 443_630, rate: 0.0765 }], deduction: 27_240, deductionPhaseOut: { over: 29_039, rate: 0.19778, floor: 1_400 } },
      single: { brackets: [{ over: 0, rate: 0.035 }, { over: 15_110, rate: 0.044 }, { over: 51_950, rate: 0.053 }, { over: 332_720, rate: 0.0765 }], deduction: 14_660, deductionPhaseOut: { over: 20_119, rate: 0.12, floor: 700 } },
      usesFederalStdDeduction: false, taxesSocialSecurity: false,
      retirementExclusion: { minAge: 67, perPerson: 24_000 },
    },
  },
  WV: {
    name: 'West Virginia', taxYear: 2026, sourceUrl: 'https://tax.wv.gov/Individuals/SeniorCitizens/Pages/SeniorCitizenSocialSecurityModification.aspx', ratesSourceUrl: 'https://code.wvlegislature.gov/signed_bills/2026/2026-RS-SB392-SUB1%20ENR_signed.pdf', unverified: false,
    figures: {
      mfj: { brackets: [{ over: 0, rate: 0.0211 }, { over: 10_000, rate: 0.0281 }, { over: 25_000, rate: 0.0316 }, { over: 40_000, rate: 0.0422 }, { over: 60_000, rate: 0.0458 }], deduction: 4_000 },
      single: { brackets: [{ over: 0, rate: 0.0211 }, { over: 10_000, rate: 0.0281 }, { over: 25_000, rate: 0.0316 }, { over: 40_000, rate: 0.0422 }, { over: 60_000, rate: 0.0458 }], deduction: 2_000 },
      usesFederalStdDeduction: false, taxesSocialSecurity: false,
    },
  },
  WY: {
    name: 'Wyoming', taxYear: 2026, sourceUrl: 'https://revenue.wyo.gov/', ratesSourceUrl: 'https://revenue.wyo.gov/', unverified: false,
    figures: {
      mfj: { brackets: [], deduction: 0 },
      single: { brackets: [], deduction: 0 },
      usesFederalStdDeduction: false, taxesSocialSecurity: false,
    },
  },
}
