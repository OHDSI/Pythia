(ns pythia.tools.get-analysis-results
  "get_analysis_results tool — reads the OUTPUT of a generated analysis so the
   agent can explain it, rather than only building and running one.

   Pythia could already read cohort results (get_cohort_generation_summary,
   summarise_attrition, get_cohort_overlap) but had no way to see what a
   pathway / characterization / incidence-rate run actually produced, so it
   could run an analysis and then say nothing useful about the numbers.

   WebAPI endpoints, per analysis type:
     pathway         GET /pathway-analysis/{id}/generation
                     GET /pathway-analysis/generation/{genId}/result
     characterization GET /cohort-characterization/{id}/generation
                     GET /cohort-characterization/generation/{genId}/result
     incidenceRate   GET /ir/{id}, GET /ir/{id}/info
                     GET /ir/{id}/report/{sourceKey}?targetId=&outcomeId=
   plus GET /cohortdefinition (cohort names), /cohortdefinition/{id}/info
   (cohort sizes) and /source/sources (generation source ids → keys)."
  (:require [clojure.string :as str]
            [pythia.tools.provenance :as provenance]
            [pythia.webapi :as webapi]
            [pythia.tools.sources :as sources]))

(def schema
  {:type "object"
   :properties
   {:analysisType {:type "string"
                   :enum ["pathway" "characterization" "incidenceRate"]
                   :description "Which kind of analysis to read. REQUIRED."}
    :analysisId {:type "number" :description "Saved analysis id. REQUIRED."}
    :sourceKey {:type "string" :description "Optional source key. Defaults to the session source."}
    :topN {:type "number" :description "How many top pathways, or covariates per feature analysis, to return (default 8 / 10)."}
    :cohortId {:type "number" :description "Characterization only: report just this cohort."}
    :search {:type "string" :description "Characterization only: keep covariates whose name contains this text (e.g. 'insulin')."}}
   :required ["analysisType" "analysisId"]})

(defn- parse-id [raw]
  (cond (number? raw) (long raw)
        (string? raw) (let [n (js/parseInt (str/trim raw) 10)] (when-not (js/isNaN n) n))
        :else nil))

(defn- pct [n d]
  (when (and (number? n) (number? d) (pos? d))
    (/ (js/Math.round (* 1000.0 (/ n d))) 10.0)))

(defn- latest-completed
  "Newest completed execution on the requested source only."
  [execs source-key]
  (->> (when (sequential? execs) execs)
       (filter #(and (= source-key (:sourceKey %)) (= "COMPLETED" (:status %))))
       (sort-by :id)
       last))

;; ---------------------------------------------------------------- pathway ---

(defn- decode-path
  "Pathway `path` is a dash-joined list of event codes ('1-3'); turn it into the
   cohort names so the model talks about drugs, not integers."
  [path code->name]
  (->> (str/split (str path) #"-")
       (map #(get code->name (str/trim %) (str "code " %)))
       (str/join " then ")))

(defn- pathway-interpretation [s]
  (cond
    (nil? (:persons-with-pathway s))
    "Result had no pathway groups — the analysis may have produced nothing on this source."
    (zero? (or (:persons-with-pathway s) 0))
    "No one in the target cohort had any of the event cohorts. Check that the event cohorts are populated on this source before drawing conclusions."
    (and (:coverage-pct s) (< (:coverage-pct s) 20))
    "Only a small share of the target cohort has any pathway — say so plainly; the sequences describe a minority, not the typical patient."
    :else
    "Describe the dominant sequences by share of the target cohort, and name what the long tail means clinically. Do not over-read paths with tiny person counts (below the analysis min cell count they are suppressed)."))

(defn- summarise-pathway [result top-n]
  (let [code->name (into {} (map (fn [c] [(str (:code c)) (:name c)])
                                 (:eventCodes result)))
        group (first (:pathwayGroups result))
        target-count (:targetCohortCount group)
        with-pathway (:totalPathwaysCount group)
        paths (->> (:pathways group)
                   (sort-by :personCount >)
                   (take (or top-n 8))
                   (mapv (fn [p]
                           {:sequence (decode-path (:path p) code->name)
                            :persons (:personCount p)
                            :pct-of-target (pct (:personCount p) target-count)})))]
    {:target-persons target-count
     :persons-with-pathway with-pathway
     :coverage-pct (pct with-pathway target-count)
     :distinct-event-cohorts (count (:eventCodes result))
     :top-pathways paths}))

;; ------------------------------------------------------------- shared ---

(defn- cohort-catalog
  "Promise of {cohortId definition} for every cohort definition ({} on failure)."
  [auth]
  (-> (webapi/request "GET" "/cohortdefinition" {:auth auth})
      (.then (fn [xs] (into {} (for [c (when (sequential? xs) xs)] [(:id c) c]))))))

(defn- cohort-size
  "Promise of the person count of a cohort's completed generation on `source-key`."
  [cohort-id source-key key-by-id auth]
  (-> (webapi/request "GET" (str "/cohortdefinition/" cohort-id "/info") {:auth auth})
      (.then (fn [info]
               (some #(when (and (not (false? (:isValid %))) (= "COMPLETE" (:status %))
                                 (= source-key (get key-by-id (get-in % [:id :sourceId]))))
                        (:personCount %))
                     (when (sequential? info) info))))))

;; ------------------------------------------------------- characterization ---

(def ^:private demographics
  "Analyses whose every row is worth showing (a full distribution, not a top-N)."
  #{"DemographicsGender" "DemographicsAgeGroup" "DemographicsRace" "DemographicsEthnicity"
    "DemographicsIndexYear" "DemographicsIndexMonth"})

(defn- covariate-label [r]
  (let [n (:conceptName r)]
    (if (and (seq n) (not= n "No matching concept")) n (:covariateName r))))

(defn- suppressed? [r]
  (or (true? (:suppressed r)) (true? (:isSuppressed r))
      (and (number? (:count r)) (neg? (:count r)))))

(defn- prevalence [row]
  ;; Only the execution's own average is tied to this result. The current
  ;; generation can have a different denominator even on the same source.
  (let [p (:avg row)]
    (when (and (not (suppressed? row)) (number? p) (<= 0 p 1)) p)))

(defn- pct1 [x] (when (number? x) (/ (js/Math.round (* 1000.0 x)) 10.0)))

(defn- prevalence-row [r]
  (if (suppressed? r)
    {:covariate (covariate-label r) :suppressed true}
    {:covariate (covariate-label r) :count (:count r) :pct (pct1 (prevalence r))}))

(defn- distribution-row [r]
  (if (suppressed? r)
    {:covariate (covariate-label r) :suppressed true}
    (merge {:covariate (covariate-label r)}
           (select-keys r [:count :avg :stdDev :min :p25 :median :p75 :max]))))

(defn- analysis-rows [analysis-name rows top-n]
  (cond
    (some #(= "DISTRIBUTION" (:resultType %)) rows)
    (mapv distribution-row rows)

    (demographics analysis-name)
    (mapv prevalence-row (sort-by :covariateId rows))

    :else
    (mapv prevalence-row (take top-n (sort-by :count > rows)))))

(defn- std-diff [p1 p2]
  (let [pooled (js/Math.sqrt (/ (+ (* p1 (- 1 p1)) (* p2 (- 1 p2))) 2))]
    (when (pos? pooled) (/ (js/Math.round (* 100.0 (/ (- p1 p2) pooled))) 100.0))))

(defn- largest-differences
  "Binary covariates that differ most (standardised difference) between the
   first two cohorts. Compare only reported pairs within the same analysis."
  [rows [a b] top-n]
  (let [prev (filter #(= "PREVALENCE" (:resultType %)) rows)
        by-cov (group-by (juxt :analysisName :covariateId) prev)]
    (->> by-cov
         (keep (fn [[_ rs]]
                 (let [ra (some #(when (= a (:cohortId %)) %) rs)
                       rb (some #(when (= b (:cohortId %)) %) rs)
                       pa (prevalence ra)
                       pb (prevalence rb)]
                   (when (and (some? pa) (some? pb))
                     (let [sd (std-diff pa pb)
                           separated? (= 1 (js/Math.abs (- pa pb)))]
                       (when (or sd separated?)
                         (cond-> {:covariate (covariate-label (or ra rb))
                                  :analysis (:analysisName (or ra rb))
                                  :pct-first (pct1 pa) :pct-second (pct1 pb) :std-diff sd}
                           separated? (assoc :possible-separation true))))))))
         (sort-by #(if (:possible-separation %) js/Number.NEGATIVE_INFINITY (- (js/Math.abs (:std-diff %)))))
         (take top-n)
         vec)))

(defn summarise-characterization
  "Per cohort, per feature analysis: full demographics and distributions, the
   top-N binary covariates elsewhere; plus the largest differences between the
   first two cohorts."
  [rows {:keys [names sizes top-n cohort-id search]}]
  (let [needle (some-> search str/trim str/lower-case not-empty)
        all (filter map? (when (sequential? rows) rows))
        strata (->> all (remove #(contains? #{nil 0} (:strataId %))) (keep :strataName) distinct vec)
        overall (->> all
                     (filter #(contains? #{nil 0} (:strataId %)))
                     (filter #(or (nil? cohort-id) (= cohort-id (:cohortId %))))
                     (filter #(or (nil? needle)
                                  (str/includes? (str/lower-case (str (:covariateName %))) needle))))
        cohort-ids (vec (distinct (map :cohortId overall)))]
    (cond-> {:result-rows (count all)
             :cohorts
             (vec (for [cid cohort-ids
                        :let [n (sizes cid)
                              rs (filter #(= cid (:cohortId %)) overall)]]
                    {:cohortId cid
                     :name (names cid)
                     :current-persons n
                     :analyses (into (sorted-map)
                                     (for [[an ars] (group-by :analysisName rs)]
                                       [an (analysis-rows an ars top-n)]))}))}
      (>= (count cohort-ids) 2)
      (assoc :largest-differences
             {:first (first cohort-ids) :second (second cohort-ids)
              :covariates (largest-differences overall (take 2 cohort-ids) top-n)})
      (seq strata) (assoc :strata-not-shown strata))))

;; --------------------------------------------------------- incidence rate ---

(defn- ir-expression [ir]
  (let [e (:expression ir)]
    (cond (string? e) (try (js->clj (js/JSON.parse e) :keywordize-keys true)
                           (catch :default _ nil))
          (map? e) e)))

(defn- per-1000 [num den]
  (when (and (number? num) (number? den) (pos? den))
    (/ (js/Math.round (* 100.0 (/ (* 1000.0 num) den))) 100.0)))

(defn summarise-ir
  "WebAPI reports `timeAtRisk` in person-years."
  [report]
  (let [row (fn [s]
              (let [persons (or (:totalPersons s) (:targetPersons s))
                    years (or (:timeAtRisk s) (:personTime s))]
                {:persons persons
                 :cases (:cases s)
                 :person-years years
                 :rate-per-1000-person-years (per-1000 (:cases s) years)
                 :proportion-per-1000-persons (per-1000 (:cases s) persons)}))
        strata (filter map? (:stratifyStats report))]
    (cond-> (row (:summary report))
      (seq strata) (assoc :strata (mapv #(assoc (row %) :stratum (or (:name %) (:id %))) strata)))))

(defn- ir-execution [info source-key key-by-id]
  (some #(when (and (= "COMPLETE" (:status %))
                    (= source-key (get key-by-id (get-in % [:id :sourceId])))) %)
        (map :executionInfo (when (sequential? info) info))))

(defn- ir-executed-source [info source-key key-by-id]
  (when (ir-execution info source-key key-by-id) source-key))

(defn- require-result [path opts]
  ;; Optional metadata may be unavailable. Execution and report requests
  ;; must succeed before we make a statement about the study population.
  (-> (webapi/request-status "GET" path opts)
      (.then (fn [{:keys [status body]}]
               (let [array? (or (str/ends-with? path "/generation")
                                (str/ends-with? path "/info")
                                (and (str/starts-with? path "/cohort-characterization/")
                                     (str/ends-with? path "/result")))]
                 (if (and (= 200 status)
                          (if array? (and (sequential? body) (every? map? body)) (map? body)))
                   body
                   (throw (ex-info "Cannot read analysis results"
                                   {:status status
                                    :error (str "WebAPI " path " "
                                                (case status
                                                  0 "could not be reached"
                                                  200 "returned an invalid response"
                                                  (str "returned HTTP " status))
                                                ". Results unavailable. Do not infer an empty cohort.")}))))))))

(defn- pathway-results [id source-key top-n auth]
  (-> (require-result (str "/pathway-analysis/" id "/generation") {:auth auth})
      (.then
       (fn [execs]
         (let [exec (latest-completed execs source-key)]
           (if-not exec
             (js/Promise.resolve
              {:error (str "No completed generation found for pathway analysis " id " on " source-key ". Run generate_analysis first.")})
             (-> (js/Promise.all
                  #js [(require-result (str "/pathway-analysis/generation/" (:id exec) "/result") {:auth auth})
                       (cohort-catalog auth)])
                 (.then
                  (fn [[result catalog]]
                    (if-not result
                      {:error "Generation exists but returned no result rows."}
                      (let [summary (summarise-pathway result top-n)]
                        {:analysisType "pathway"
                         :analysisId id
                         :sourceKey (:sourceKey exec)
                         :provenance (provenance/execution
                                      exec source-key catalog
                                      (concat (keep :targetCohortId (:pathwayGroups result))
                                              (keep :cohortId (:eventCodes result))))
                         :status (:status exec)
                         :summary summary
                         :interpretation (pathway-interpretation summary)}))))))))))) 

(defn- characterization-results [id source-key {:keys [top-n] :as opts} auth]
  (-> (require-result (str "/cohort-characterization/" id "/generation") {:auth auth})
      (.then
       (fn [execs]
         (let [exec (latest-completed execs source-key)]
           (if-not exec
             {:error (str "No completed generation found for characterization " id
                          " on " source-key
                          (when-let [latest (last (sort-by :id (filter #(= source-key (:sourceKey %)) execs)))]
                            (str " (latest run: " (:status latest) ")"))
                          ". Run generate_analysis first.")}
             (-> (js/Promise.all
                  #js [(require-result (str "/cohort-characterization/generation/" (:id exec) "/result")
                                       {:auth auth})
                       (cohort-catalog auth)
                       (sources/key-by-id auth)])
                 (.then
                  (fn [[rows catalog key-by-id]]
                    (let [ids (vec (distinct (keep :cohortId (when (sequential? rows) rows))))]
                      (-> (js/Promise.all
                           (clj->js (for [cid ids] (cohort-size cid (:sourceKey exec) key-by-id auth))))
                          (.then
                           (fn [counts]
                             (let [summary (summarise-characterization
                                            rows (assoc opts
                                                        :names #(:name (catalog %))
                                                        :sizes (zipmap ids (vec counts))
                                                        :top-n (or top-n 10)))]
                               {:analysisType "characterization"
                                :analysisId id
                                :sourceKey (:sourceKey exec)
                                :provenance (provenance/execution exec source-key catalog ids)
                                :status (:status exec)
                                :summary summary
                                :interpretation
                                (if (zero? (:result-rows summary))
                                  "The run completed but produced no feature rows — check that the cohorts are generated and not empty on this source."
                                  "Describe each cohort from its demographics and distributions, then the most common conditions/drugs (pct = rounded execution prevalence; current-persons is a separate live count, never the historical denominator). When there are two cohorts, lead with largest-differences, comparing only observed pairs. Missing or suppressed values are unknown. Rounded 0% and 100% suggest possible separation only, with undefined standardized difference: |std-diff| above 0.1 is a meaningful imbalance. Only the top-N binary covariates per analysis are listed; pass search to look up a specific one.")}))))))))))))))

(defn- fetch-reports [pairs fetch-one]
  ;; Bound concurrent requests without dropping any target/outcome pairs.
  (reduce (fn [pending batch]
            (-> pending
                (.then (fn [reports]
                         (-> (js/Promise.all (into-array (map fetch-one batch)))
                             (.then #(into reports %)))))))
          (js/Promise.resolve [])
          (partition-all 12 pairs)))

(defn- ir-results [id source-key auth]
  (-> (js/Promise.all
       #js [(require-result (str "/ir/" id) {:auth auth})
            (require-result (str "/ir/" id "/info") {:auth auth})
            (sources/key-by-id auth)
            (cohort-catalog auth)])
      (.then
       (fn [[ir info key-by-id catalog]]
         (let [expr (ir-expression ir)
               targets (vec (:targetIds expr))
               outcomes (vec (:outcomeIds expr))
               ran-on (ir-executed-source info source-key key-by-id)
               pairs (vec (for [t targets o outcomes] [t o]))]
           (cond
             (nil? ir)
             {:error (str "Incidence rate " id " not found.")}

             (empty? pairs)
             {:error (str "Incidence rate " id " has no target/outcome pair to report on.")}

             (nil? ran-on)
             {:error (str "Incidence rate " id " has no completed run on " source-key ". Run generate_analysis first.")}

             :else
             (-> (fetch-reports pairs
                                (fn [[t o]]
                                  (require-result (str "/ir/" id "/report/" ran-on)
                                                  {:auth auth :query {:targetId t :outcomeId o}})))
                 (.then
                  (fn [reports]
                    {:analysisType "incidenceRate"
                     :analysisId id
                     :sourceKey ran-on
                     :provenance (provenance/execution (ir-execution info source-key key-by-id)
                                                       source-key catalog (concat targets outcomes))
                     :time-at-risk (:timeAtRisk expr)
                     :results
                     (mapv (fn [[t o] report]
                             (merge {:target {:id t :name (:name (catalog t))}
                                     :outcome {:id o :name (:name (catalog o))}}
                                    (if report (summarise-ir report) {:error "no report for this pair"})))
                           pairs (vec reports))
                     :interpretation
                     "Quote cases, person-years and the rate together; a rate without its denominator is not interpretable. Both rates are per 1,000 (person-years or persons), not percentages. Name the time-at-risk window. Flag very low case counts (< 10) as unstable."})))))))))

(defn- read-analysis [args ctx]
  (let [kind (some-> (:analysisType args) str)
        id (parse-id (:analysisId args))
        source-key (or (some-> (:sourceKey args) str) (:source-key ctx) "EUNOMIA")
        top-n (parse-id (:topN args))
        cohort-id (parse-id (:cohortId args))
        auth (:auth ctx)]
    (cond
      (nil? id)
      (js/Promise.resolve {:error "analysisId is required (numeric)"})

      (not (contains? #{"pathway" "characterization" "incidenceRate"} kind))
      (js/Promise.resolve {:error "analysisType must be one of: pathway, characterization, incidenceRate"})

      (= "pathway" kind) (pathway-results id source-key top-n auth)
      (= "characterization" kind) (characterization-results id source-key {:top-n top-n
                                                                            :cohort-id cohort-id
                                                                            :search (:search args)}
                                                            auth)
      :else (ir-results id source-key auth))))

(defn run [args ctx]
  (-> (read-analysis args ctx)
      (.catch (fn [err]
                (or (ex-data err) {:error "Unable to read analysis results."})))))

(def tool
  {:name "get_analysis_results"
   :description "Read the RESULTS of a generated analysis so you can explain them: pathway (top treatment sequences, how much of the target cohort they cover), characterization (per cohort: demographics, distributions such as Charlson, the most common conditions/drugs, and the largest differences between two cohorts; narrow with cohortId/search) or incidence rate (every target × outcome pair: persons, cases, person-years, rate per 1,000 person-years). Call this AFTER generate_analysis has completed, whenever the user asks what the analysis shows, whether it looks sensible, or what the visualisation means. Returns {:summary :interpretation} — the interpretation names the honest reading of the numbers. Never describe results you have not read with this tool."
   :schema schema
   :run run})
