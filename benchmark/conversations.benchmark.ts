import { randomUUID } from 'node:crypto'
import { test, expect } from '../tests/e2e/harness'
import { response } from '../tests/e2e/assistant-stream'
import { PythiaPanel } from '../tests/e2e/pythia-driver'
import { cases, expression } from './library.mjs'
import type { Step } from './replay'

for (const accept of [true, false]) {
  test('multi-turn correction ' + (accept ? 'accepted' : 'rejected'), async ({ page, api, createdCohorts }) => {
    test.setTimeout(240_000)
    const name = 'Correction ' + randomUUID()
    const ref = expression(cases.find(c => c.id === 23)!)
    const turns: (Step | null)[] = [
      ['navigate_to', { view: 'cohort-new' }],
      ['set_cohort_expression', { expression: ref, summary: 'Inpatient visits' }], null,
      ['set_observation_window', { priorDays: 365, postDays: 30 }], null,
      ['save_cohort', { name }], null,
    ]
    let sent = 0
    const decisions = new Map()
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
    const panel = await PythiaPanel.open(page, false)
    const finished = panel.panel.getByText('Script complete')
    const send = async (text: string) => {
      await panel.input.fill(text)
      await panel.input.press('Enter')
    }
    await send('Draft all inpatient visits.')
    await panel.panel.locator('.accept').click({ timeout: 30_000 })
    await expect(finished).toHaveCount(1)
    await send('Actually require 365 days before and 30 after admission.')
    await panel.panel.locator(accept ? '.accept' : '.reject').click({ timeout: 30_000 })
    await expect(finished).toHaveCount(2)
    expect(decisions.get('c4')?.decision).toBe(accept ? 'accepted' : 'rejected')
    expect(await createdCohorts()).toHaveLength(0)
    await send('Save the approved version as ' + name)
    await panel.panel.locator('.accept').click({ timeout: 30_000 })
    await expect(finished).toHaveCount(3)
    expect(sent).toBe(turns.length)
    const saved = await createdCohorts()
    expect(saved.map(c => c.name)).toEqual([name])
    if (accept) ref.PrimaryCriteria.ObservationWindow = { PriorDays: 365, PostDays: 30 }
    expect(await api.expression(saved[0].id)).toEqual(ref)
  })
}
