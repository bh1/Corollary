import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fetchDoc, fetchText, isPdf, mapLimit, pdfToText } from '../../lib/fetch.ts'
import type { Extracted, SourceResult } from '../types.ts'
import { parseAcaRevProc, parseHsaRevProc, parseInflationRevProc, parseRetirementNotice } from './irs.ts'
import { hhsApiUrl, parseHhsPovertyApi, parseCmsIrmaa, parseSsaWageBase, parseSsaEarningsTest } from './other.ts'

export interface FederalContext {
  year: number
  /** `--url <sourceId>=<url|path>` overrides. */
  overrides: Record<string, string>
  cacheDir: string
}

interface SourceDef {
  id: string
  description: string
  expected: string[]
  /** null → the document for the target year isn't out yet. */
  parse(text: string, year: number): Extracted | null
}

interface IrsSourceDef extends SourceDef {
  kind: 'rp' | 'n'
}

interface WebSourceDef extends SourceDef {
  url: string | ((year: number) => string)
  /** A 404 means the page for the target year isn't up yet, not that the source is broken. */
  missingIsUnpublished?: boolean
}

const HHS: SourceDef = {
  id: 'hhs-poverty',
  description: 'HHS poverty guidelines API (prior-year guidelines apply to a marketplace coverage year)',
  expected: ['acaFPLBase', 'acaFPLPerPerson'],
  parse: () => null,
}

const IRS_SOURCES: IrsSourceDef[] = [
  {
    id: 'irs-inflation-revproc',
    description: 'IRS annual inflation-adjustment Rev. Proc. — brackets, LTCG breakpoints, standard deduction and 65+ additional amounts',
    kind: 'rp',
    expected: ['taxBracketsMFJ', 'taxBracketsSingle', 'taxBracketsHoH', 'ltcgBracketsMFJ', 'ltcgBracketsSingle', 'ltcgBracketsHoH', 'stdDeductionMFJ', 'stdDeductionSingle', 'stdDeductionHoH', 'stdDeductionAgedAddlMFJ', 'stdDeductionAgedAddlSingle'],
    parse: parseInflationRevProc,
  },
  {
    id: 'irs-retirement-notice',
    description: 'IRS cost-of-living Notice — 401(k), IRA, SIMPLE, §415(c), §401(a)(17), IRA/Roth phase-outs',
    kind: 'n',
    expected: [
      'irs401kLimit', 'irs401kCatchupLimit', 'irs401kSuperCatchupLimit', 'irsIraLimit', 'irsIraCatchupLimit', 'irs415cLimit',
      'irsSimpleLimit', 'irsSimpleCatchupLimit', 'irsSimpleSuperCatchupLimit', 'irs401aSeventeenLimit',
      'iraDeductionPhaseoutSingleLo', 'iraDeductionPhaseoutSingleHi', 'iraDeductionPhaseoutMFJLo', 'iraDeductionPhaseoutMFJHi',
      'iraDeductionPhaseoutSpousalMFJLo', 'iraDeductionPhaseoutSpousalMFJHi',
      'rothPhaseoutSingleLo', 'rothPhaseoutSingleHi', 'rothPhaseoutMFJLo', 'rothPhaseoutMFJHi',
    ],
    parse: parseRetirementNotice,
  },
  {
    id: 'irs-hsa-revproc',
    description: 'IRS HSA inflation-adjustment Rev. Proc.',
    kind: 'rp',
    expected: ['irsHsaSelfLimit', 'irsHsaFamilyLimit'],
    parse: parseHsaRevProc,
  },
  {
    id: 'irs-aca-revproc',
    description: 'IRS §36B applicable-percentage Rev. Proc.',
    kind: 'rp',
    expected: ['acaCapPcts'],
    parse: parseAcaRevProc,
  },
]

const WEB_SOURCES: WebSourceDef[] = [
  {
    id: 'ssa-wage-base',
    description: 'SSA contribution and benefit base',
    url: 'https://www.ssa.gov/oact/cola/cbb.html',
    expected: ['ssWageBase'],
    parse: parseSsaWageBase,
  },
  {
    id: 'ssa-earnings-test',
    description: 'SSA retirement earnings test exempt amounts',
    url: 'https://www.ssa.gov/oact/cola/rtea.html',
    expected: ['ssEarningsTestLower', 'ssEarningsTestHigher'],
    parse: parseSsaEarningsTest,
  },
  {
    id: 'cms-irmaa',
    description: 'CMS Medicare Parts A & B premiums and deductibles fact sheet (IRMAA tables)',
    url: year => `https://www.cms.gov/newsroom/fact-sheets/${year}-medicare-parts-b-premiums-deductibles`,
    missingIsUnpublished: true,
    expected: ['irmaaMFJThresholds', 'irmaaSingleThresholds', 'irmaaPartBSurcharges', 'irmaaPartDSurcharges'],
    parse: parseCmsIrmaa,
  },
]

const MAX_NUMBER: Record<'rp' | 'n', number> = { rp: 90, n: 120 }
const CHUNK = 10
const CONCURRENCY = 6
const MISSING_CHUNKS_BEFORE_STOP = 2

interface DropDoc {
  url: string
  text: string
}

interface DropScan {
  docs: DropDoc[]
  /** Requests that failed for a reason other than "no such document". */
  errors: number
}

/**
 * IRS drops every Rev. Proc. and Notice at /pub/irs-drop/{rp|n}-YY-N.pdf the day it's issued, so a numbered probe
 * finds them without needing an index page. A 404 means "not issued"; scanning stops after consecutive empty chunks.
 */
async function scanIrsDrop(kind: 'rp' | 'n', issuedYear: number, cacheDir: string): Promise<DropScan> {
  const yy = String(issuedYear % 100).padStart(2, '0')
  mkdirSync(cacheDir, { recursive: true })
  const docs: DropDoc[] = []
  let errors = 0
  let seenHit = false
  let emptyChunks = 0
  for (let start = 1; start <= MAX_NUMBER[kind]; start += CHUNK) {
    const numbers = Array.from({ length: CHUNK }, (_, i) => start + i)
    const results = await mapLimit(numbers, CONCURRENCY, async n => {
      const url = `https://www.irs.gov/pub/irs-drop/${kind}-${yy}-${n}.pdf`
      const cached = join(cacheDir, `${kind}-${yy}-${n}.txt`)
      if (existsSync(cached)) return { url, text: readFileSync(cached, 'utf8') }
      const doc = await fetchDoc(url)
      if (!doc.ok) {
        if (doc.status !== 404) errors++
        return null
      }
      if (!isPdf(doc)) return null
      const text = await pdfToText(doc.bytes)
      if (text === null) {
        errors++
        return null
      }
      writeFileSync(cached, text)
      return { url, text }
    })
    const hits = results.filter((r): r is DropDoc => r !== null)
    docs.push(...hits)
    if (hits.length) {
      seenHit = true
      emptyChunks = 0
    } else if (seenHit && ++emptyChunks >= MISSING_CHUNKS_BEFORE_STOP) break
  }
  return { docs, errors }
}

export async function runFederal(ctx: FederalContext): Promise<SourceResult[]> {
  const results: SourceResult[] = []
  const pools = new Map<'rp' | 'n', Promise<DropScan>>()
  const pool = (kind: 'rp' | 'n'): Promise<DropScan> => {
    if (!pools.has(kind)) pools.set(kind, scanIrsDrop(kind, ctx.year - 1, join(ctx.cacheDir, 'irs-drop')))
    return pools.get(kind)!
  }

  const finish = (def: SourceDef, url: string | null, parsed: Extracted | null, notes: string[] = []): SourceResult => {
    if (parsed === null) return { sourceId: def.id, description: def.description, url, status: 'not-yet-published', values: {}, expected: def.expected, notes }
    const missing = def.expected.filter(k => !(k in parsed))
    return {
      sourceId: def.id,
      description: def.description,
      url,
      status: missing.length ? 'parse-failed' : 'ok',
      values: parsed,
      expected: def.expected,
      notes: missing.length ? [...notes, `could not read: ${missing.join(', ')}`] : notes,
    }
  }
  const failed = (def: SourceDef, url: string | null, error: string): SourceResult => ({
    sourceId: def.id, description: def.description, url, status: 'unreachable', values: {}, expected: def.expected, notes: [error],
  })

  for (const def of IRS_SOURCES) {
    const override = ctx.overrides[def.id]
    if (override) {
      const doc = await fetchText(override)
      results.push(doc.ok ? finish(def, override, def.parse(doc.text, ctx.year)) : failed(def, override, doc.error))
      continue
    }
    const { docs, errors } = await pool(def.kind)
    const hit = docs.map(d => ({ d, parsed: def.parse(d.text, ctx.year) })).find(x => x.parsed !== null)
    if (hit) results.push(finish(def, hit.d.url, hit.parsed))
    else if (!docs.length && errors) results.push(failed(def, null, `${errors} IRS probe request(s) failed (is \`pdftotext\` installed and irs.gov reachable?)`))
    else results.push(finish(def, null, null, [`no ${def.kind === 'rp' ? 'Rev. Proc.' : 'Notice'} for ${ctx.year} among ${docs.length} IRS ${def.kind}-${String((ctx.year - 1) % 100).padStart(2, '0')}-N documents`]))
  }

  for (const def of WEB_SOURCES) {
    const url = ctx.overrides[def.id] ?? (typeof def.url === 'string' ? def.url : def.url(ctx.year))
    const doc = await fetchText(url)
    if (!doc.ok) {
      if (def.missingIsUnpublished && doc.error === 'HTTP 404') {
        results.push(finish(def, url, null, [`page does not carry ${ctx.year} figures yet`]))
        continue
      }
      results.push(failed(def, url, doc.error))
      continue
    }
    const parsed = def.parse(doc.text, ctx.year)
    results.push(finish(def, url, parsed, parsed === null ? [`page does not carry ${ctx.year} figures yet`] : []))
  }

  const guidelineYear = ctx.year - 1
  const hhsOverride = ctx.overrides[HHS.id]
  const [one, two] = hhsOverride ? [hhsOverride, hhsOverride] : [hhsApiUrl(guidelineYear, 1), hhsApiUrl(guidelineYear, 2)]
  const [d1, d2] = await Promise.all([fetchDoc(one), fetchDoc(two)])
  if (d1.ok && d2.ok) {
    const parsed = parseHhsPovertyApi(d1.bytes.toString('utf8'), d2.bytes.toString('utf8'), guidelineYear)
    results.push(finish(HHS, one, parsed, parsed === null ? [`no ${guidelineYear} poverty guideline published yet`] : []))
  } else if ((!d1.ok && d1.status === 404) || (!d2.ok && d2.status === 404)) results.push(finish(HHS, one, null, [`no ${guidelineYear} poverty guideline published yet`]))
  else results.push(failed(HHS, one, !d1.ok ? d1.error : !d2.ok ? d2.error : 'unreadable'))
  return results
}
