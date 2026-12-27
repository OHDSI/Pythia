import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import test from "node:test";
import { Backend, Conversations } from "../src/adapter.mjs";
import { draftTool } from "../src/draft.mjs";
import { info } from "./fixture.mjs";
const sample = readFileSync(
  new URL("./fixtures/draft.ndjson", import.meta.url),
  "utf8",
);
const delivery = sample
  .trim()
  .split("\n")
  .flatMap((line) => JSON.parse(line).facts || [])
  .find((f) => f.type === "turn.started").data.cause.deliveryId;
test("export the settled agent tool result, bind to owner and check revisions", async () => {
  let starts = 0;
  const b = new Backend(
    "https://test.example",
    "test",
    async (url, opts) => {
      if (url.endsWith("info")) {
        const agent = info();
        agent.tools.static.push({ name: "draft_cohort", hasExecute: true });
        return Response.json(agent);
      }
      if (opts.body) {
        starts++;
        return Response.json({ sessionId: "s", deliveryId: delivery });
      }
      return new Response(sample, {
        headers: { "x-eve-stream-version": "27" },
      });
    },
    true,
  );
  const state = new Conversations();
  const args = { requestId: "one", message: "draft" };
  const first = await state.invoke(b, "pythia_ask", args);
  assert.equal(first.revision, 1);
  assert.deepEqual(await state.invoke(b, "pythia_ask", args), first);
  assert.equal(starts, 1);
  const draft = await state.invoke(b, "pythia_export_draft", first);
  assert.equal(draft.persisted, false);
  assert.equal(
    draft.expression.PrimaryCriteria.ObservationWindow.PriorDays,
    365,
  );
  assert.equal(draft.expression.InclusionRules.length, 1);
  await assert.rejects(
    state.invoke(b, "pythia_export_draft", { ...first, revision: 2 }),
    /stale_revision/,
  );
  await assert.rejects(
    new Conversations().invoke(b, "pythia_export_draft", first),
    /unknown_conversation/,
  );
});
test(
  "ATLAS bundle matches the recorded Trex turn",
  { skip: !process.env.ATLAS_DRAFT },
  async () => {
    const engine = await import(pathToFileURL(process.env.ATLAS_DRAFT));
    const tool = draftTool(
      engine,
      JSON.parse(
        readFileSync(
          new URL(
            "../../agent/resources/capabilities.manifest.json",
            import.meta.url,
          ),
        ),
      ),
    );
    const facts = sample
      .trim()
      .split("\n")
      .flatMap((l) => JSON.parse(l).facts || []);
    const ctx = { userId: "alice", sessionId: "s" };
    const draft = tool.execute(
      facts.find((f) => f.type === "call.requested").data.input,
      ctx,
    );
    assert.deepEqual(
      JSON.parse(JSON.stringify(draft)),
      facts.find((f) => f.type === "call.settled").data.output,
    );
    const next = tool.execute(
      {
        operations: [
          {
            name: "set_observation_window",
            args: { priorDays: 366, postDays: 0 },
          },
        ],
      },
      { ...ctx, metadata: { draft } },
    );
    assert.equal(next.revision, 2);
    assert.equal(
      draft.expression.PrimaryCriteria.ObservationWindow.PriorDays,
      365,
    );
    assert.equal(
      next.expression.PrimaryCriteria.ObservationWindow.PriorDays,
      366,
    );
    assert.throws(() =>
      tool.execute({ operations: [{ name: "save_cohort", args: {} }] }, ctx),
    );
  },
);
