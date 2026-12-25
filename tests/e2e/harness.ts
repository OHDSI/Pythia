import { test as base, expect } from '@playwright/test'
import { PythiaPanel, type DriveResult } from './pythia-driver'
import { PROPOSAL_TOOLS } from './checks'
import { ChatTrace, decisionOf } from './trace'
import { WebApi, type CohortExpression, type CohortSummary } from './webapi'

// Shared setup for the e2e scenarios: a WebAPI client, and `build(prompt)`,
// which runs one full Pythia session in ATLAS and returns the cohort it saved
// together with the recorded conversation. Every cohort created during a test
// (by Pythia or by the test itself) is deleted afterwards unless
// PYTHIA_E2E_KEEP is set; its definition is attached to the report first.

export interface Built {
  cohort: (CohortSummary & { expr: CohortExpression }) | undefined
  trace: ChatTrace
  run: DriveResult
}

interface Fixtures {
  api: WebApi
  sourceKey: string
  createdCohorts: () => Promise<CohortSummary[]>
  build: (prompt: string) => Promise<Built>
}

export const test = base.extend<Fixtures>({
  api: async ({}, use) => { await use(await WebApi.login()) },

  sourceKey: async ({ api }, use) => { await use(await api.sourceKey()) },

  // Only successful creates observed on this page confer ownership. A
  // concurrent WebAPI user can create a higher ID at any time.
  createdCohorts: async ({ page, api, baseURL }, use, testInfo) => {
    const baseline = new Set((await api.cohorts()).map(c => c.id))
    const origin = new URL(baseURL!).origin
    const creates: Promise<CohortSummary | undefined>[] = []
    page.on('response', response => {
      const url = new URL(response.url())
      if (url.origin !== origin || !/\/WebAPI\/cohortdefinition\/?$/.test(url.pathname)) return
      if (response.request().method() !== 'POST' || !response.ok()) return
      creates.push(response.json().then(({ id, name }) => {
        if (Number.isSafeInteger(id) && id > 0 && !baseline.has(id)) return { id, name }
      }).catch(() => undefined))
    })
    const owned = async () => {
      const byId = new Map<number, CohortSummary>()
      for (const c of await Promise.all(creates)) {
        if (c) byId.set(c.id, c)
      }
      if (!byId.size) return []
      // The browser and direct WebAPI URLs are configured independently.
      // Require the same name and ID before using the API for cleanup.
      const listed = new Map((await api.cohorts()).map(c => [c.id, c.name]))
      return [...byId.values()].filter(c => c.name && listed.get(c.id) === c.name)
    }
    await use(owned)
    for (const c of await owned()) {
      await testInfo.attach(`cohort-${c.id}.json`, {
        body: JSON.stringify({ ...c, expression: await api.expression(c.id).catch(() => null) }, null, 2),
        contentType: 'application/json',
      })
      if (!process.env.PYTHIA_E2E_KEEP) await api.deleteCohort(c.id)
    }
  },

  build: async ({ page, api, sourceKey, createdCohorts }, use, testInfo) => {
    const latest = async () => {
      for (const c of (await createdCohorts()).reverse()) {
        const expr = await api.expression(c.id).catch(() => undefined)
        if (expr?.PrimaryCriteria?.CriteriaList?.length) return { ...c, expr }
      }
      return undefined
    }

    // Done once that cohort has finished (or failed) generating: the prompt has
    // Pythia propose generate_analysis right after a save.
    const done = async () => {
      const c = await latest()
      if (!c) return false
      const gen = await api.generation(c.id, sourceKey).catch(() => undefined)
      return !!gen && /COMPLETE|FAILED/i.test(gen.status)
    }

    await use(async (prompt: string) => {
      const trace = ChatTrace.attach(page)
      const pythia = await PythiaPanel.open(page)
      await pythia.send(prompt)
      let run: DriveResult
      try {
        run = await pythia.drive({ done, preferOption: /new|create|build|scratch|library|phenotype/i })
      } finally {
        await trace.settle()
        await testInfo.attach('tool-calls.txt', { body: trace.summary() || '(none)', contentType: 'text/plain' })
        await testInfo.attach('trace.json', { body: JSON.stringify(trace, null, 2), contentType: 'application/json' })
      }
      await testInfo.attach('transcript.txt', { body: run.transcript, contentType: 'text/plain' })
      const edits = trace.ordered().filter(c => PROPOSAL_TOOLS.has(c.name))
      const accepted = edits.filter(c => (c.output as { decision?: string } | undefined)?.decision === 'accepted')
      const applied = accepted.filter(c => decisionOf(c) === 'accepted')
      testInfo.annotations.push({
        type: 'metrics',
        description: `requests=${trace.requests} toolCalls=${trace.calls.size} accepted=${accepted.length} applied=${applied.length} questions=${run.questionsAnswered} nudges=${run.nudgesSent}`,
      })
      return { cohort: await latest(), trace, run }
    })
  },
})

export { expect }
