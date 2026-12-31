import type { Reporter, TestCase, TestModule, TestSpecification } from 'vitest/node'

export default class ProgressReporter implements Reporter {
  private total = 0
  private done = 0
  private passed = 0
  private failed = 0

  onTestRunStart(specifications: ReadonlyArray<TestSpecification>) {
    this.total = new Set(specifications.map((s) => s.moduleId)).size
    this.done = 0
    this.passed = 0
    this.failed = 0
  }

  onTestCaseResult(testCase: TestCase) {
    const state = testCase.result().state
    if (state === 'passed') this.passed++
    else if (state === 'failed') this.failed++
  }

  onTestModuleEnd(testModule: TestModule) {
    this.done++
    const width = String(this.total).length
    const pct = Math.round((this.done / this.total) * 100)
    const fails = this.failed ? `, ${this.failed} failed` : ''
    process.stderr.write(
      `[${String(this.done).padStart(width)}/${this.total}] ${String(pct).padStart(3)}%  ` +
        `${this.passed} tests passed${fails}  ${testModule.relativeModuleId}\n`,
    )
  }
}
