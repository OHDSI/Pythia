import { writeFileSync, renameSync } from 'node:fs'
import type { Reporter, TestCase, TestResult } from '@playwright/test/reporter'

export default class BenchmarkReporter implements Reporter {
  onTestEnd(_test: TestCase, result: TestResult) {
    const annotation = (type: string) => result.annotations.find(a => a.type === type)?.description
    const file = annotation('checkpoint')
    const data = annotation('benchmark')
    if (!file || !data) return
    const row = JSON.parse(data)
    row.outcome = row.inconclusive ? 'inconclusive' : result.status
    row.durationMs = result.duration
    row.finished = new Date().toISOString()
    writeFileSync(file + '.tmp', JSON.stringify(row))
    renameSync(file + '.tmp', file)
  }
}
