// IRS Uniform Lifetime Table (Pub 590-B, Treas. Reg. §1.401(a)(9)-9 Table III). Keys are
// ages 72–120; the table descends smoothly through its full range and bottoms out at 2.0
// at age 120+ — there is no 1.0 clamp anywhere in the real table.
export const RMD_TABLE: Record<number, number> = {
  72:27.4, 73:26.5, 74:25.5, 75:24.6, 76:23.7, 77:22.9, 78:22.0, 79:21.1, 80:20.2,
  81:19.4, 82:18.5, 83:17.7, 84:16.8, 85:16.0, 86:15.2, 87:14.4, 88:13.7,
  89:12.9, 90:12.2, 91:11.5, 92:10.8, 93:10.1, 94:9.5,  95:8.9,  96:8.4,
  97:7.8,  98:7.3,  99:6.8,  100:6.4,
  101:6.0, 102:5.6, 103:5.2, 104:4.9, 105:4.6, 106:4.3,
  107:4.1, 108:3.9, 109:3.7, 110:3.5, 111:3.4, 112:3.3, 113:3.1, 114:3.0,
  115:2.9, 116:2.8, 117:2.7, 118:2.5, 119:2.3, 120:2.0,
}

/** RMD_TABLE keyed on the age directly is correct for every age callers actually reach
 *  (they all gate on `age >= rmdStartAge`, always ≥73), but the table itself has no entry
 *  past 120, so a raw `RMD_TABLE[age] || 0` for an age above 120 silently reads `undefined`
 *  and falls back to a 0 divisor — no RMD required — when the real table's own bottom-out
 *  value (per this file's own header comment) is 2.0, not a clamp to $0. Same clamp-and-
 *  lookup shape as singleLifeExpectancy below, for the same table-boundary reason. */
export function rmdDivisor(age: number): number {
  return RMD_TABLE[Math.min(120, Math.floor(age))] ?? 0
}

// IRS Table I (Single Life Expectancy, for use by beneficiaries) — Pub 590-B Appendix B /
// Treas. Reg. §1.401(a)(9)-9(b), the post-2022 (longer-life-expectancy) version, current
// through the 2025 edition of Pub 590-B (no change for 2026). Used for 72(t) SEPP's RMD
// method (Notice 2022-6) and for inherited-account stretch/10-year-rule RMDs
// (inheritedIra.ts) — both draw on this same table, not RMD_TABLE (Uniform Lifetime) above,
// which is for an account owner's own lifetime RMDs only. The table runs 0–120+; ages under
// 18 matter only to a minor-child beneficiary (a minor child's switch to the 10-year rule at
// majority, §1.401(a)(9)-4(e)(4), is not modeled).
export const SEPP_SINGLE_LIFE_TABLE: Record<number, number> = {
   0:84.6,  1:83.7,  2:82.8,  3:81.8,  4:80.8,  5:79.8,  6:78.8,  7:77.9,
   8:76.9,  9:75.9, 10:74.9, 11:73.9, 12:72.9, 13:71.9, 14:70.9, 15:69.9,
  16:69.0, 17:68.0,
  18:67.0, 19:66.0, 20:65.0, 21:64.1, 22:63.1, 23:62.1, 24:61.1, 25:60.2,
  26:59.2, 27:58.2, 28:57.3, 29:56.3, 30:55.3, 31:54.4, 32:53.4, 33:52.5,
  34:51.5, 35:50.5, 36:49.6, 37:48.6, 38:47.7, 39:46.7, 40:45.7, 41:44.8,
  42:43.8, 43:42.9, 44:41.9, 45:41.0, 46:40.0, 47:39.0, 48:38.1, 49:37.1,
  50:36.2, 51:35.3, 52:34.3, 53:33.4, 54:32.5, 55:31.6, 56:30.6, 57:29.8,
  58:28.9, 59:28.0, 60:27.1, 61:26.2, 62:25.4, 63:24.5, 64:23.7, 65:22.9,
  66:22.0, 67:21.2, 68:20.4, 69:19.6, 70:18.8, 71:18.0, 72:17.2, 73:16.4,
  74:15.6, 75:14.8, 76:14.1, 77:13.3, 78:12.6, 79:11.9, 80:11.2, 81:10.5,
  82:9.9, 83:9.3, 84:8.7, 85:8.1, 86:7.6, 87:7.1, 88:6.6, 89:6.1,
  90:5.7, 91:5.3, 92:4.9, 93:4.6, 94:4.3, 95:4.0, 96:3.7, 97:3.4,
  98:3.2, 99:3.0, 100:2.8, 101:2.6, 102:2.5, 103:2.3, 104:2.2,
  105:2.1, 106:2.1, 107:2.1, 108:2.0, 109:2.0, 110:2.0, 111:2.0,
  112:2.0, 113:1.9, 114:1.9, 115:1.8, 116:1.8, 117:1.6, 118:1.4,
  119:1.1, 120:1.0,
}

export function singleLifeExpectancy(age: number): number {
  const clamped = Math.max(0, Math.min(120, Math.floor(age)))
  return SEPP_SINGLE_LIFE_TABLE[clamped] ?? 1.0
}

import { RMD_AGE_PRE_1951, RMD_AGE_PRE_1960, RMD_AGE_POST_1960 } from '../constants/financial.js'

// SECURE Act / SECURE 2.0: born 1950 or earlier → age 72; 1951–1959 → age 73; 1960+ → age 75.
//
// Takes birthYear directly (FireInputs.p1BirthYear/p2BirthYear — a fixed historical fact
// the app already collects and keeps as the source of truth, deriveAges re-syncing age
// from it on every store update) rather than deriving an approximate birth year from
// (currentAge, currentYear). That derivation is off by one for anyone who hasn't yet had
// their birthday in the current year: someone actually born in 1959, who turns 67 partway
// through 2026, reads as `currentAge=66` for most of the year, and 2026-66=1960 wrongly
// classifies them as the post-1960 cohort (start age 75) instead of their real pre-1960
// one (start age 73) — a full 2-year miss on when their first RMD is actually due, for
// roughly half of everyone born in the cutoff year.
export function rmdStartAge(birthYear: number): number {
  const year = birthYear || 0
  if (year >= 1960) return RMD_AGE_POST_1960
  if (year > 0 && year <= 1950) return RMD_AGE_PRE_1951
  return RMD_AGE_PRE_1960
}
