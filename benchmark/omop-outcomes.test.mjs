import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import exposure from '../tests/e2e/fixtures/phenotype-library/1182.json' with { type: 'json' }
import condition from '../tests/e2e/fixtures/phenotype-library/327.json' with { type: 'json' }

// Narrow outcome oracles. These exercise specific design parameters with
// synthetic OMOP rows, without resolving descendants or compiling full Circe.
test('1182 continuous exposure includes the gap boundary and caps extended exits', () => {
  const { DrugCodesetId, GapDays, Offset } = exposure.EndStrategy.CustomEra
  const drug = exposure.ConceptSets.find(c => c.id === DrugCodesetId).expression.items[0].concept.CONCEPT_ID
  const db = new DatabaseSync(':memory:')
  db.exec(`
    CREATE TABLE drug_exposure(person_id, drug_concept_id, drug_exposure_start_date, drug_exposure_end_date);
    CREATE TABLE observation_period(person_id, observation_period_start_date, observation_period_end_date);
    CREATE TABLE death(person_id, death_date);
    INSERT INTO death VALUES (4,'2024-02-03');
  `)
  for (const [id, gap] of [[1,29],[2,30],[3,31],[4,30],[5,30]]) {
    db.prepare("INSERT INTO observation_period VALUES (?, '2023-01-01', ?)").run(id, id === 5 ? '2024-02-04' : '2024-12-31')
    db.prepare(`INSERT INTO drug_exposure VALUES
      (?, ?, '2024-01-01', '2024-01-02'),
      (?, ?, date('2024-01-02', ? || ' days'), '2024-02-05'),
      (?, -1, '2024-01-20', '2024-02-10')`).run(id, drug, id, drug, gap, id)
  }
  const query = db.prepare(`
    WITH events AS (
      SELECT *, lag(drug_exposure_end_date) OVER (PARTITION BY person_id ORDER BY drug_exposure_start_date) AS prev
      FROM drug_exposure WHERE drug_concept_id = ?
    )
    SELECT person_id, min(date(max(drug_exposure_end_date), ? || ' days'),
      observation_period_end_date, coalesce(death_date, '9999-12-31')) AS exit
    FROM events JOIN observation_period USING(person_id) LEFT JOIN death USING(person_id)
    WHERE prev IS NULL OR julianday(drug_exposure_start_date) - julianday(prev) <= ?
    GROUP BY person_id ORDER BY person_id
  `)
  const exits = (gap, offset) => query.all(drug, offset, gap).map(r => r.exit)
  assert.deepEqual(exits(GapDays, Offset), ['2024-02-05','2024-02-05','2024-01-02','2024-02-03','2024-02-04'])
  assert.equal(exits(GapDays - 1, Offset)[1], '2024-01-02')
  assert.equal(exits(GapDays + 1, Offset)[2], '2024-02-05')
  assert.equal(exits(GapDays, Offset + 1)[0], '2024-02-06')
  db.close()
})

test('327 index events must fall inside one continuous period including required follow-up', () => {
  const db = new DatabaseSync(':memory:')
  db.exec(`
    CREATE TABLE observation_period(person_id, observation_period_start_date, observation_period_end_date);
    CREATE TABLE condition_occurrence(person_id, condition_concept_id, condition_start_date);
    INSERT INTO observation_period VALUES
      (1,'2024-02-29','2024-02-29'), (2,'2024-02-28','2024-03-29'),
      (3,'2024-02-28','2024-03-30'), (4,'2024-02-28','2024-03-31'),
      (5,'2024-01-01','2024-02-28'), (5,'2024-03-01','2024-05-01');
  `)
  const concept = condition.ConceptSets[0].expression.items[0].concept.CONCEPT_ID
  for (let id = 1; id <= 5; id++) {
    db.prepare("INSERT INTO condition_occurrence VALUES (?, ?, '2024-02-29')").run(id, concept)
  }
  const query = db.prepare(`
    SELECT DISTINCT person_id FROM condition_occurrence JOIN observation_period USING(person_id)
    WHERE condition_concept_id = ? AND condition_start_date >= observation_period_start_date
      AND date(condition_start_date, ? || ' days') <= observation_period_end_date ORDER BY person_id
  `)
  const eligible = post => query.all(concept, post).map(r => r.person_id)
  assert.deepEqual(eligible(condition.PrimaryCriteria.ObservationWindow.PostDays), [1,2,3,4])
  assert.deepEqual(eligible(30), [3,4])
  assert.deepEqual(eligible(31), [4])
  db.close()
})
