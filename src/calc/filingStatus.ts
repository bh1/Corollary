/** Head of household has its own brackets, standard deduction and LTCG breakpoints, and shares
 *  the single filer's figure for everything else (Social Security taxation, NIIT, the additional
 *  Medicare tax, IRMAA, the IRA phase-outs, the §121 exclusion, the 65+ deductions). */
export const usesSingleThresholds = (status: string | undefined): boolean => status === 'single' || status === 'hoh'
