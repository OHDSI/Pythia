(ns pythia.webapi
  "fetch-based WebAPI client, mirroring the JVM call-webapi/list-entities
   pattern: builds <base><path>, forwards the end user's bearer, parses JSON.
   Returns a Promise of keywordized JSON on 200, nil otherwise."
  (:require [clojure.string :as str]
            [pythia.config :as config]))

(defn- query-string [query]
  (when (seq query)
    (->> query
         (map (fn [[k v]]
                (str (js/encodeURIComponent (name k)) "="
                     (js/encodeURIComponent (str v)))))
         (str/join "&"))))

(defn- attempt [url opts]
  (let [controller (js/AbortController.)
        timer (js/setTimeout #(.abort controller) 15000)]
    (-> (js/fetch url (js/Object.assign #js {} opts #js {:signal (.-signal controller)}))
        (.then (fn [resp]
                 (let [status (unchecked-get resp "status")]
                   (-> (.json resp)
                       (.then (fn [j] {:status status :body (js->clj j :keywordize-keys true)}))
                       (.catch (fn [_] {:status status :body nil}))))))
        (.catch (fn [_] {:status 0 :body nil}))
        (.finally #(js/clearTimeout timer)))))

(defn request-status
  "Like `request` but resolves {:status <int> :body <keywordized JSON|nil>} so
   callers (e.g. get_artifact) can distinguish 404 from other failures. Body is
   parsed as JSON when possible, nil otherwise. Resolves {:status 0 :body nil}
   on a network error."
  [method path {:keys [body auth query]}]
  (let [qs (query-string query)
        url (str (config/webapi-url) path (when qs (str "?" qs)))
        headers (cond-> {"Accept" "application/json"}
                  body (assoc "Content-Type" "application/json")
                  auth (assoc "Authorization" auth))
        opts (cond-> {:method method
                      :headers (clj->js headers)}
               body (assoc :body (js/JSON.stringify (clj->js body))))]
    (-> (attempt url (clj->js opts))
        (.then (fn [response]
                 (if (and (= method "GET") (#{0 502 503 504} (:status response)))
                   (-> (js/Promise. (fn [resolve _] (js/setTimeout resolve 250)))
                       (.then #(attempt url (clj->js opts))))
                   response))))))

(defn request
  "Optional reads resolve nil on failure. Required reads propagate a safe status."
  [method path opts]
  (-> (request-status method path opts)
      (.then (fn [{:keys [status body]}]
               (cond
                 (and (= 200 status) (some? body)) body
                 (not (:required opts)) nil
                 :else (throw (ex-info
                               (case status
                                 401 "WebAPI authentication expired. Sign in again."
                                 403 "WebAPI access denied."
                                 404 "WebAPI resource not found."
                                 429 "WebAPI rate limited. Try again later."
                                 200 "Malformed WebAPI response."
                                 "WebAPI unavailable. Try again later.")
                               {:status status})))))))

(defn failure [e]
  (cond-> {:error (or (.-message e) "WebAPI request failed")}
    (:status (ex-data e)) (assoc :status (:status (ex-data e)))))
