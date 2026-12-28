BEGIN;
SET LOCAL search_path=pg_temp,pg_catalog;
SET LOCAL statement_timeout='15s';
CREATE TEMP TABLE concept(concept_id int, invalid_reason char);
CREATE TEMP TABLE concept_ancestor(ancestor_concept_id int, descendant_concept_id int);
CREATE TEMP TABLE observation_period(person_id bigint, observation_period_start_date date, observation_period_end_date date);
CREATE TEMP TABLE visit_occurrence(person_id bigint, visit_occurrence_id bigint, visit_concept_id int, visit_start_date date, visit_end_date date);
CREATE TEMP TABLE cohort(cohort_definition_id int, subject_id bigint, cohort_start_date date, cohort_end_date date);
INSERT INTO concept VALUES (262,NULL),(9201,NULL),(9000001,NULL),(9202,NULL);
INSERT INTO concept_ancestor VALUES (9201,9000001);
INSERT INTO observation_period
SELECT id, date '2024-01-01' - prior_days, date '2024-01-01' + post_days
FROM (VALUES (1,364,31),(2,365,30),(3,366,29),(4,400,60),(5,400,60),(6,400,60),(7,400,60)) p(id,prior_days,post_days);
INSERT INTO visit_occurrence
SELECT id, ordinal, code, date '2024-01-01'+day, date '2024-01-03'+day
FROM (VALUES (1,1,9201,0),(2,2,262,0),(3,3,9201,0),(4,4,9000001,0),
 (5,5,9202,0),(6,6,9201,0),(6,7,9201,10),(7,8,262,0),(7,9,9201,2)) v(id,ordinal,code,day);

-- Paired events ten days apart. Only the first measurement uses unit 8840.
CREATE TEMP TABLE condition_occurrence(person_id bigint, condition_occurrence_id bigint,
  condition_concept_id int, condition_start_date date, condition_end_date date, visit_occurrence_id bigint);
CREATE TEMP TABLE drug_exposure(person_id bigint, drug_exposure_id bigint, drug_concept_id int,
  drug_exposure_start_date date, drug_exposure_end_date date, days_supply int, visit_occurrence_id bigint);
CREATE TEMP TABLE measurement(person_id bigint, measurement_id bigint, measurement_concept_id int,
  measurement_date date, value_as_number numeric, unit_concept_id int, visit_occurrence_id bigint);
INSERT INTO concept VALUES (100001,NULL),(100002,NULL),(100003,NULL);
INSERT INTO observation_period
SELECT 100+n, date '2023-12-31', date '2024-02-28' FROM generate_series(1,10) n;
CREATE TEMP VIEW events AS
SELECT 100+n AS pid, 100*n+d AS eid, date '2023-12-31'+n+d AS start_day, n, d
FROM generate_series(1,10) n CROSS JOIN (VALUES (0),(10)) offsets(d);
INSERT INTO condition_occurrence SELECT pid,eid,100001,start_day,start_day,NULL FROM events;
INSERT INTO drug_exposure SELECT pid,eid,100002,start_day,start_day+2,3,NULL FROM events;
INSERT INTO measurement SELECT pid,eid,100003,start_day,n+d,CASE WHEN d=0 THEN 8840 ELSE 8753 END,NULL FROM events;
ALTER TABLE drug_exposure ADD quantity numeric, ADD refills int, ADD route_concept_id int, ADD dose_unit_source_value text;
ALTER TABLE measurement ADD range_high numeric, ADD range_low numeric;
