import test from "node:test";
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import { readFileSync } from "node:fs";
import { scenarios } from "../../benchmark/parity.mjs";
import { draftTool } from "../src/draft.mjs";
import { Backend, Conversations } from "../src/adapter.mjs";
import { info } from "./fixture.mjs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const golden = JSON.parse(read("../../benchmark/parity.json"));
for (const [label, operations] of Object.entries(scenarios)) {
  test(
    "Trex tool and MCP export parity " + label,
    { skip: !process.env.ATLAS_DRAFT },
    async () => {
      const engine = await import(pathToFileURL(process.env.ATLAS_DRAFT));
      const manifest = JSON.parse(
        read("../../agent/resources/capabilities.manifest.json"),
      );
      const draft = draftTool(engine, manifest).execute(
        { operations },
        { userId: "alice", sessionId: "s" },
      );
      // Replay the recorded Trex transport with the real worker's result.
      const entries = read("./fixtures/draft.ndjson")
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line));
      const facts = entries.flatMap((entry) => entry.facts ?? []);
      const data = (type) => facts.find((f) => f.type === type).data;
      data("call.requested").input = { operations };
      data("call.settled").output = draft;
      const stream = entries.map((e) => JSON.stringify(e)).join("\n") + "\n";
      const agent = info();
      agent.tools.static.push({ name: "draft_cohort", hasExecute: true });
      const backend = new Backend(
        "https://demo.example",
        "test",
        async (url, opts) => {
          if (url.endsWith("info")) return Response.json(agent);
          if (opts.body)
            return Response.json({
              sessionId: "s",
              deliveryId: data("turn.started").cause.deliveryId,
            });
          return new Response(stream, {
            headers: { "x-eve-stream-version": "27" },
          });
        },
        true,
      );
      const state = new Conversations();
      const result = await state.invoke(backend, "pythia_ask", {
        requestId: "one",
        message: label,
      });
      const exported = await state.invoke(
        backend,
        "pythia_export_draft",
        result,
      );
      assert.equal(exported.persisted, false);
      assert.deepEqual(exported.expression, golden[label]);
    },
  );
}
