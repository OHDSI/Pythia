import { randomUUID } from 'node:crypto'
import { expect, type Page } from '@playwright/test'
import { response } from '../tests/e2e/assistant-stream'
import { PythiaPanel } from '../tests/e2e/pythia-driver'
import type { WebApi, CohortSummary, CohortExpression } from '../tests/e2e/webapi'

export type Step = [string, object]

// Only replace the model. Let ATLAS translate, accept and persist every proposal.
export async function replay(page: Page, api: WebApi, owned: () => Promise<CohortSummary[]>,
  expression: CohortExpression | null, edits: Step[] = []) {
  const name = 'Fidelity ' + randomUUID()
  const turns: Step[] = [
    ['navigate_to', { view: 'cohort-new' }],
    ...(expression ? [['set_cohort_expression', { expression, summary: 'Pinned phenotype' }] as Step] : []),
    ...edits,
    ['save_cohort', { name }],
  ]
  const decisions = new Map()
  let sent = 0
  await page.route('**/WebAPI/trex/pythia/chat*', async route => {
    for (const message of route.request().postDataJSON().messages) {
      for (const part of message.parts ?? []) {
        if (part.output) decisions.set(part.toolCallId, part.output)
      }
    }
    const step = turns[sent++]
    await route.fulfill({ contentType: 'text/event-stream',
      headers: { 'x-vercel-ai-ui-message-stream': 'v1' }, body: response(sent, step?.[0], step?.[1]) })
  })
  const panel = await PythiaPanel.open(page, true)
  await panel.send('Apply the supplied study definition and save it.')
  await expect(panel.panel.getByText('Script complete')).toBeVisible({ timeout: 120_000 })
  expect(sent).toBe(turns.length + 1)
  expect(decisions.get('c1')?.applied).toBe(true)
  for (let i = 2; i <= turns.length; i++) {
    const output = decisions.get('c' + i)
    expect(output?.decision, JSON.stringify(output)).toBe('accepted')
    expect(output?.applied, JSON.stringify(output)).not.toBe(false)
  }
  const saved = await owned()
  expect(saved.map(c => c.name)).toEqual([name])
  return api.expression(saved[0].id)
}
