(ns pythia.tools.sources
  "Source-id → source-key lookup shared by the result-reading tools. WebAPI's
   generation records (/cohortdefinition/{id}/info, /ir/{id}/info) name the
   source by numeric id only, so matching them to a request's source key, or
   telling the user where a result does exist, needs /source/sources."
  (:require [pythia.webapi :as webapi]))

(defn key-by-id
  "Promise of {sourceId sourceKey} for every source the user can see ({} when
   WebAPI returns nothing)."
  [auth]
  (-> (webapi/request "GET" "/source/sources" {:auth auth :required true})
      (.then (fn [sources]
               (into {} (for [s (when (sequential? sources) sources)
                              :when (and (:sourceId s) (:sourceKey s))]
                          [(:sourceId s) (:sourceKey s)]))))))

(defn source-of [entry key-by-id]
  (or (:sourceKey entry) (get-in entry [:source :sourceKey])
      (get key-by-id (get-in entry [:id :sourceId]))))

(defn completed? [entry]
  (and (not (false? (:isValid entry)))
       (contains? #{"COMPLETE" "COMPLETED"} (or (:status entry) (:executionStatus entry)))))

(defn generation-on [entries source-key key-by-id]
  (some #(when (and (= source-key (source-of % key-by-id)) (completed? %)) %)
        (when (sequential? entries) entries)))
