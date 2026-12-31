import { sentences, squash, toNumber, type Extracted } from '../types.ts'

/** The sentence mentioning `anchor` — IRS notices cite the Code section for every figure, which is stable year to year. */
const sentenceWith = (text: string, anchor: RegExp): string | null => sentences(text).find(s => anchor.test(s)) ?? null

/**
 * "increased from $A to $B" → B; "remains $A" → A. Takes whichever phrase comes first: a footnote marker after a
 * period ("remains $1,100. 3 The applicable amount … is increased from $129,000 to $133,000") stops the sentence
 * splitter, so a later sentence's "to $…" can sit in the same string, and the figure asked about always leads.
 */
function newAmount(sentence: string | null): number | null {
  if (!sentence) return null
  const hit = /\b(?:to|remains) \$([\d,]+(?:\.\d+)?)/.exec(sentence)
  return hit ? toNumber(hit[1]) : null
}

/** First "between $A and $B" range in the sentence. */
function firstRange(sentence: string | null): [number, number] | null {
  const m = sentence ? /between \$([\d,]+) and \$([\d,]+)/.exec(sentence) : null
  return m ? [toNumber(m[1]), toNumber(m[2])] : null
}

function put(out: Extracted, key: string, value: number | null): void {
  if (value !== null && Number.isFinite(value)) out[key] = value
}

function putRange(out: Extracted, loKey: string, hiKey: string, range: [number, number] | null): void {
  if (!range) return
  out[loKey] = range[0]
  out[hiKey] = range[1]
}

/** The annual cost-of-living Notice (e.g. Notice 2025-67): 401(k)/IRA/SIMPLE limits, §415(c), §401(a)(17), IRA phase-outs. */
export function parseRetirementNotice(text: string, year: number): Extracted | null {
  const flat = squash(text)
  if (!/Amounts Relating to Retirement Plans and IRAs/i.test(flat) || !new RegExp(`January 1, ${year}`).test(flat)) return null
  const out: Extracted = {}
  put(out, 'irs401kLimit', newAmount(sentenceWith(flat, /(?:section|§) ?402\(g\)\(1\)/)))
  put(out, 'irs401kCatchupLimit', newAmount(sentenceWith(flat, /(?:section|§) ?414\(v\)\(2\)\(B\)\(i\)\s/)))
  put(out, 'irs401kSuperCatchupLimit', newAmount(sentenceWith(flat, /(?:section|§) ?414\(v\)\(2\)\(E\)\(i\)\s/)))
  put(out, 'irsIraLimit', newAmount(sentenceWith(flat, /(?:section|§) ?219\(b\)\(5\)\(A\)/)))
  put(out, 'irsIraCatchupLimit', newAmount(sentenceWith(flat, /(?:section|§) ?219\(b\)\(5\)\(B\)\(ii\)/)))
  put(out, 'irsSimpleLimit', newAmount(sentenceWith(flat, /(?:section|§) ?408\(p\)\(2\)\(E\)\(i\)\(III\)/)))
  put(out, 'irsSimpleCatchupLimit', newAmount(sentenceWith(flat, /(?:section|§) ?414\(v\)\(2\)\(B\)\(ii\)/)))
  put(out, 'irsSimpleSuperCatchupLimit', newAmount(sentenceWith(flat, /(?:section|§) ?414\(v\)\(2\)\(E\)\(ii\)/)))
  put(out, 'irs401aSeventeenLimit', newAmount(sentenceWith(flat, /annual compensation limitation under (?:sections?|§§?) ?401\(a\)\(17\)/)))
  const dc = /limitation for defined contribution plans under (?:section|§) ?415\(c\)\(1\)\(A\) is increased in \d{4} from \$[\d,]+ to \$([\d,]+)/.exec(flat)
  put(out, 'irs415cLimit', dc ? toNumber(dc[1]) : null)

  putRange(out, 'iraDeductionPhaseoutSingleLo', 'iraDeductionPhaseoutSingleHi', firstRange(sentenceWith(flat, /under (?:section|§) ?219\(g\)\(2\)\(A\)/)))
  putRange(out, 'iraDeductionPhaseoutMFJLo', 'iraDeductionPhaseoutMFJHi', firstRange(sentenceWith(flat, /spouse who makes the IRA contribution is an active participant/)))
  putRange(out, 'iraDeductionPhaseoutSpousalMFJLo', 'iraDeductionPhaseoutSpousalMFJHi', firstRange(sentenceWith(flat, /not an active participant and is married to someone who is an active participant/)))
  putRange(out, 'rothPhaseoutSingleLo', 'rothPhaseoutSingleHi', firstRange(sentenceWith(flat, /For singles and heads of household, the income phase-out range/)))
  putRange(out, 'rothPhaseoutMFJLo', 'rothPhaseoutMFJHi', firstRange(sentenceWith(flat, /under (?:section|§) ?408A\(c\)\(3\)\(A\)/)))
  return out
}

function tableBlock(flat: string, start: RegExp, end: RegExp): string | null {
  const s = start.exec(flat)
  if (!s) return null
  const rest = flat.slice(s.index + s[0].length)
  const e = end.exec(rest)
  return e ? rest.slice(0, e.index) : rest.slice(0, 2500)
}

/** Ceilings of the 10–35% bands — every "Over $X" row start in a §1(j)(2) rate table. */
function bracketCeilings(block: string | null): number[] | null {
  if (!block) return null
  const ceilings = [...block.matchAll(/Over \$([\d,]+)/g)].map(m => toNumber(m[1]))
  return ceilings.length === 6 ? ceilings : null
}

/** The annual inflation-adjustment Rev. Proc. (e.g. Rev. Proc. 2025-32): brackets, LTCG breakpoints, standard deduction and its 65+ additional amounts. */
export function parseInflationRevProc(text: string, year: number): Extracted | null {
  const flat = squash(text)
  if (!new RegExp(`For taxable years beginning in ${year}, the tax rate tables`).test(flat)) return null
  const out: Extracted = {}
  const mfj = bracketCeilings(tableBlock(flat, /TABLE 1 - Section 1\(j\)\(2\)\(A\)/, /TABLE 2 - /))
  const hoh = bracketCeilings(tableBlock(flat, /TABLE 2 - Section 1\(j\)\(2\)\(B\)/, /TABLE 3 - /))
  const single = bracketCeilings(tableBlock(flat, /TABLE 3 - Section 1\(j\)\(2\)\(C\)/, /TABLE 4 - /))
  if (mfj) out.taxBracketsMFJ = mfj
  if (hoh) out.taxBracketsHoH = hoh
  if (single) out.taxBracketsSingle = single

  const ltcgMfj = /Married Individuals Filing Joint Returns and (?:Surviving Spouse )?\$([\d,]+) \$([\d,]+)/.exec(flat)
  const ltcgSingle = /All Other Individuals \$([\d,]+) \$([\d,]+)/.exec(flat)
  if (ltcgMfj) out.ltcgBracketsMFJ = [toNumber(ltcgMfj[1]), toNumber(ltcgMfj[2])]
  if (ltcgSingle) out.ltcgBracketsSingle = [toNumber(ltcgSingle[1]), toNumber(ltcgSingle[2])]
  const ltcgHoh = /Heads of Households? \$([\d,]+) \$([\d,]+)/.exec(flat)
  if (ltcgHoh) out.ltcgBracketsHoH = [toNumber(ltcgHoh[1]), toNumber(ltcgHoh[2])]

  const stdBlock = tableBlock(flat, /the standard deduction amounts under § 63\(c\)\(2\) are as follows:/, /\(2\) Dependent/)
  const stdMfj = stdBlock && /Married Individuals Filing Joint Returns and Surviving Spouses (?:\(§ 1\(j\)\(2\)\(A\)\) )?\$([\d,]+)/.exec(stdBlock)
  const stdSingle = stdBlock && /Unmarried Individuals[^$]*\$([\d,]+)/.exec(stdBlock)
  if (stdMfj) out.stdDeductionMFJ = toNumber(stdMfj[1])
  if (stdSingle) out.stdDeductionSingle = toNumber(stdSingle[1])
  const stdHoh = stdBlock && /Heads of Households (?:\(§ 1\(j\)\(2\)\(B\)\) )?\$([\d,]+)/.exec(stdBlock)
  if (stdHoh) out.stdDeductionHoH = toNumber(stdHoh[1])
  const aged = new RegExp(`For taxable years beginning in ${year}, the additional standard deduction amount under § 63\\(f\\) for the aged or the blind is \\$([\\d,]+)\\. The additional standard deduction amount is increased to \\$([\\d,]+) if the individual is also unmarried`).exec(flat)
  if (aged) {
    out.stdDeductionAgedAddlMFJ = toNumber(aged[1])
    out.stdDeductionAgedAddlSingle = toNumber(aged[2])
  }
  return out
}

/** The HSA Rev. Proc. (e.g. Rev. Proc. 2025-19). The age-55 catch-up is a flat statutory $1,000, so it isn't read. */
export function parseHsaRevProc(text: string, year: number): Extracted | null {
  const flat = squash(text)
  if (!/Health Savings Accounts/i.test(flat) || !new RegExp(`For calendar year ${year}`).test(flat)) return null
  const out: Extracted = {}
  const self = /(?:§|section) ?223\(b\)\(2\)\(A\)[^$]*\$([\d,]+)/.exec(flat)
  const family = /(?:§|section) ?223\(b\)\(2\)\(B\)[^$]*\$([\d,]+)/.exec(flat)
  if (self) out.irsHsaSelfLimit = toNumber(self[1])
  if (family) out.irsHsaFamilyLimit = toNumber(family[1])
  return out
}

/** The ACA applicable-percentage Rev. Proc. (e.g. Rev. Proc. 2025-25). Stored as [<100% FPL, six initial %, >400% FPL cliff]. */
export function parseAcaRevProc(text: string, year: number): Extracted | null {
  const flat = squash(text)
  if (!/Applicable Percentage Table/i.test(flat) || !new RegExp(`calendar year ${year}`).test(flat)) return null
  const rows = [...flat.matchAll(/(?:Less than \d+%|At least \d+% but (?:less than|not more than) \d+%) ([\d.]+)% ([\d.]+)%/g)]
  if (rows.length !== 6) return {}
  const initial = rows.map(r => Math.round(Number(r[1]) * 100) / 10000)
  return { acaCapPcts: [0, ...initial, 0] }
}
