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
