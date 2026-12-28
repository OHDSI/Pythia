# Pythia MCP deployment gate

Run against a disposable standalone stack and again through the D2E gateway.
Supply short-lived WebAPI bearers from two **different** test users in
PROBE_A and PROBE_B using a protected environment. Never commit them.

    node mcp/probe.mjs https://host/WebAPI/trex/pythia

The probe creates empty sessions without a message, checks both directions
of access and prints status codes only. It does not invoke a model. A failed
or inconclusive check blocks deployment. A pass is necessary but does not
prove live turn cancellation, source authorization or policy enforcement.
Run those integration checks with synthetic data before enabling clients.

Use a dedicated agent registration with only approved tools. Keep the ATLAS
chat agent unchanged. The MCP client must reject ordinary chat deployments.
Record the WebAPI and Trex image digests, agent commit, authenticated proxy
path and client versions alongside the result for each environment.

## Restricted deployment

From a Pythia checkout run `node mcp/profile.mjs /tmp/pythia-headless`.
Mount the generated directory as a separate Trex plugin alongside Pythia.
Use a Trex build with requireSessionOwner support and a trusted auth proxy
that replaces caller identity headers. Set BAO_HEADLESS_UPSTREAM_BASE on
WebAPI to the internal Trex origin plus /plugins/ohdsi/pythia-headless.
Probe the public /WebAPI/trex/pythia/headless mount before configuring a client.
The original Pythia plugin and browser chat remain separate.

## Local CLI (Node 24)

Run `npm ci` in mcp. Export PYTHIA_URL pointing to the restricted mount
and PYTHIA_TOKEN with a short-lived WebAPI user token in the launching
environment. For Claude Code use a private launcher that injects both
variables from your OS keychain and execs the following command.

    node /absolute/path/to/mcp/src/cli.mjs

Register that launcher with `claude mcp add --transport stdio pythia -- /absolute/path/to/launcher`.
Do not store credentials in the project configuration or include them in
tool inputs. Remove the integration with `claude mcp remove pythia`.

Use pythia_ask with a message and unique requestId. Poll pythia_result
with operationId after retryAfterMs if the status is running. Continue using
pythia_follow_up with conversationId and a fresh requestId. pythia_cancel
requests cancellation. Only terminal status confirms the outcome.
Handles are private to this process and expire after 30 minutes of inactivity.
The pilot covers public reference material only. Keep patient data out of prompts.

## Optional HTTP pilot

Off by default. Run `PYTHIA_HTTP_CONFIG=/run/secrets/mcp.json node src/host.mjs`
behind a TLS gateway on the same host. Expose only the resource path and
its protected-resource discovery path. Use one process, one replica.
A restart expires all conversations. Do not enable in production until
two-user deployment tests, delegated access and retention have been reviewed.

Mount a private JSON file with these fields. The issuer must support client
registration or pre-registration, authorization code with PKCE, short-lived
signed access tokens for this resource, and subject-preserving OAuth token
exchange for the separate WebAPI audience.

```json
{
  "resource":"https://assistant.example/pythia/mcp",
  "issuer":"https://auth.example",
  "jwks":"https://auth.example/keys",
  "exchange":"https://auth.example/token",
  "audience":"https://webapi.example",
  "base":"https://webapi.example/WebAPI/trex/pythia/headless",
  "clientId":"pythia-delegation",
  "clientSecret":"REPLACE_FROM_SECRET_MANAGER",
  "origins":[],
  "port":8181
}
```

Use issuer-unique subjects and grant only pythia:read. Restrict the
exchange client to delegated user tokens. Never use a service identity
for calls to WebAPI. Restrict ingress and apply gateway limits. Keep
credentials, request bodies and session identifiers out of access logs.
For shared deployments, require an expiring shared operation store with
atomic reservation before scaling out. The pilot uses process-local state.

## Optional draft profile

Use the ATLAS3 revision in the MCP contract workflow. In ATLAS3 run
`npm ci --ignore-scripts` and `node scripts/build-cohort-draft.mjs`.
Set ATLAS_DRAFT to the absolute path of dist/cohort-draft/draft.mjs.
Treat this input like executable code and use only a reviewed build.

From mcp run `node profile.mjs /tmp/new-headless "$ATLAS_DRAFT"`.
Deploy the resulting directory in place of the read-only profile and set
PYTHIA_DRAFTS=1 for the CLI or drafts=true in the HTTP config. The client
checks for an exact match between requested and installed tool inventories.
For rollback switch both sides to the read-only profile.

A successful draft turn returns a revision. Call pythia_export_draft with
conversationId and that revision. The returned expression is an unsaved
CIRCE draft, checked against the ATLAS schema only. It has not been validated
against a vocabulary or executed. The three supported changes are entry
event, observation window and inclusion rule. Submit one ordered batch per
turn. Follow-up turns start from the last successful draft. Trex can retain
tool outputs and metadata after the local conversation expires.

Run `npm test` with ATLAS_DRAFT set to compare the engine to the captured
synthetic Trex stream. After `python3 benchmark/prepare.py` at the repo root,
run `node test/phenotype-matrix.mjs` from mcp to check the observation
window change and input immutability against the full pinned library.

## Optional vocabulary source

To enable search_concepts and validate_circe, set PYTHIA_SOURCE to one
authorized WebAPI source key during profile generation and CLI startup
(or set sourceKey in the HTTP configuration). The user must retain access
through /source/sources for every operation. The agent wrapper also checks
the pinned source and the caller's own WebAPI bearer. The optional sourceKey
on pythia_ask cannot override this choice. Use a separate deployment for a
different source. The default reference profile has no vocabulary tools.
Clinical or patient-level tools remain excluded. Draft export only reports
schema validation even when the agent separately invokes validate_circe.

### Conversation retention

Use a unique requestId for every new turn. Each principal can keep 128 idle or active conversations and 128 results. Use `pythia_close` to release an idle conversation, draft and local answers. It leaves upstream history intact. Running turns must settle first.

Completed results expire after 30 minutes or sooner under capacity pressure. Retry receipts retain a digest and operation ID for 30 minutes after settlement, even after close. A retry with an evicted result returns `result_expired` without starting another turn. At 2,048 retained receipts new turns return `capacity` until receipts expire. State is process-local. Restarts lose receipts, so reconcile uncertain deliveries before retrying and keep HTTP deployments on one instance.

The HTTP host limits concurrent turns across principals with `maxActiveTurns` (default 32), including turns still running after a polling handle is returned. Stdio defaults to eight concurrent turns. Set `turnMetrics` to true in HTTP configuration to emit terminal status, failure code when present, elapsed milliseconds and remaining active count on stderr. These events exclude messages, answers and identifiers.
