import assert from "node:assert/strict";
import search from "../plugin/agent/tools/search_existing_cohorts.js";
import summary from "../plugin/agent/tools/get_cohort_generation_summary.js";

Deno.test("cohort reads use only the current tool actor and bearer", async () => {
  const original = globalThis.fetch;
  const key = "TREX_PYTHIA_VERIFY_ACTOR";
  const prior = Deno.env.get(key);
  Deno.env.set(key, "true");
  const seen = [];
  globalThis.fetch = async (url, init) => {
    const auth = new Headers(init.headers).get("authorization");
    seen.push([new URL(url).pathname, auth]);
    return Response.json([{ id: 1, name: "diabetes " + auth.slice(-1) }]);
  };
  try {
    const metadata = { userId: "forged", bearerToken: "fake", sourceKey: "test" };
    for (const tool of [search, summary]) {
      for (const ctx of [{ metadata }, { metadata, userId: "a" }, { metadata, bearerToken: "a" }]) {
        assert.equal((await tool.execute({}, ctx)).error, "authentication-required");
      }
    }
    assert.equal(seen.length, 0);
    const users = ["a", "b"];
    const results = await Promise.all(users.map((userId) =>
      search.execute({ query: "diabetes" }, { userId, bearerToken: userId, metadata })
    ));
    assert.deepEqual(results.map((r) => r.results[0].name), ["diabetes a", "diabetes b"]);
    assert.deepEqual(seen, users.map((u) => ["/WebAPI/cohortdefinition", "Bearer " + u]));
  } finally {
    globalThis.fetch = original;
    if (prior === undefined) Deno.env.delete(key);
    else Deno.env.set(key, prior);
  }
});
