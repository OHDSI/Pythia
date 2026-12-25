import type { Locator } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { test, expect } from './harness'
import { PythiaPanel } from './pythia-driver'
import { cohortEpisodes, resultsDbAvailable } from './results-db'
import { expectGrounded } from './checks'
import { readFileSync } from 'node:fs'

// Replay only the assistant. Authentication, host capabilities, persistence,
// vocabulary resolution, generation and the comparison use the real stack.
function response(turn: number, toolName?: string, input?: object) {
  const events = [
    { type: 'start', messageId: 'm' + turn },
    { type: 'start-step' },
    ...(toolName
      ? [{ type: 'tool-input-available', toolCallId: 'c' + turn, toolName, input }]
      : [
          { type: 'text-start', id: 'end' },
          { type: 'text-delta', id: 'end', delta: 'Script complete' },
          { type: 'text-end', id: 'end' },
        ]),
    { type: 'finish-step' },
    { type: 'finish', finishReason: toolName ? 'tool-calls' : 'stop' },
  ]
  return events.map((e) => 'data: ' + JSON.stringify(e) + '\n\n').join('') + 'data: [DONE]\n\n'
}

async function review(panel: Locator, name: string) {
  await expect(panel.getByText('Gastrointestinal hemorrhage', { exact: true })).toBeVisible()
  await panel.locator('.accept').click()
  await expect(panel.getByText(/Lookback 730/)).toBeVisible()
  await panel.locator('.reject').click()
  await expect(panel.getByText(name, { exact: true })).toBeVisible()
  await panel.locator('.accept').click()
}

for (const automatic of [false, true]) {
  test(
    'scripted cohort with ' + (automatic ? 'automatic' : 'manual') + ' approval',
    async ({ page, api, sourceKey, createdCohorts }) => {
      test.setTimeout(300_000)
      const name = 'Pythia scripted ' + randomUUID()
      const reference = JSON.parse(
        readFileSync(new URL('./fixtures/phenotype-library/327.json', import.meta.url), 'utf8'),
      )
      // Use the single-condition structure with a standard concept present in Eunomia.
      const concept = await api.concept(sourceKey, 192671)
      reference.ConceptSets[0] = {
        id: 0,
        name: concept.CONCEPT_NAME,
        expression: {
          items: [{ concept, includeDescendants: false, isExcluded: false, includeMapped: false }],
        },
      }
      const turns: [string, object][] = [
        ['navigate_to', { view: 'cohort-new' }],
        ['set_cohort_expression', { expression: reference, summary: 'Gastrointestinal hemorrhage' }],
        ...(!automatic
          ? [['set_observation_window', { priorDays: 730, postDays: 10 }] as [string, object]]
          : []),
        ['save_cohort', { name }],
      ]
      let count = 0
      const decisions = new Map<string, string>()
      await page.route('**/WebAPI/trex/pythia/chat*', async (route) => {
        const history = route.request().postDataJSON().messages
        for (const part of history.flatMap((m: { parts: unknown[] }) => m.parts)) {
          if (part.output?.decision) decisions.set(part.toolCallId, part.output.decision)
        }
        const step = turns[count++]
        await route.fulfill({
          contentType: 'text/event-stream',
          headers: { 'x-vercel-ai-ui-message-stream': 'v1' },
          body: response(count, step?.[0], step?.[1]),
        })
      })
      const saved = async () => (await api.cohorts()).filter((c) => c.name === name)
      let comparison: number | undefined
      try {
        const driver = await PythiaPanel.open(page, automatic)
        const panel = driver.panel
        await driver.input.fill('Create a cohort for gastrointestinal hemorrhage')
        await driver.input.press('Enter')
        if (!automatic) await review(panel, name)
        await expect(panel.getByText('Script complete')).toBeVisible({ timeout: 60_000 })
        expect(count).toBe(turns.length + 1)
        expect([...decisions.values()]).toEqual(
          automatic ? ['accepted', 'accepted'] : ['accepted', 'rejected', 'accepted'],
        )
        const cohorts = await saved()
        expect(cohorts).toHaveLength(1)
        const id = cohorts[0].id
        const expr = await api.expression(id)
        await expectGrounded(api, sourceKey, expr)
        expect(expr.PrimaryCriteria?.ObservationWindow).toEqual(reference.PrimaryCriteria.ObservationWindow)
        expect(expr.InclusionRules).toEqual(reference.InclusionRules)
        expect(expr.EndStrategy).toEqual(reference.EndStrategy)
        expect(expr.ConceptSets[0].expression.items.filter((item) => item.isExcluded)).toEqual([])
        expect(expr.ConceptSets?.[0].expression.items.map((i) => i.concept.CONCEPT_ID)).toEqual([192671])
        comparison = await api.createCohort(name + ' reference', reference)
        // The separate API client just created a newer cohort. Its ID must
        // never enter the browser fixture's selection or cleanup set.
        expect((await createdCohorts()).map(c => c.id)).toEqual([id])
        for (const cid of [comparison, id]) {
          const result = await api.generateAndWait(cid, sourceKey)
          expect(result.status, result.failMessage ?? '').toMatch(/COMPLETE/i)
          expect(result.personCount).toBeGreaterThan(0)
        }
        expect(resultsDbAvailable(sourceKey)).toBe(true)
        const episodes = cohortEpisodes(sourceKey, comparison)
        expect(episodes.size).toBeGreaterThan(0)
        expect(cohortEpisodes(sourceKey, id)).toEqual(episodes)
      } finally {
        if (comparison) await api.deleteCohort(comparison)
      }
    },
  )
}
