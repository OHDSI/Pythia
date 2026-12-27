import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPair, SignJWT } from "jose";
import { hosted } from "../src/http.mjs";
import { info, lines } from "./fixture.mjs";
test("hosted authorization, delegation and cross-user denial", async () => {
  const resource = "https://host.example/pythia/mcp",
    issuer = "https://auth.example",
    exchange = issuer + "/token";
  const { privateKey, publicKey } = await generateKeyPair("ES256");
  const sign = (sub, aud = resource, scope = "pythia:read", expiry = "5m") =>
    new SignJWT({ scope })
      .setSubject(sub)
      .setIssuer(issuer)
      .setAudience(aud)
      .setExpirationTime(expiry)
      .setProtectedHeader({ alg: "ES256" })
      .sign(privateKey);
  let echo = false;
  const web = hosted(
    {
      resource,
      issuer,
      exchange,
      jwks: issuer + "/keys",
      base: "https://web.example/agent",
      audience: "WebAPI",
      clientId: "app",
      clientSecret: "test",
    },
    {
      keys: publicKey,
      request: async (url, options) => {
        if (url === exchange)
          return Response.json({
            access_token: echo
              ? options.body.get("subject_token")
              : "delegated",
            token_type: "Bearer",
          });
        assert.equal(options.headers.Authorization, "Bearer delegated");
        if (url.endsWith("info")) return Response.json(info());
        if (url.includes("/stream?"))
          return new Response(lines(), {
            headers: { "x-eve-stream-version": "27" },
          });
        return Response.json({ sessionId: "s", deliveryId: "delivery_a" });
      },
    },
  );
  const post = (token, params, extra = {}) =>
    web(
      new Request(resource, {
        method: "POST",
        headers: {
          Authorization: "Bearer " + token,
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          ...extra,
        },
        body: JSON.stringify({
          id: 1,
          jsonrpc: "2.0",
          method: "tools/call",
          params,
        }),
      }),
    );
  assert.equal((await post("bad")).status, 401);
  assert.equal(
    (await post(await sign("a", resource, "pythia:read", 1))).status,
    401,
  );
  echo = true;
  assert.equal((await post(await sign("a"))).status, 401);
  echo = false;
  assert.equal((await post(await sign("a", "other"))).status, 401);
  assert.equal((await post(await sign("a", resource, "other"))).status, 403);
  assert.equal(
    (await post("", {}, { origin: "https://untrusted.example" })).status,
    403,
  );
  assert.equal(
    (
      await web(
        new Request(
          "https://host.example/.well-known/oauth-protected-resource/pythia/mcp",
        ),
      )
    ).status,
    200,
  );
  const read = async (r) =>
    JSON.parse((await r.text()).replace(/^.*?data: /s, "").trim()).result;
  const a = await read(
    await post(await sign("a"), {
      name: "pythia_ask",
      arguments: { message: "hello", requestId: "1" },
    }),
  );
  assert.equal(a.structuredContent.answer, "αβ");
  const b = await read(
    await post(await sign("b"), {
      name: "pythia_result",
      arguments: { operationId: a.structuredContent.operationId },
    }),
  );
  assert.equal(b.isError, true);
});
