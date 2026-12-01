(ns pythia.patient-data-test
  (:require [cljs.test :refer [deftest is async use-fixtures]]
            [pythia.tools :as tools]))

(defn- set-env! [v]
  (if (some? v)
    (aset (.-env js/process) "PYTHIA_BLOCK_PATIENT_DATA" v)
    (js-delete (.-env js/process) "PYTHIA_BLOCK_PATIENT_DATA")))

(use-fixtures :each {:after #(set-env! nil)})

(defn- tool [n] (some #(when (= n (:name %)) %) tools/server))

(deftest every-patient-level-tool-is-a-registered-server-tool
  (doseq [n tools/patient-level]
    (is (:run (tool n)) (str n " is not a server tool"))))

(deftest blocked-tools-refuse-without-calling-webapi
  (set-env! "true")
  (async done
    (-> (js/Promise.all
         (clj->js (for [n tools/patient-level]
                    ((:run (tool n)) {:personId 1 :cohortId 1} {}))))
        (.then (fn [outs]
                 (doseq [out outs]
                   (is (= "patient-data-blocked" (:error out)))
                   (is (not (contains? out :profile)))
                   (is (not (contains? out :shown))))
                 (done))))))

(deftest unset-or-false-leaves-tools-alone
  ;; personId nil makes the tool answer its own validation error without a
  ;; WebAPI call: reaching it proves the guard let the call through.
  (async done
    (-> (reduce (fn [p v]
                  (.then p (fn [_]
                             (set-env! v)
                             (.then (js/Promise.resolve ((:run (tool "get_person_profile")) {:personId nil} {}))
                                    (fn [o] (is (re-find #"personId is required" (str (:error o))) (pr-str v)))))))
                (js/Promise.resolve nil)
                [nil "false" "0" ""])
        (.then (fn [_] (done))))))

(deftest aggregate-tools-are-not-guarded
  (is (not (contains? tools/patient-level "get_cohort_generation_summary")))
  (is (not (contains? tools/patient-level "summarise_attrition"))))
