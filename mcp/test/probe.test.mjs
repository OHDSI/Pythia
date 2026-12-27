import test from "node:test";
import assert from "node:assert/strict";
import { probe } from "../probe.mjs";
for (const leak of [true, false])
  test("empty-session isolation, leak=" + leak, async () => {
    const result = await probe(
      "https://example.org",
      ["A", "B"],
      async (url, init) => {
        assert.equal(JSON.parse(init.body || "{}").message, undefined);
        const id = init.headers.Authorization?.at(-1);
        if (!id) return new Response(null, { status: 401 });
        if (url.endsWith("/info")) return Response.json({ tools: {} });
        if (url.endsWith("/session")) return Response.json({ sessionId: id });
        return new Response(null, {
          status: url.includes("/session/" + id) || leak ? 200 : 403,
        });
      },
    );
    assert.equal(result.isolated, !leak);
  });
