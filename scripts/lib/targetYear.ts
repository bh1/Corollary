/** The tax year being prepared: next year from September on (the IRS/SSA/CMS publish in Oct–Nov), else this year. */
export const targetYear = (now = new Date()): number => (now.getMonth() >= 8 ? now.getFullYear() + 1 : now.getFullYear())

export function parseYear(value: string | undefined): number {
  const year = Number(value)
  if (!Number.isInteger(year) || year < 2000) throw new Error('--year must be a calendar year')
  return year
}
