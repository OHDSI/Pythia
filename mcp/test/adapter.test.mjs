import test from "node:test";
import assert from "node:assert/strict";
import { Backend, Conversations } from "../src/adapter.mjs";
import { info, lines } from "./fixture.mjs";
test("replay ignores unrelated deliveries and handles fragmented utf8", async () => {
  const client = new Backend(
    "https://example.org",
    "test",
    async (url, opts) => {
      assert.equal(opts.headers.Authorization, "Bearer test");
      if (url.endsWith("info")) return Response.json(info());
      if (opts.body)
        return Response.json({ sessionId: "s", deliveryId: "delivery_a" });
      const bytes = Buffer.from(lines("other", "hidden") + lines());
      return new Response(
        new ReadableStream({
          start(controller) {
            for (const b of bytes) controller.enqueue(Uint8Array.of(b));
            controller.close();
          },
        }),
        { headers: { "x-eve-stream-version": "27" } },
      );
    },
  );
  const c = new Conversations();
  const input = { message: "question", requestId: "1" };
  const first = await c.invoke(client, "pythia_ask", input);
  assert.equal(first.answer, "αβ");
  assert.deepEqual(await c.invoke(client, "pythia_ask", input), first);
  await assert.rejects(
    c.invoke(client, "pythia_ask", { ...input, message: "new" }),
    /conflict/,
  );
  await assert.rejects(
    new Conversations().invoke(client, "pythia_result", first),
    /unknown_operation/,
  );
});
test("rejects ordinary chat mount", async () => {
  const b = new Backend("https://example.org", "test", async () =>
    Response.json({ ...info(), capabilities: {} }),
  );
  await assert.rejects(b.check(), /unsupported_profile/);
});
test("serializes a conversation and confirms cancellation from terminal event", async () => {
  let cancelled = false;
  const b = {
    check: async () => {},
    start: async () => ({ session: "s" }),
    read: async () => (cancelled ? { status: "cancelled" } : null),
    cancel: async () => {
      cancelled = true;
    },
  };
  const c = new Conversations({ wait: 1, poll: 2 });
  const first = await c.invoke(b, "pythia_ask", {
    message: "one",
    requestId: "a",
  });
  assert.equal(first.status, "running");
  await assert.rejects(
    c.invoke(b, "pythia_follow_up", {
      conversationId: first.conversationId,
      message: "two",
      requestId: "b",
    }),
    /busy/,
  );
  await c.invoke(b, "pythia_cancel", first);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal((await c.invoke(b, "pythia_result", first)).status, "cancelled");
});
test("source access is checked on every operation and cannot be substituted", async () => {
  let permitted = true;
  const client = new Backend(
    "https://test.example/WebAPI/trex/pythia/headless",
    "fixture",
    async (url, opts) => {
      if (url.endsWith("/source/sources"))
        return Response.json(permitted ? [{ sourceKey: "DEMO" }] : []);
      if (url.endsWith("/info")) {
        const data = info();
        for (const name of ["search_concepts", "validate_circe"])
          data.tools.static.push({ name, hasExecute: true });
        return Response.json(data);
      }
      if (opts.body) {
        assert.equal(JSON.parse(opts.body).metadata.sourceKey, "DEMO");
        return Response.json({ sessionId: "s", deliveryId: "delivery_a" });
      }
      return new Response(lines(), {
        headers: { "x-eve-stream-version": "27" },
      });
    },
    false,
    "DEMO",
  );
  const calls = new Conversations();
  const args = { message: "query", requestId: "one" };
  await assert.rejects(
    calls.invoke(client, "pythia_ask", { ...args, sourceKey: "OTHER" }),
    /denied/,
  );
  const answer = await calls.invoke(client, "pythia_ask", args);
  assert.equal(answer.sourceKey, "DEMO");
  permitted = false;
  await assert.rejects(calls.invoke(client, "pythia_ask", args), /denied/);
  await assert.rejects(calls.invoke(client, "pythia_cancel", answer), /denied/);
  await assert.rejects(
    calls.invoke(client, "pythia_follow_up", {
      ...args,
      requestId: "two",
      conversationId: answer.conversationId,
    }),
    /denied/,
  );
  await assert.rejects(
    calls.invoke(client, "pythia_result", { operationId: answer.operationId }),
    /denied/,
  );
});
