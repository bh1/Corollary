import { squash, toNumber, type Extracted } from '../types.ts'

/** SSA contribution-and-benefit-base page (cbb.html). */
export function parseSsaWageBase(text: string, year: number): Extracted | null {
  const flat = squash(text)
  const m = new RegExp(`For earnings in ${year}, this base is \\$([\\d,]+)`).exec(flat) ?? new RegExp(`\\b${year} \\| \\$?([\\d,]{6,})`).exec(flat)
  return m ? { ssWageBase: toNumber(m[1]) } : null
}

/** SSA retirement earnings test exempt amounts (rtea.html): a table row per year, the lower amount then the FRA-year amount. The live table prints `$` only on its first row. */
export function parseSsaEarningsTest(text: string, year: number): Extracted | null {
  const flat = squash(text)
  const m = new RegExp(`\\b${year}\\b\\D{0,12}?\\$?([\\d,]{5,})\\D{0,12}?\\$?([\\d,]{5,})`).exec(flat)
  if (!m) return null
  const lower = toNumber(m[1])
  const higher = toNumber(m[2])
  return lower < higher ? { ssEarningsTestLower: lower, ssEarningsTestHigher: higher } : null
}

export const hhsApiUrl = (guidelineYear: number, householdSize: number): string =>
  `https://aspe.hhs.gov/topics/poverty-economic-mobility/poverty-guidelines/api/${guidelineYear}/us/${householdSize}`

/**
 * HHS/ASPE poverty guidelines API (48 states + DC) for household sizes 1 and 2. The marketplace applies the *prior*
 * year's guidelines to a coverage year, so the caller passes `guidelineYear` = target year − 1. null → not published.
 */
export function parseHhsPovertyApi(one: string, two: string, guidelineYear: number): Extracted | null {
  const read = (body: string, size: string): number | null => {
    try {
      const data = (JSON.parse(body) as { data?: { year?: string; household_size?: string; income?: string } }).data
      return data?.year === String(guidelineYear) && data.household_size === size && data.income ? Number(data.income) : null
    } catch {
      return null
    }
  }
  const base = read(one, '1')
  const second = read(two, '2')
  if (base === null || second === null || !Number.isFinite(base) || !Number.isFinite(second)) return null
  return { acaFPLBase: base, acaFPLPerPerson: second - base }
}

const unique = (xs: number[]): number[] => [...new Set(xs)].sort((a, b) => a - b)

/**
 * CMS "<year> Medicare Parts A & B Premiums and Deductibles" fact sheet — the origin of the IRMAA tables. Each row of
 * the full-Part-B and Part D tables is a single-filer MAGI band, a joint MAGI band and the monthly adjustment; the page
 * has put a row on one line (2026) and every cell on its own line (2027), so the rows are read from flattened text.
 */
export function parseCmsIrmaa(text: string, year: number): Extracted | null {
  const bStart = text.indexOf(`The ${year} Part B total premiums for high-income beneficiaries with full Part B coverage`)
  const dStart = text.indexOf(`The ${year} Part D income-related monthly adjustment amounts`)
  if (bStart === -1 || dStart === -1) return null

  const flat = (block: string): string => squash(block.replace(/\|/g, ' '))
  const bBlock = flat(text.slice(bStart, text.indexOf('immunosuppressive', bStart + 1)))
  const dBlock = flat(text.slice(dStart, text.indexOf('who are married', dStart)))
  const cond = '(?:Less than or equal to|Greater than or equal to|Greater than) \\$[\\d,]+(?: and less than(?: or equal to)? \\$[\\d,]+)?'
  const rowPattern = new RegExp(`(${cond}) (${cond}) \\$([\\d,]+\\.\\d{2})`, 'g')
  const rows = (block: string): [string, string, number][] => [...block.matchAll(rowPattern)].map(m => [m[1], m[2], toNumber(m[3])])
  const amounts = (s: string): number[] => [...s.matchAll(/\$([\d,]+)/g)].map(m => toNumber(m[1]))
  const bRows = rows(bBlock)
  const dRows = rows(dBlock)
  if (bRows.length !== 6 || dRows.length !== 6) return null

  const single = unique(bRows.flatMap(r => amounts(r[0])))
  const mfj = unique(bRows.flatMap(r => amounts(r[1])))
  const partB = bRows.map(r => r[2])
  const partD = dRows.map(r => r[2])
  const out: Extracted = {}
  if (single.length === 5) out.irmaaSingleThresholds = single
  if (mfj.length === 5) out.irmaaMFJThresholds = mfj
  out.irmaaPartBSurcharges = partB
  out.irmaaPartDSurcharges = partD
  return out
}
