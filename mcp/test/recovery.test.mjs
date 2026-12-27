import test from "node:test";
import assert from "node:assert/strict";
import { Backend, Conversations } from "../src/adapter.mjs";
import { info, lines } from "./fixture.mjs";

function withCall(name) {
  const frames = lines().trim().split("\n");
  const scope = JSON.parse(frames[1]).facts[0].scope;
  frames.splice(
    1,
    0,
    JSON.stringify({
      facts: [
        {
          type: "call.requested",
          scope,
          data: { callId: "call", capability: { name } },
        },
      ],
    }),
  );
  return frames.join("\n") + "\n";
}
for (const [label, body, code] of [
  ["unadvertised action", withCall("save_cohort"), "unsupported_action"],
  [
    "vocabulary without source",
    withCall("search_concepts"),
    "unsupported_action",
  ],
  ["truncated final event", lines().trimEnd(), "indeterminate"],
  ["invalid frame", "broken\n", "indeterminate"],
  ["empty poll", "", "timeout"],
]) {
  test(
    label + " fails closed and retries do not start another session",
    async () => {
      let starts = 0,
        cancellations = 0;
      const client = new Backend(
        "https://example.org",
        "fixture",
        async (url, opts) => {
          if (url.endsWith("info")) return Response.json(info());
          if (url.endsWith("/cancel")) {
            cancellations++;
            return Response.json({});
          }
          if (opts.body) {
            starts++;
            return Response.json({ sessionId: "s", deliveryId: "delivery_a" });
          }
          return new Response(body, {
            headers: { "x-eve-stream-version": "27" },
          });
        },
      );
      const state = new Conversations({ timeout: body ? 10000 : 0 });
      const args = { requestId: "one", message: "question" };
      const result = await state.invoke(client, "pythia_ask", args);
      assert.equal(result.status, "failed");
      assert.equal(result.code, code);
      assert.equal(result.answer, undefined);
      assert.deepEqual(await state.invoke(client, "pythia_ask", args), result);
      assert.equal(starts, 1);
      assert.equal(cancellations, 1);
      await assert.rejects(
        state.invoke(client, "pythia_follow_up", {
          ...args,
          requestId: "two",
          conversationId: result.conversationId,
        }),
        /unknown_conversation/,
      );
    },
  );
}
