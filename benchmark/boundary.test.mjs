import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { cases, expression } from './library.mjs'
import { check } from './mutations.mjs'

test('a broken detector leaves every applicable mutant alive', () => {
  const mutants = check(cases.find(c => c.id === 1186), () => [])
  assert.ok(mutants.size >= 5)
  assert.ok([...mutants.values()].every(detected => !detected))
})

// Isolated OMOP subset for one fixed, explicitly supported design. Use
// person, observation period and condition rows with a common index date.
test('observation, exclusion and exit boundaries affect generated rows', () => {
  const db = new DatabaseSync(':memory:')
  db.exec(`
    CREATE TABLE person(person_id INTEGER PRIMARY KEY);
    CREATE TABLE observation_period(person_id INTEGER, observation_period_start_date DATE, observation_period_end_date DATE);
    CREATE TABLE condition_occurrence(person_id INTEGER, condition_concept_id INTEGER, condition_start_date DATE);
  `)
  const index = '2024-01-01'
  const design = expression(cases.find(c => c.id === 1186))
  design.PrimaryCriteria.ObservationWindow.PriorDays = 365
  const concept = design.ConceptSets[0].expression.items[0].concept.CONCEPT_ID
  for (const [id, prior, previous] of [[1,364,0],[2,365,0],[3,366,0],[4,365,30],[5,365,31],[6,365,1]]) {
    db.prepare('INSERT INTO person VALUES (?)').run(id)
    db.prepare("INSERT INTO observation_period VALUES (?,date(?,?), '2025-01-01')").run(id, index, '-' + prior + ' days')
    db.prepare('INSERT INTO condition_occurrence VALUES (?,?,?)').run(id, concept, index)
    if (previous) db.prepare('INSERT INTO condition_occurrence VALUES (?,?,date(?,?))').run(id, concept, index, '-' + previous + ' days')
  }
  const query = db.prepare(`
    SELECT p.person_id, date(c.condition_start_date, ? || ' days') AS exit
    FROM person p JOIN observation_period o USING(person_id) JOIN condition_occurrence c USING(person_id)
    WHERE c.condition_start_date = ? AND c.condition_concept_id = ?
      AND julianday(c.condition_start_date)-julianday(o.observation_period_start_date) >= ?
      AND NOT EXISTS (SELECT 1 FROM condition_occurrence h WHERE h.person_id=p.person_id
        AND h.condition_concept_id=c.condition_concept_id
        AND julianday(c.condition_start_date)-julianday(h.condition_start_date) BETWEEN ? AND ?)
    ORDER BY p.person_id`)
  function run() {
    const window = design.InclusionRules[0].expression.CriteriaList[0].StartWindow
    return query.all(design.EndStrategy.DateOffset.Offset, index, concept,
      design.PrimaryCriteria.ObservationWindow.PriorDays, window.End.Days, window.Start.Days)
      .map(row => [row.person_id, row.exit])
  }
  assert.deepEqual(run(), [[2,'2024-01-02'],[3,'2024-01-02'],[5,'2024-01-02']])
  design.PrimaryCriteria.ObservationWindow.PriorDays = 30
  assert.equal(run().length, 4)
  design.InclusionRules[0].expression.CriteriaList[0].StartWindow.Start.Days = 29
  assert.equal(run().length, 5)
  design.EndStrategy.DateOffset.Offset = 7
  assert.equal(run()[0][1], '2024-01-08')
  db.close()
})
