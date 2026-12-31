/** A yearly amount as the monthly one a statement shows, to the cent. */
export const toMonthly = (annual: number): number => Math.round((annual || 0) / 12 * 100) / 100
export const toAnnual = (monthly: number): number => Math.round(monthly * 1200) / 100
