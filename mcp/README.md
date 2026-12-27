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
