(ns pythia.catalog
  (:require [clojure.java.io :as io]))

(defmacro replacement-json []
  (slurp (io/resource "phenotype-library/replacements.json")))
