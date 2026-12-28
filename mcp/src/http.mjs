import { createMcpHandler } from "@modelcontextprotocol/server";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { Backend, Conversations } from "./adapter.mjs";
import { server } from "./server.mjs";

// The authorization server handles client registration, interactive login,
// PKCE and RFC 8693 exchange. The WebAPI bearer never leaves this process.
export function hosted(config, { request = fetch, keys, observe } = {}) {
  const {
    resource,
    issuer,
    jwks,
    exchange,
    audience,
    clientId,
    clientSecret,
    base,
    origins = [],
  } = config;
  for (const value of [resource, issuer, jwks, exchange, base]) {
    const url = new URL(value);
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      url.search ||
      url.hash
    )
      throw Error("HTTPS required");
  }
  if (!clientId || !clientSecret || !audience || audience === resource)
    throw Error("incomplete delegation config");
  const endpoint = new URL(resource);
  const metadata = "/.well-known/oauth-protected-resource" + endpoint.pathname;
  const keyset = keys || createRemoteJWKSet(new URL(jwks));
  const users = new Map();
  const budget = { active: 0, limit: config.maxActiveTurns ?? 32 };
  if (!Number.isSafeInteger(budget.limit) || budget.limit < 1)
    throw Error("Invalid maxActiveTurns");
  const unauthorized = () =>
    new Response(null, {
      status: 401,
      headers: {
        "WWW-Authenticate":
          'Bearer resource_metadata="' + endpoint.origin + metadata + '"',
      },
    });
  return async (req) => {
    const path = new URL(req.url).pathname;
    const origin = req.headers.get("origin");
    if (origin && !origins.includes(origin))
      return new Response(null, { status: 403 });
    if (path === metadata && req.method === "GET")
      return Response.json({
        resource,
        authorization_servers: [issuer],
        scopes_supported: ["pythia:read"],
      });
    if (path !== endpoint.pathname) return new Response(null, { status: 404 });
    if (req.method !== "POST")
      return new Response(null, { status: 405, headers: { Allow: "POST" } });
    const token = /^Bearer (\S+)$/i.exec(
      req.headers.get("authorization") || "",
    )?.[1];
    if (!token) return unauthorized();
    let claims;
    try {
      claims = (
        await jwtVerify(token, keyset, {
          issuer,
          audience: resource,
          algorithms: ["ES256", "RS256"],
          requiredClaims: ["exp", "sub"],
        })
      ).payload;
    } catch {
      return unauthorized();
    }
    if (
      typeof claims.sub !== "string" ||
      !claims.sub ||
      typeof claims.scope !== "string" ||
      !claims.scope.split(" ").includes("pythia:read")
    )
      return new Response(null, { status: 403 });
    const id = JSON.stringify([
      issuer,
      claims.sub,
      claims.tenant_id,
      claims.client_id,
      claims.scope,
    ]);
    const now = Date.now();
    for (const [k, v] of users) if (v.until < now) users.delete(k);
    if (!users.has(id) && users.size >= 128)
      return new Response(null, { status: 429 });
    const user = users.get(id) || {
      state: new Conversations({ budget, observe }),
      count: 0,
      reset: now + 60000,
    };
    user.until = now + 1800000;
    users.set(id, user);
    if (now >= user.reset) {
      user.count = 0;
      user.reset = now + 60000;
    }
    if (++user.count > 60) return new Response(null, { status: 429 });
    try {
      const r = await request(exchange, {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(10000),
        headers: {
          Authorization:
            "Basic " +
            Buffer.from(clientId + ":" + clientSecret).toString("base64"),
        },
        body: new URLSearchParams({
          grant_type: "urn:ietf:params:oauth:grant-type:token-exchange",
          subject_token: token,
          subject_token_type: "urn:ietf:params:oauth:token-type:access_token",
          audience,
        }),
      });
      if (!r.ok) return unauthorized();
      const auth = await r.json();
      if (
        typeof auth.access_token !== "string" ||
        !auth.access_token ||
        auth.access_token === token ||
        auth.token_type?.toLowerCase() !== "bearer"
      )
        return unauthorized();
      const backend = new Backend(
        base,
        auth.access_token,
        request,
        config.drafts === true,
        config.sourceKey,
      );
      const handler = createMcpHandler(() => server(backend, user.state));
      const response = await handler.fetch(req);
      response.headers.set("Cache-Control", "no-store");
      return response;
    } catch {
      return new Response(null, { status: 502 });
    }
  };
}
