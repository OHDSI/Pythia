(ns pythia.tools
  "Aggregated tool list. Adding a tool is one line here."
  (:require [pythia.tools.search-concepts :as search-concepts]
            [pythia.tools.search-concept-sets :as search-concept-sets]
            [pythia.tools.search-existing-cohorts :as search-existing-cohorts]
            [pythia.tools.search-characterizations :as search-characterizations]
            [pythia.tools.search-feature-analyses :as search-feature-analyses]
            [pythia.tools.search-incidence-rates :as search-incidence-rates]
            [pythia.tools.search-pathways :as search-pathways]
            [pythia.tools.verify-concept-mapping :as verify-concept-mapping]
            [pythia.tools.get-artifact :as get-artifact]
            [pythia.tools.review-artifact :as review-artifact]
            [pythia.tools.get-cohort-generation-summary :as get-cohort-generation-summary]
            [pythia.tools.get-analysis-results :as get-analysis-results]
            [pythia.tools.summarise-attrition :as summarise-attrition]
            [pythia.tools.get-cohort-overlap :as get-cohort-overlap]
            [pythia.tools.get-cohort-samples :as get-cohort-samples]
            [pythia.tools.get-person-profile :as get-person-profile]
            [pythia.tools.draft-concept-set-spec :as draft-concept-set-spec]
            [pythia.tools.search-ohdsi-studies :as search-ohdsi-studies]
            [pythia.tools.web-search :as web-search]
            [pythia.tools.search-phenotypes :as search-phenotypes]
            [pythia.tools.phenotype-patterns :as phenotype-patterns]
            [pythia.tools.get-reference-phenotype :as get-reference-phenotype]
            [pythia.tools.validate-circe :as validate-circe]
            [pythia.tools.search-ohdsi-book :as search-ohdsi-book]
            [pythia.tools.select-plan-template :as select-plan-template]
            [pythia.tools.review-plan :as review-plan]
            [pythia.tools.client :as client]
            [pythia.config :as config]))

(def patient-level
  "Tools whose results contain individual patients' records. They are blocked
   when PYTHIA_BLOCK_PATIENT_DATA is set (see `pythia.config/patient-data-blocked?`)."
  #{"get_person_profile" "get_cohort_samples"})

(def blocked-result
  {:error "patient-data-blocked"
   :interpretation (str "This Pythia deployment does not send patient-level data to the "
                        "language model (PYTHIA_BLOCK_PATIENT_DATA is set), so individual "
                        "profiles and cohort samples cannot be read. Tell the user that, "
                        "point them to the Profiles or Samples view in ATLAS to look "
                        "themselves, and offer aggregate alternatives (generation counts, "
                        "attrition, characterizations). Do not retry this tool.")})

(defn guard-patient-data
  "Wrap a patient-level tool's :run so it refuses, without calling WebAPI,
   while patient data is blocked. The env var is read per call."
  [{:keys [name run] :as tool}]
  (if (and run (patient-level name))
    (assoc tool :run (fn [args ctx]
                       (if (config/patient-data-blocked?)
                         (js/Promise.resolve blocked-result)
                         (run args ctx))))
    tool))

(def server
  "Server-side tools — each has an `:run` that the handler executes."
  (mapv guard-patient-data
  [search-concepts/tool
   search-concept-sets/tool
   search-existing-cohorts/tool
   search-characterizations/tool
   search-feature-analyses/tool
   search-incidence-rates/tool
   search-pathways/tool
   verify-concept-mapping/tool
   get-artifact/tool
   review-artifact/tool
   get-cohort-generation-summary/tool
   get-analysis-results/tool
   summarise-attrition/tool
   get-cohort-overlap/tool
   get-cohort-samples/tool
   get-person-profile/tool
   draft-concept-set-spec/tool
   search-ohdsi-studies/tool
   web-search/tool
   search-phenotypes/tool
   phenotype-patterns/tool
   get-reference-phenotype/tool
   validate-circe/tool
   search-ohdsi-book/tool
   select-plan-template/tool
   review-plan/tool]))

(def all
  "Every tool exposed to Bedrock: server tools (with :run) + client-side
   proposal tools (schema-only, no :run). The exposed name set must equal the
   JVM `tool-specs` name set."
  (into server client/client-tools))
