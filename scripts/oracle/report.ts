// Tax- and benefits-oracle report: compares every fixture case with Corollary and clusters the mismatches by field, edge tag, state
// and filing status, naming the KNOWN_DIFFERENCES entry that explains each cluster (or "UNEXPLAINED"). Dev-time only;
// see scripts/oracle/README.md.
import { readdirSync, readFileSync } from 'node:fs'
import { explain, mismatchesOf, type Mismatch, type OracleFixture } from '../../src/calc/statute/__fixtures__/oracleCompare.ts'
import { benefitMismatchesOf, explainBenefit, type BenefitFixture, type BenefitMismatch } from '../../src/calc/statute/__fixtures__/benefitCompare.ts'

const DIR = 'src/calc/statute/__fixtures__'
const show = Number(process.argv[process.argv.indexOf('--show') + 1]) || 3
const files = readdirSync(DIR).filter(f => /^oracle-.*\.json$/.test(f)).sort()
let unexplained = 0
for (const f of files) {
  const fx = JSON.parse(readFileSync(`${DIR}/${f}`, 'utf8')) as OracleFixture
  const ms = mismatchesOf(fx.cases)
  console.log(`\n== ${f} (${fx.oracle}, ${fx.cases.length} cases): ${ms.length} mismatches`)
  const clusters = new Map<string, Mismatch[]>()
  for (const m of ms) {
    const k = [m.field, explain(m)?.id ?? 'UNEXPLAINED', m.c.tags[0], m.c.state ?? '-', m.c.status].join(' | ')
    clusters.set(k, [...(clusters.get(k) ?? []), m])
  }
  for (const [k, list] of [...clusters].sort((a, b) => b[1].length - a[1].length)) {
    if (k.includes('UNEXPLAINED')) unexplained += list.length
    const diffs = list.map(m => m.diff)
    console.log(`  ${String(list.length).padStart(4)}  ${k}  diff ${Math.min(...diffs).toFixed(2)} … ${Math.max(...diffs).toFixed(2)}`)
    for (const m of list.slice(0, show)) {
      const c = m.c
      console.log(`          ${c.id} ages ${c.p1Age}/${c.p2Age ?? '-'} w${c.wages} p${c.pension} ira${c.ira} conv${c.rothConversion} ss${c.ss} g${c.ltcg} agi ${m.taxes.agi.toFixed(0)}: ours ${m.ours.toFixed(2)} oracle ${m.oracle}`)
    }
  }
}
for (const f of readdirSync(DIR).filter(f => /^benefits-.*\.json$/.test(f)).sort()) {
  const fx = JSON.parse(readFileSync(`${DIR}/${f}`, 'utf8')) as BenefitFixture
  const ms = benefitMismatchesOf(fx.cases)
  console.log(`\n== ${f} (${fx.oracle}, ${fx.cases.length} cases): ${ms.length} mismatches`)
  const clusters = new Map<string, BenefitMismatch[]>()
  for (const m of ms) {
    const k = [m.field, explainBenefit(m)?.id ?? 'UNEXPLAINED', m.c.tags[0], m.c.state ?? '-', m.c.status].join(' | ')
    clusters.set(k, [...(clusters.get(k) ?? []), m])
  }
  for (const [k, list] of [...clusters].sort((a, b) => b[1].length - a[1].length)) {
    if (k.includes('UNEXPLAINED')) unexplained += list.length
    const diffs = list.map(m => m.diff)
    console.log(`  ${String(list.length).padStart(4)}  ${k}  diff ${Math.min(...diffs).toFixed(4)} … ${Math.max(...diffs).toFixed(4)}`)
    for (const m of list.slice(0, show)) {
      const { c, results: r } = m
      console.log(`          ${c.id} ${c.tags.join(',')} w${c.wages} p${c.pension} ira${c.ira} ss${c.ss} g${c.ltcg} bench${c.benchmark} magi ${r.acaMagi.toFixed(0)} fpl ${r.fpl}: ours ${m.ours.toFixed(4)} oracle ${m.oracle}`)
    }
  }
}
console.log(`\nUnexplained: ${unexplained}`)
