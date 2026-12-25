(ns pythia.prompt-test
  (:require [cljs.test :refer [deftest is]]
            [clojure.string :as str]
            [pythia.prompt :as prompt]))

(deftest base-prompt-mentions-cohort
  (is (string? prompt/base-prompt))
  (is (str/includes? (str/lower-case prompt/base-prompt) "cohort")))

(deftest base-prompt-introduces-pythia
  (is (str/includes? prompt/base-prompt "PYTHIA")))

(deftest base-prompt-restored-sections-present
  ;; Sections that a prior porting pass had truncated; assert they are back.
  (doseq [header ["## Phenotype Design Workflow"
                  "## OHDSI Conventions"
                  "## Diagnostic Interpretation"
                  "## Limited Vocabulary Fallback"
                  "## Rules"
                  "## Plans"
                  "## Web research"
                  "## Visual style"
                  "## ATLAS v3.0 cohort model (Phase B tools)"
                  "## Asking the user"
                  "## Current screen awareness — read before you edit"
                  "## Where the user is, and how to navigate"
                  "## Analysis types — feature analyses, characterizations, pathways, incidence rates"
                  "### Characterization prerequisite branch (IMPORTANT)"
                  "## Request context format"]]
    (is (str/includes? prompt/base-prompt header) (str "missing section: " header)))
  ;; format-views interpolation produced the navigate_to view bullets.
  (is (str/includes? prompt/base-prompt "- `cohort-edit` — params: id — Cohort editor"))
  (is (str/includes? prompt/base-prompt "- `home` — Home")))

(deftest routes-through-select-plan-template
  (is (re-find #"select_plan_template" prompt/base-prompt)
      "prompt must instruct the model to select a template first"))

(deftest base-prompt-covers-reviewing-own-work
  (is (str/includes? prompt/base-prompt "## Reviewing your own work"))
  (is (str/includes? prompt/base-prompt "review_plan"))
  (is (str/includes? prompt/base-prompt "review_artifact"))
  (is (str/includes? prompt/base-prompt "not proposal tools"))
  (is (str/includes? prompt/base-prompt "select_plan_template runs")))

(deftest base-prompt-documents-request-context-format
  ;; context-block/plan-block are gone (P3): the trex runtime appends the
  ;; <context> JSON itself. base-prompt now statically documents its shape
  ;; and preserves the old plan-block "current step" semantics in prose.
  (is (str/includes? prompt/base-prompt "sourceKey"))
  (is (str/includes? prompt/base-prompt "\"route\""))
  (is (str/includes? prompt/base-prompt "\"artifact\""))
  (is (str/includes? prompt/base-prompt "\"plan\""))
  (is (str/includes? prompt/base-prompt "\"steps\""))
  (is (str/includes? prompt/base-prompt "current step")
      "must preserve plan-block's current-step semantics")
  (is (str/includes? prompt/base-prompt "required step whose")))

(deftest base-prompt-treats-unrenderable-criteria-as-a-blocker
  ;; A criterion saved without an occurrence count makes WebAPI throw on every
  ;; render, so the cohort's preview and generation silently fail.
  (is (str/includes? prompt/base-prompt "criteria-renderable"))
  (is (str/includes? prompt/base-prompt "change its occurrence count")))

(deftest base-prompt-covers-odd-requests-generation-names-and-piecewise
  (doseq [needle ["generate_analysis"
                  "analysisType \"cohort\""
                  "hypotension"
                  "Always pass a short clinical name to save_cohort"
                  "over several messages"
                  "get_cohort_generation_summary"
                  "unless it asks for a new cohort"]]
    (is (clojure.string/includes? prompt/base-prompt needle) needle)))

;; An unescaped quote inside the prompt string splits it, and the words between
;; the quotes vanish without a compile error: the agent once read "keep EVERY
;; qualifying event () unless". Pin the quoted phrases the guidance relies on.
(deftest set-cohort-expression-guidance-survives-intact
  (doseq [phrase ["keep EVERY qualifying event (\"All\")"
                  "`set_entry_event` with `mode` \"add\" adds another way in"
                  "restrict that ONE event"
                  "`edit_cohort_expression` — change part of the open cohort"
                  "Never stand in for \"any of these\""
                  "site-specific diagnoses (one per organ or segment)"
                  "`set_cohort_expression` with a one-sentence `summary`"]]
    (is (str/includes? prompt/base-prompt phrase) phrase)))

(deftest sibyl-guidance-requires-evidence-and-human-review
  (doseq [term ["sibyl_get_study" "sibyl_get_editor_context" "sibyl_search_cohorts"
                "sibyl_validate_proposal" "sibyl_propose_changes" "revision, operations"
                "AI-generated draft protocol" "negative controls" "time at risk"
                "immortal time" "confounding" "pending user review"]]
    (is (str/includes? prompt/base-prompt term) term)))
