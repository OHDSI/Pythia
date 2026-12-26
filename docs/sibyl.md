# Pythia for Sibyl

The same Pythia parcel supports a study editor and ATLAS. Study mode is available only when a version 1 browser registry advertises `sibyl_get_study`. The host mounts the parcel on explicit user action. Opening the drawer sends no prompts.

## Deployment

1. Set **`PYTHIA_BLOCK_PATIENT_DATA=true`** in the Trex agent environment and restart the service. Verify that both `get_person_profile` and `get_cohort_samples` return `patient-data-blocked`. This is the deployment-wide control, including requests that omit browser metadata. The agent also refuses these tools before source resolution when a study registry is advertised.
2. Keep model credentials, WebAPI configuration and permission checks on the server. Restrict access to approved users. Review the model provider, network egress and retention policy with the site administrator. Study descriptions, user messages, supplied attachments and tool outputs can reach the configured model. Use only approved, non-identifying material.
3. Install the matching agent and browser bundle. Mount the parcel with the shell's `authContext`, `messageBus`, fresh `getToken` provider, `hostMode: 'sibyl'` and `chatEndpoint: '/trex/pythia/chat'`. The endpoint must be a same-origin root-relative path with simple path segments. Do not pass credentials, query parameters or a provider URL. An expired live token fails closed in study mode. Set the host mode at mount time so the drawer waits for the study registry even on a custom route. Older Sibyl hosts using `/trex/pythia/chat` still wait automatically. ATLAS defaults to `/WebAPI/trex/pythia/chat` and supports custom paths. Set `hostMode: 'atlas'` if ATLAS uses the legacy Sibyl path. A registered study always activates study restrictions until unmount.
4. Publish `window.__pythiaClientTools` with `version: 1`, `list()`, `call(name, args)` and an opaque `studySession` stable during this editor session. Change that key when switching studies or users. Without a key, replace the registry object for each editor. Dispatch `window.dispatchEvent(new Event('sibyl:context'))` whenever the registry changes. Do not include study or authentication data in events.
5. Hide the drawer to retain a conversation. Dispatch `new CustomEvent('sibyl:pythia-enabled', { detail: false })` on the window and unmount on logout, revocation or session expiry. Study history lives in memory. The client discards it on revocation or parcel unmount and aborts obsolete requests. This does not delete server or provider records. Store no private information in registry descriptors.

## Investigator workflow

Install the optional `@ohdsi/sibyl-skills` plugin from the Sibyl repository alongside Pythia. Check `skills.static` in the agent’s `/eve/v1/info` response for `sibyl--study-design`, `sibyl--study-review` and `sibyl--study-protocol`. These replace the old compiled study plans. Design supports validated proposals. Review and protocol are read-only procedures. The pack applies to the entire agent deployment, so use a dedicated study deployment to keep its skill list out of ATLAS.

The host exposes study, editor context, validation, available types and modules, module schema, navigation, summary and export preview tools. `sibyl_search_cohorts({query})` retrieves candidate IDs and names from the site's WebAPI. A search hit does not establish that its definition fits the intended role.

Pythia sends `{revision, operations}` to `sibyl_validate_proposal` then `sibyl_propose_changes`. Sibyl owns authoritative permission checks, validation, stale revision handling, the preview and investigator approval. A pending proposal does not save or run anything. Study mode disables ATLAS mutation dispatch, navigation and auto-approval. Review clinical assumptions, cohort IDs, dates, risk windows, diagnostics and the exported specification before sharing a study.

## Verification

Run `npm ci`, `npm run type-check`, `npm run test:coverage` and `npm run build`. In `agent/`, run `npm ci`, `npm test`, `npm run dist` and `npm run smoke` with Java and Deno installed. Use a synthetic study to test user changes, denied access, stale revisions and rejected proposals before enabling the integration.
