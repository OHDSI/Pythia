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
