// Finds a household from a real plan inside source text. Reports field names and line numbers, never values.

export interface PlanLeak {
  line: number
  fields: string[]
}

export interface TextLeak {
  line: number
  field: string
}

type Plan = Record<string, unknown>

const NEAR = 0.05
const NEAR_FROM = 100

const SETTING = /^(irs|stdDed|aca|ssEarnings|ssWage|ira|roth.*Phase|guard|vanguard|tax|ltcg|irmaa|return|current(Year)?$|last|rowSchema)|(FirstContrib\w*Year|StdDev|Enabled|On|Growth|Rate)$/

/** The plan's numbers that say something about the household: set by its owner, and not shared with any public example. */
export function personalNumbers(plan: Plan, publicPlans: Plan[], legalKeys: readonly string[]): Record<string, number> {
  const out: Record<string, number> = {}
  for (const [key, value] of Object.entries(plan)) {
    if (typeof value !== 'number' || !Number.isFinite(value) || value === 0 || value === 1) continue
    if (legalKeys.includes(key) || (SETTING.test(key) && key !== 'currentAnnualSpend')) continue
    if (publicPlans.some((p) => p[key] === value)) continue
    out[key] = value
  }
  return out
}

/** Objects holding two or more personal numbers, or one plus two that only come close (within 5%). */
export function findPlanLeaks(text: string, personal: Record<string, number>): PlanLeak[] {
  interface Group { line: number; exact: Set<string>; all: Set<string> }
  const newGroup = (): Group => ({ line: 0, exact: new Set(), all: new Set() })
  const groups = [newGroup()]
  const open = [groups[0]!]
  let line = 1
  for (const [token, key, raw] of text.matchAll(/\n|[{}]|\b(\w+)["']?:\s*(-?[\d_]+(?:\.\d+)?)/g)) {
    if (token === '\n') line++
    else if (token === '{') groups.push(open[open.push(newGroup()) - 1]!)
    else if (token === '}') { if (open.length > 1) open.pop() }
    else {
      line += token.split('\n').length - 1
      const mine = personal[key!]
      if (mine === undefined) continue
      const value = Number(raw!.replace(/_/g, ''))
      const near = Math.abs(mine) >= NEAR_FROM && !/Year$/.test(key!) && Math.abs(value - mine) <= Math.abs(mine) * NEAR
      if (value !== mine && !near) continue
      const group = open[open.length - 1]!
      group.line ||= line
      group.all.add(key!)
      if (value === mine) group.exact.add(key!)
    }
  }
  return groups.filter((g) => g.exact.size >= 2 || (g.exact.size >= 1 && g.all.size >= 3)).map((g) => ({ line: g.line, fields: [...g.all].sort() }))
}

/** Names and labels the owner typed that appear as whole words. */
export function findTextLeaks(text: string, plan: Plan, publicPlans: Plan[]): TextLeak[] {
  const publicText = new Set(publicPlans.flatMap((p) => Object.values(p)).filter((v) => typeof v === 'string'))
  const mine = Object.entries(plan).filter((e): e is [string, string] => /Name$|Label$/.test(e[0]) && typeof e[1] === 'string' && e[1].trim().length > 2 && !publicText.has(e[1]))
  if (mine.length === 0) return []
  const rows = text.split('\n')
  return mine.flatMap(([field, value]) => {
    const word = new RegExp(`(?<!\\w)${value.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?!\\w)`, 'i')
    return rows.flatMap((row, i) => (word.test(row) ? [{ line: i + 1, field }] : []))
  })
}
