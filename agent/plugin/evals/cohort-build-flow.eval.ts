import { defineEval } from "eve/evals";

export default defineEval({
  description:
    "multi-turn: design request + explicit go-ahead ends in a pending cohort-build proposal (set_entry_event)",
  tags: ["flow", "slow"],
  timeoutMs: 300_000,
  async test(t) {
    // Ask for a single cohort to avoid interactive plan approval. Continue in the same
    // session because the first turn can end after concept discovery.
    const first = await t.send(
      "Design a new cohort of adults with gastrointestinal hemorrhage. Assume no existing " +
        "cohort fits. Keep it simple: one single cohort, no plan needed.",
    );
    await first.session.send(
      "Yes — proceed with the full design now. Resolve the concept IDs and propose all " +
        "inclusion and exclusion criteria in one batch. Do not create a plan and do not " +
        "ask me anything else.",
    );
    t.succeeded();
    t.calledTool("search_concepts");
    // The first proposal sets the entry event. Eve marks client-only calls interrupted
    // because the harness has no browser to supply a result.
    t.calledTool("set_entry_event", { status: "interrupted" });
    t.noFailedCalls();
  },
});
