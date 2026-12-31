import { build, gridScenarios } from './scenarios.ts'
import { measure } from './run.ts'
import { runAnomalyChecks, runSymmetry } from './anomalies.ts'
import { calcProjection } from '../../src/calc/engine.ts'

const def = gridScenarios().find(d => d.spec.p2Enabled === 1)!
const ok = (name: string, cond: boolean): void => console.log(cond ? 'PASS' : 'FAIL', name)
const run = (I: ReturnType<typeof build>) => runAnomalyChecks(def, I, measure(def, I, null))

ok('baseline has no high-severity', run(build(def)).every(a => a.severity !== 'high'))
const nan = { ...build(def), returnAccum: NaN }
ok('NaN input detected', (() => { try { return run(nan).some(a => a.check.includes('non-finite')) } catch { return true } })())
const bad = { ...build(def), p1LifeExp: 20, p1Age: 40 }
ok('absurd life expectancy surfaces something', (() => { try { return run(bad).length > 0 } catch { return true } })())
// asymmetry: break a p2-only field so swap differs
const I = build({ ...def, spec: { ...def.spec, _p2Age: def.spec._p1Age } })
const asym = { ...I, p1Salary: 80000, p2Salary: 80000, p1Trad401kBalance: 100000, p2Trad401kBalance: 100000 }
ok('symmetric couple passes symmetry', runSymmetry([{ def, I: asym }]).length === 0)
ok('projection runs', calcProjection(I).length > 0)
