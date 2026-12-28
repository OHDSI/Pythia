import { mount as mountComponent } from '@vue/test-utils'
import { describe, it, expect } from 'vitest'
import { nextTick } from 'vue'
import { ui } from './ui'
import CohortExpressionEditCard from '../src/CohortExpressionEditCard.vue'
import type { ProposalState } from '../src/types'

function mount(proposal: Partial<ProposalState>) {
  return mountComponent(CohortExpressionEditCard, {
    global: ui(),
    props: { proposal: { id: 'p1', status: 'pending', ...proposal } },
  }).element
}

describe('CohortExpressionEditCard', () => {
  it('lists each operation in words, with the values behind a toggle', async () => {
    const el = mount({
      args: {
        summary: 'Inhaler route from 40, drop the washout rule',
        operations: [
          { op: 'test', path: '/InclusionRules/0/name', value: 'Washout' },
          { op: 'remove', path: '/InclusionRules/0' },
          { op: 'replace', path: '/PrimaryCriteria/CriteriaList/1/DrugExposure/Age', value: { Op: 'gte', Value: 40 } },
          { op: 'add', path: '/ConceptSets/0/expression/items/-', value: { concept: { CONCEPT_ID: 1 } } },
          { op: 'move', from: '/InclusionRules/2', path: '/InclusionRules/0' },
        ],
      },
    } as Partial<ProposalState>)
    expect(el.querySelector('.summary')?.textContent?.trim()).toBe('Inhaler route from 40, drop the washout rule')
    expect([...el.querySelectorAll('.ops li')].map(li => li.textContent?.trim())).toEqual([
      'Check InclusionRules #1 › name',
      'Remove InclusionRules #1',
      'Change PrimaryCriteria › CriteriaList #2 › DrugExposure › Age',
      'Add to ConceptSets #1 › expression › items › end',
      'Move InclusionRules #3 → InclusionRules #1',
    ])
    expect(el.querySelector('.json')).toBeNull()
    ;(el.querySelector('.json-toggle') as HTMLButtonElement).click()
    await nextTick()
    expect(el.querySelectorAll('.json')).toHaveLength(3)
  })

  it('says when ATLAS refused the edit', () => {
    const el = mount({
      status: 'accepted',
      applyError: 'operation 1 (remove /InclusionRules/9): index 9 is out of range',
      args: { operations: [{ op: 'remove', path: '/InclusionRules/9' }] },
    } as Partial<ProposalState>)
    expect(el.querySelector('.status-line.failed')?.textContent).toContain('index 9 is out of range')
  })

  it('reads operations sent as a JSON string', () => {
    const el = mount({ args: { operations: JSON.stringify([{ op: 'remove', path: '/EndStrategy' }]) } } as Partial<ProposalState>)
    expect(el.querySelector('.ops li')?.textContent?.trim()).toBe('Remove EndStrategy')
  })
})
