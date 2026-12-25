(ns pythia.tools.provenance)

(defn- millis [v]
  (let [n (cond (number? v) v (string? v) (js/Date.parse v))]
    (when (js/Number.isFinite n) n)))

(defn execution [run source-key definitions ids]
  ;; The catalog describes today's definitions. A version in the catalog
  ;; alone cannot identify the revision that produced an older result.
  (let [start (or (:startTime run) (:startDate run) (:createdDate run))
        at (millis start)
        cohorts (mapv (fn [id]
                        (let [c (definitions id)
                              changed (millis (:modifiedDate c))]
                          {:id id
                           :current-version (:version c)
                           :modified-date (:modifiedDate c)
                           :freshness (cond
                                        (not (and at changed)) "unknown"
                                        (> changed at) "modified-after-start"
                                        :else "no-later-edit-observed")}))
                      (distinct (remove nil? ids)))
        stale? (some #(= "modified-after-start" (:freshness %)) cohorts)]
    (cond-> {:sourceKey source-key
             :execution-id (:id run)
             :started-at start
             :ended-at (or (:endTime run) (:endDate run))
             :cohorts cohorts}
      stale? (assoc :warning "A cohort was edited after this run began. Report these results as historical and rerun before interpreting the current definition.")
      (and (not stale?) (or (empty? cohorts) (some #(= "unknown" (:freshness %)) cohorts)))
      (assoc :warning "Cohort freshness cannot be verified from the available execution metadata."))))
