import { expect, it } from 'vitest'
import { cohortLogic, compareLogic } from './e2e/logic'
import reference from './e2e/fixtures/phenotype-library/327.json'

function logic(prior = 0, post = 0, offset = 0) {
  return cohortLogic({} as never, 'synthetic', {
    ...reference,
    PrimaryCriteria: { ...reference.PrimaryCriteria, ObservationWindow: { PriorDays: prior, PostDays: post } },
    EndStrategy: { CustomEra: { GapDays: 30, Offset: offset } },
  }, new Set())
}

it('distinguishes observation coverage and exposure extension independently', async () => {
  const ref = await logic()
  expect(compareLogic(await logic(), ref)).toEqual([])
  expect(compareLogic(await logic(365), ref)).toEqual([expect.stringContaining('priorDays')])
  expect(compareLogic(await logic(0, 1), ref)).toEqual([expect.stringContaining('postDays')])
  expect(compareLogic(await logic(0, 0, 7), ref)).toEqual([expect.stringContaining('7-day offset')])
})
