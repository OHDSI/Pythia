# Pilot validation

Reproduce with Node 24, the reviewed Trex source and the pinned ATLAS
revision in the MCP contract workflow. No live language model is needed.

| Boundary | Observed | Still required |
|---|---|---|
| Pythia standalone at 127ac66 | Local WebAPI authenticated two demo accounts and served EUNOMIA. The installed image predates the required Trex changes. | Rebuild with the Trex changes and repeat the probe on the headless mount before enabling access. |
| Trex with owner checks | Both directions of the probe passed against the patched handler with an in-memory store, including continuation and replay. The Clojure proxy tests exercised the configured and disabled headless routes. | Run through a combined image with real identity middleware. |
| Claude Code 2.1.358 | An isolated CLI configuration connected over stdio and discovered all four reference tools using protocol 2026-07-28. | The CLI check covered discovery only. A live model run requires separate opt-in. |
| Draft tool | The generated plugin ran through the patched handler using a scripted model. The v27 recording in test/fixtures contains only synthetic data. The adapter exported an entry event, a 365-day prior window and one inclusion rule. | Confirm browser import and review with a deployed ATLAS instance. |
| Phenotype Library | The observation-window test changed only the requested field across 1,104 cached expressions. | This does not measure clinical validity or reconstruction of whole phenotypes. |
| HTTP | Ephemeral signed JWTs, a simulated token exchange and a mock upstream exercised audience checks, scope and isolation. | Verify real delegation, token revocation and gateway configuration. Keep single-instance only. |
| D2E | No running D2E environment was available. | Verify a vouched user identity and source permissions on D2E before use. |

## Release checklist

1. Check the exact image digests, agent profile, enabled capabilities and deployed MCP version. Use disposable users and synthetic data.
2. Run the two-account probe. Confirm anonymous access is denied and no foreign session content, approval or cancellation is accessible.
3. Run npm test from mcp with ATLAS_DRAFT pointing to the reviewed build. Verify the packed CLI in a clean install. Run the phenotype matrix separately.
4. Verify the approved OAuth issuer and exchange credentials on the target environment, including expiration, revoked access and tenant separation.
5. Verify the existing browser approval workflow with and without optional Sibyl skills. Keep MCP disabled if any required check fails.
