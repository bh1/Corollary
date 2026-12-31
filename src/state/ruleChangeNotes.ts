/**
 * Plain-language notes on structural tax-law changes that a figure diff cannot show (a new
 * IRMAA tier, a reshaped ACA schedule), keyed by defaults vintage. An empty list is valid.
 * Keep one `  <year>: [...],` entry per line: a script parses the keys as text.
 */
export const RULE_CHANGE_NOTES: Record<number, string[]> = {
  2026: [],
  2027: ['Medicaid work requirements start in expansion states: adults 19–64 must show 80 hours a month of work or community engagement, and anyone denied for that reason cannot get a marketplace subsidy. Corollary does not model this.', 'Catch-up contributions by employees whose prior-year FICA wages exceed $155,000 must go in as Roth (SECURE 2.0). Corollary still treats them as pre-tax.', 'Self-employment earnings now carry self-employment tax, and below the threshold the 20% qualified business income deduction. If you entered self-employment earnings, take-home pay and solo 401(k), SEP and SIMPLE contributions are lower than before. That input is now Schedule C net profit before self-employment tax.'],
}
